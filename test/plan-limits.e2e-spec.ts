import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-plan';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const jobPayload = {
  title: 'E2E Plan Engineer',
  department: 'Engineering',
  location: 'Remote',
  workMode: 'REMOTE',
  employmentType: 'FULL_TIME',
  openings: 1,
  tags: ['e2e'],
  requirements: ['Experience'],
};

/**
 * `CompanyPlan` existed from the first migration and changed nothing: a
 * Starter company could post unlimited jobs and invite an unlimited team.
 * Starter is 3 open jobs and 3 seats, so these numbers are small on purpose.
 */
describe('Plan limits (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyId: string;
  let token: string;

  async function publish(title: string) {
    return request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...jobPayload, title, status: 'Open' });
  }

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
    prisma = app.get(PrismaService);

    const employer = await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Plan Co',
        careersSlug: `${SLUG_PREFIX}-${unique('co')}`.toLowerCase(),
        website: 'https://e2e-plan.example',
        headquarters: 'Remote',
        supportEmail: `${unique('support')}@${TEST_DOMAIN}`,
        plan: 'Starter',
        adminName: 'E2E Plan Admin',
        adminEmail: `${unique('admin')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    token = employer.body.accessToken;
    companyId = employer.body.user.companyId;
    // Starter on purpose — the plan is what this spec is about.
    await activateCompany(app, companyId, { plan: 'Starter' });
  });

  afterAll(async () => {
    await prisma.job.deleteMany({ where: { companyId } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('caps open jobs on Starter, and frees the slot again when one is closed', async () => {
    const first = await publish('E2E Plan Job 1');
    expect(first.status).toBe(201);
    expect((await publish('E2E Plan Job 2')).status).toBe(201);
    expect((await publish('E2E Plan Job 3')).status).toBe(201);

    // The fourth is refused, and the message names the plan and the number.
    const fourth = await publish('E2E Plan Job 4');
    expect(fourth.status).toBe(403);
    expect(fourth.body.message).toContain('Starter');
    expect(fourth.body.message).toContain('3');

    // Drafts are free — they cost nothing and reach nobody.
    const draft = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...jobPayload, title: 'E2E Plan Draft', status: 'Draft' })
      .expect(201);
    // But publishing that draft hits the same wall.
    await request(app.getHttpServer())
      .patch(`/jobs/${draft.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Open' })
      .expect(403);

    // Closing one frees a slot, without any counter to keep in sync.
    await request(app.getHttpServer())
      .patch(`/jobs/${first.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Closed' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/jobs/${draft.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Open' })
      .expect(200);

    // Editing an already-open job is never re-checked — only the transition
    // into Open is, or a company at its limit could not fix a typo.
    await request(app.getHttpServer())
      .patch(`/jobs/${draft.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'E2E Plan Draft, published' })
      .expect(200);
  });

  it('caps team seats, counting invitations that have not been accepted', async () => {
    // The admin is seat 1. Two invites fill Starter's three.
    const invite = (label: string) =>
      request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: `E2E Plan ${label}`,
          email: `${unique(label)}@${TEST_DOMAIN}`,
          staffRole: 'RECRUITER',
        });

    expect((await invite('seat2')).status).toBe(201);
    const third = await invite('seat3');
    expect(third.status).toBe(201);

    // The fourth is refused even though nobody has accepted yet — an
    // unaccepted invite still holds its seat, or a company could invite past
    // its plan and let the seats fill themselves.
    const fourth = await invite('seat4');
    expect(fourth.status).toBe(403);
    expect(fourth.body.message).toContain('Starter');

    // Deactivating returns the seat.
    await request(app.getHttpServer())
      .patch(`/users/${third.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Deactivated' })
      .expect(200);
    expect((await invite('seat4b')).status).toBe(201);
  });

  it('reports usage against the plan, so the UI never has to guess the limit', async () => {
    const company = await request(app.getHttpServer())
      .get(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(company.body.usage.openJobs.limit).toBe(3);
    expect(company.body.usage.seats.limit).toBe(3);
    expect(company.body.usage.openJobs.used).toBe(3);
    expect(company.body.usage.seats.used).toBe(3);
  });

  it('treats Enterprise as unlimited, reported as null rather than a sentinel', async () => {
    await prisma.company.update({ where: { id: companyId }, data: { plan: 'Enterprise' } });

    const company = await request(app.getHttpServer())
      .get(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(company.body.usage.openJobs.limit).toBeNull();
    expect(company.body.usage.seats.limit).toBeNull();

    // And the cap is genuinely gone, not just hidden.
    expect((await publish('E2E Plan Unlimited')).status).toBe(201);
  });
});
