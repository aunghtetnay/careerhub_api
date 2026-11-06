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

const SLUG_PREFIX = 'e2e-companies';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Companies ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-companies.example',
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

describe('Companies (e2e)', () => {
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
    await request(app.getHttpServer()).get('/companies').expect(401);
  });

  it("lets an admin read and update their own company's profile", async () => {
    const getRes = await request(app.getHttpServer())
      .get(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    // `registerEmployer` creates exactly one STAFF row (the admin itself).
    expect(getRes.body).toMatchObject({ id: companyAId, teamSize: 1 });

    const patchRes = await request(app.getHttpServer())
      .patch(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ about: 'Updated about text.', headquarters: 'Singapore' })
      .expect(200);
    expect(patchRes.body).toMatchObject({ about: 'Updated about text.', headquarters: 'Singapore' });
  });

  it("rejects reading or editing another company's profile", async () => {
    await request(app.getHttpServer())
      .get(`/companies/${companyBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/companies/${companyBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ about: 'Should not apply.' })
      .expect(403);
  });

  it('rejects a non-admin staff member editing the company profile, but still lets them read it', async () => {
    // A seeded, real, log-in-capable non-admin — same reasoning
    // `users.e2e-spec.ts` already documents for why this is the only way to
    // get a genuine non-admin STAFF token to test a guard.
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'moe.moe@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const recruiterToken: string = login.body.accessToken;
    const recruiterCompanyId: string = login.body.user.companyId;
    expect(login.body.user.staffRole).toBe('RECRUITER');

    await request(app.getHttpServer())
      .get(`/companies/${recruiterCompanyId}`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/companies/${recruiterCompanyId}`)
      .set('Authorization', `Bearer ${recruiterToken}`)
      .send({ about: 'Should not apply.' })
      .expect(403);
  });

  it("rejects a staff admin trying to change their own company's plan or status", async () => {
    await request(app.getHttpServer())
      .patch(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'Suspended' })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ plan: 'Enterprise' })
      .expect(403);
  });

  it('rejects a duplicate careersSlug on update, but allows keeping the current one', async () => {
    const getA = await request(app.getHttpServer())
      .get(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const getB = await request(app.getHttpServer())
      .get(`/companies/${companyBId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ careersSlug: getB.body.careersSlug })
      .expect(409);

    await request(app.getHttpServer())
      .patch(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ careersSlug: getA.body.careersSlug })
      .expect(200);
  });

  it('requires a platform operator for the companies list, and lets them read/update any company', async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;

    await request(app.getHttpServer())
      .get('/companies')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/companies')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200)
      .expect(({ body }) => {
        // Paginated: the list now answers with a page, not an array.
        expect(body).toMatchObject({ page: 1, pageSize: expect.any(Number) });
        expect(body.total).toBeGreaterThanOrEqual(2);
        const ids = body.items.map((c: { id: string }) => c.id);
        expect(ids).toEqual(expect.arrayContaining([companyAId, companyBId]));
      });

    await request(app.getHttpServer())
      .get(`/companies/${companyBId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/companies/${companyBId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ status: 'Suspended' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.status).toBe('Suspended');
      });
  });

  it('filters the list by status, plan and derived membership', async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;
    const auth = (path: string) =>
      request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${operatorToken}`);

    // Company A: approved, on Growth, with a membership that lapsed
    // yesterday. The stored column still says ACTIVE — settling it is the
    // nightly job's business, not this list's.
    await prisma.company.update({
      where: { id: companyAId },
      data: {
        status: 'Active',
        plan: 'Growth',
        membershipStatus: 'ACTIVE',
        membershipExpiresAt: new Date(Date.now() - 86_400_000),
      },
    });
    // Company B: suspended, Starter, genuinely live membership.
    await prisma.company.update({
      where: { id: companyBId },
      data: {
        status: 'Suspended',
        plan: 'Starter',
        membershipStatus: 'ACTIVE',
        membershipExpiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    const idsOf = (body: { items: { id: string }[] }) => body.items.map((row) => row.id);

    await auth('/companies?status=Suspended')
      .expect(200)
      .expect(({ body }) => {
        expect(idsOf(body)).toContain(companyBId);
        expect(idsOf(body)).not.toContain(companyAId);
      });

    await auth('/companies?plan=Growth')
      .expect(200)
      .expect(({ body }) => {
        expect(idsOf(body)).toContain(companyAId);
        expect(idsOf(body)).not.toContain(companyBId);
      });

    // The point of filtering on the derived status: A is stored ACTIVE but
    // its date has passed, so it belongs under EXPIRED and must not show
    // under ACTIVE — otherwise the filter disagrees with the badge it sits
    // beside, and with the guard that is already refusing them.
    await auth('/companies?membershipStatus=EXPIRED')
      .expect(200)
      .expect(({ body }) => {
        expect(idsOf(body)).toContain(companyAId);
        expect(idsOf(body)).not.toContain(companyBId);
      });

    await auth('/companies?membershipStatus=ACTIVE')
      .expect(200)
      .expect(({ body }) => {
        expect(idsOf(body)).toContain(companyBId);
        expect(idsOf(body)).not.toContain(companyAId);
      });

    // Search and a filter together. Both are OR clauses internally, and
    // merging them into one object dropped the search silently.
    const companyA = await prisma.company.findUniqueOrThrow({ where: { id: companyAId } });
    await auth(`/companies?q=${encodeURIComponent(companyA.companyName)}&membershipStatus=EXPIRED`)
      .expect(200)
      .expect(({ body }) => {
        expect(idsOf(body)).toEqual([companyAId]);
        expect(body.total).toBe(1);
      });

    await auth('/companies?status=NotAStatus').expect(400);
  });

  it('rejects an unwhitelisted extra field on update', async () => {
    await request(app.getHttpServer())
      .patch(`/companies/${companyAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ about: 'ok', isAdmin: true })
      .expect(400);
  });
});
