import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/** The seeded demo accounts (`@careerhub.io`) were created by
 * `prisma/seed.ts` with this password. It predates the strength rules and
 * would be refused if set through the app today — the seed writes the hash
 * directly, so it still works, but it is not a password this app would
 * accept from a user. */
const SEED_PASSWORD = 'Password123!';

const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const validPayload = {
  name: 'E2E Test Employer',
  email: 'e2e.demo-request@example.com',
  company: 'E2E Demo Co',
  teamSize: '11–50',
  hiringFor: 'Two backend engineers',
};

describe('Demo requests (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let operatorToken: string;
  let staffToken: string;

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

    const operatorLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    operatorToken = operatorLogin.body.accessToken;

    const employer = await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: `E2E Demo Requests ${unique('co')}`,
        careersSlug: `e2e-demo-requests-${unique('slug')}`.toLowerCase(),
        website: 'https://e2e-demo-requests.example',
        headquarters: 'Remote',
        supportEmail: `${unique('support')}@e2e-test.local`,
        plan: 'Starter',
        adminName: 'E2E Admin',
        adminEmail: `${unique('admin')}@e2e-test.local`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    staffToken = employer.body.accessToken;
  });

  afterAll(async () => {
    await prisma.demoRequest.deleteMany({ where: { email: validPayload.email } });
    await prisma.pipelineStageConfig.deleteMany({
      where: { company: { careersSlug: { startsWith: 'e2e-demo-requests-' } } },
    });
    await prisma.user.deleteMany({ where: { email: { endsWith: '@e2e-test.local' } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: 'e2e-demo-requests-' } } });
    await app.close();
  });

  it('succeeds with no Authorization header at all — always NEW, never client-settable', async () => {
    const res = await request(app.getHttpServer())
      .post('/public/demo-requests')
      .send(validPayload)
      .expect(201);

    expect(res.body).toMatchObject({ ...validPayload, status: 'NEW' });
  });

  it('rejects a submission missing a required field', async () => {
    await request(app.getHttpServer())
      .post('/public/demo-requests')
      .send({ ...validPayload, email: undefined })
      .expect(400);
  });

  it('rejects list/update for anonymous and STAFF sessions — PLATFORM_OPERATOR only', async () => {
    await request(app.getHttpServer()).get('/demo-requests').expect(401);
    await request(app.getHttpServer())
      .get('/demo-requests')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
  });

  it('lets a platform operator list and update status', async () => {
    const list = await request(app.getHttpServer())
      .get('/demo-requests')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    const created = list.body.find((r: { email: string }) => r.email === validPayload.email);
    expect(created).toBeDefined();

    const updated = await request(app.getHttpServer())
      .patch(`/demo-requests/${created.id}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ status: 'CONTACTED' })
      .expect(200);
    expect(updated.body.status).toBe('CONTACTED');
  });

  it('rejects an invalid status value', async () => {
    const list = await request(app.getHttpServer())
      .get('/demo-requests')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);
    const created = list.body.find((r: { email: string }) => r.email === validPayload.email);

    await request(app.getHttpServer())
      .patch(`/demo-requests/${created.id}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ status: 'CARRIER_PIGEON' })
      .expect(400);
  });

  it('404s updating a demo request that does not exist', async () => {
    await request(app.getHttpServer())
      .patch('/demo-requests/does-not-exist')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ status: 'RESOLVED' })
      .expect(404);
  });
});
