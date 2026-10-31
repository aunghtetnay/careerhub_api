import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
/** The seeded demo accounts (`@careerhub.io`) were created by
 * `prisma/seed.ts` with this password. It predates the strength rules and
 * would be refused if set through the app today — the seed writes the hash
 * directly, so it still works, but it is not a password this app would
 * accept from a user. */
const SEED_PASSWORD = 'Password123!';

const SLUG_PREFIX = 'e2e-pipeline-stages';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Pipeline Stages ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-pipeline-stages.example',
      headquarters: 'Remote',
      supportEmail: `${unique(label)}@${TEST_DOMAIN}`,
      plan: 'Starter',
      adminName: `E2E ${label} Admin`,
      adminEmail: `${unique(label)}@${TEST_DOMAIN}`,
      password: 'E2eStrongPw9',
    })
    .expect(201);

  // Scaffolding, not the thing under test — see `activateCompany`.
  const companyId = res.body.user.companyId as string;
  await activateCompany(app, companyId);

  return {
    accessToken: res.body.accessToken as string,
    companyId,
  };
}

describe('Pipeline stages (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyAId: string;
  let companyBId: string;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    prisma = moduleFixture.get(PrismaService);

    const companyA = await registerEmployer(app, 'A');
    const companyB = await registerEmployer(app, 'B');
    companyAId = companyA.companyId;
    companyBId = companyB.companyId;
    tokenA = companyA.accessToken;
    tokenB = companyB.accessToken;
  });

  afterAll(async () => {
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/pipeline-stages').expect(401);
  });

  it('registering an employer seeds the 6 fixed stages, ordered', async () => {
    const res = await request(app.getHttpServer())
      .get('/pipeline-stages')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(res.body).toHaveLength(6);
    expect(res.body.map((row: { stage: string }) => row.stage)).toEqual([
      'Applied',
      'Screening',
      'Interview',
      'Offer',
      'Hired',
      'Rejected',
    ]);
    expect(res.body.every((row: { companyId: string }) => row.companyId === companyAId)).toBe(true);
  });

  it('lets an admin rename and reorder their own stages', async () => {
    const list = await request(app.getHttpServer())
      .get('/pipeline-stages')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const applied = list.body.find((row: { stage: string }) => row.stage === 'Applied');

    const patchRes = await request(app.getHttpServer())
      .patch(`/pipeline-stages/${applied.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ label: 'New application', order: 1 })
      .expect(200);
    expect(patchRes.body).toMatchObject({ label: 'New application', order: 1 });
  });

  it("rejects patching another company's stage", async () => {
    const listB = await request(app.getHttpServer())
      .get('/pipeline-stages')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    const stageB = listB.body[0];

    await request(app.getHttpServer())
      .patch(`/pipeline-stages/${stageB.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ label: 'Should not apply' })
      .expect(404);
  });

  it('lets a non-admin staff member read stages but not rename/reorder them', async () => {
    // A seeded, real, log-in-capable non-admin — same reasoning
    // `companies.e2e-spec.ts`/`users.e2e-spec.ts` already document for why
    // this is the only way to get a genuine non-admin STAFF token to test a
    // guard.
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'moe.moe@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const recruiterToken: string = login.body.accessToken;
    expect(login.body.user.staffRole).toBe('RECRUITER');

    const list = await request(app.getHttpServer())
      .get('/pipeline-stages')
      .set('Authorization', `Bearer ${recruiterToken}`)
      .expect(200);
    expect(list.body).toHaveLength(6);

    await request(app.getHttpServer())
      .patch(`/pipeline-stages/${list.body[0].id}`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .send({ label: 'Should not apply' })
      .expect(403);
  });

  it('rejects an unwhitelisted extra field on update', async () => {
    const list = await request(app.getHttpServer())
      .get('/pipeline-stages')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/pipeline-stages/${list.body[0].id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ label: 'ok', stage: 'Hired' })
      .expect(400);
  });
});
