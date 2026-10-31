import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MailService } from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';
import { confirmEmail } from './confirm-email.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-portal-prefs';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
// Unusual on purpose: the dev DB holds real seeded jobs, and none of them
// will ever contain this word, so ranking assertions stay deterministic.
const MARKER = 'Zephyr';

async function registerEmployer(app: INestApplication<App>) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: 'E2E Portal Prefs Co',
      careersSlug: `${SLUG_PREFIX}-${unique('co')}`.toLowerCase(),
      website: 'https://e2e-portal-prefs.example',
      headquarters: 'Remote',
      supportEmail: `${unique('support')}@${TEST_DOMAIN}`,
      plan: 'Starter',
      adminName: 'E2E Prefs Admin',
      adminEmail: `${unique('admin')}@${TEST_DOMAIN}`,
      password: 'E2eStrongPw9',
    })
    .expect(201);
  // Scaffolding, not the thing under test — see `activateCompany`.
  const companyId = res.body.user.companyId as string;
  await activateCompany(app, companyId);
  return { accessToken: res.body.accessToken as string, companyId };
}

async function registerCandidate(app: INestApplication<App>, label: string) {
  const agent = request.agent(app.getHttpServer());
  const email = `${unique(label)}@${TEST_DOMAIN}`;
  const res = await agent
    .post('/auth/register')
    .send({ name: `E2E Prefs ${label}`, email, password: 'E2eStrongPw9' })
    .expect(201);
  const userId = res.body.user.id as string;
  await confirmEmail(app, userId);
  return { agent, email, accessToken: res.body.accessToken as string, userId };
}

describe('Portal preferences, recommendations, settings, and change-password (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailService: MailService;
  let companyId: string;
  let staffToken: string;
  let designerJobId: string;
  let engineerJobId: string;

  const createJob = async (overrides: Record<string, unknown>) => {
    const res = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        title: `E2E ${MARKER} Job`,
        department: `E2E ${MARKER} Other`,
        location: 'Nowhere',
        workMode: 'ON_SITE',
        employmentType: 'FULL_TIME',
        status: 'Open',
        openings: 1,
        tags: [],
        requirements: [],
        ...overrides,
      })
      .expect(201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = moduleFixture.get(PrismaService);
    mailService = moduleFixture.get(MailService);

    const employer = await registerEmployer(app);
    companyId = employer.companyId;
    staffToken = employer.accessToken;

    designerJobId = await createJob({
      title: `${MARKER} Product Designer`,
      department: `E2E ${MARKER} Design`,
      location: 'Zephyrville',
      workMode: 'HYBRID',
      employmentType: 'CONTRACT',
    });
    engineerJobId = await createJob({ title: `${MARKER} Platform Engineer` });
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { companyId } });
    await prisma.job.deleteMany({ where: { companyId } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('starts with empty preferences and no recommendations, flagged as unconfigured', async () => {
    const { accessToken } = await registerCandidate(app, 'empty');
    const prefs = await request(app.getHttpServer())
      .get('/portal/preferences')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(prefs.body).toEqual({
      preferredRoles: [],
      preferredCategories: [],
      preferredLocations: [],
      preferredEmploymentTypes: [],
      preferredWorkModes: [],
    });

    const recommended = await request(app.getHttpServer())
      .get('/portal/jobs/recommended')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(recommended.body).toEqual({
      hasPreferences: false,
      matchedBy: null,
      total: 0,
      page: 1,
      pageSize: 10,
      matches: [],
      jobs: [],
    });
  });

  it('round-trips preferences (trimmed, de-duplicated) and rejects an unknown enum', async () => {
    const { accessToken } = await registerCandidate(app, 'roundtrip');
    const res = await request(app.getHttpServer())
      .patch('/portal/preferences')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ preferredRoles: [' Designer ', 'Designer'], preferredWorkModes: ['REMOTE'] })
      .expect(200);
    expect(res.body).toMatchObject({ preferredRoles: ['Designer'], preferredWorkModes: ['REMOTE'] });
    expect(res.body).not.toHaveProperty('passwordHash');

    await request(app.getHttpServer())
      .patch('/portal/preferences')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ preferredEmploymentTypes: ['FREELANCE'] })
      .expect(400);
  });

  it('ranks the best-matching job first with its reasons, and drops it once applied to', async () => {
    const { accessToken } = await registerCandidate(app, 'ranked');
    await request(app.getHttpServer())
      .patch('/portal/preferences')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        preferredRoles: ['Product Designer'],
        preferredCategories: [`E2E ${MARKER} Design`],
        preferredLocations: ['Zephyrville, Nowhere'],
        preferredEmploymentTypes: ['CONTRACT'],
        preferredWorkModes: ['HYBRID'],
      })
      .expect(200);

    const before = await request(app.getHttpServer())
      .get('/portal/jobs/recommended?limit=20')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(before.body.hasPreferences).toBe(true);
    expect(before.body.matchedBy).toBe('rules');
    expect(before.body.jobs[0]).toMatchObject({
      id: designerJobId,
      // Every signal the candidate gave is met.
      matchScore: 100,
      matchReasons: ['Role: Product Designer', `E2E ${MARKER} Design`, 'Zephyrville', 'Contract', 'Hybrid'],
    });
    expect(before.body.jobs[0]).not.toHaveProperty('postedById');
    // Shares no signal at all with these preferences.
    expect(before.body.jobs.map((job: { id: string }) => job.id)).not.toContain(engineerJobId);

    await request(app.getHttpServer())
      .post(`/portal/jobs/${designerJobId}/apply`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    const after = await request(app.getHttpServer())
      .get('/portal/jobs/recommended?limit=20')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(after.body.jobs.map((job: { id: string }) => job.id)).not.toContain(designerJobId);
  });

  it('falls back to the profile headline when no role preference is set', async () => {
    const { accessToken } = await registerCandidate(app, 'headline');
    await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ headline: `${MARKER} platform specialist` })
      .expect(200);

    const res = await request(app.getHttpServer())
      .get('/portal/jobs/recommended?limit=20')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(res.body.hasPreferences).toBe(false);
    const engineer = res.body.jobs.find((job: { id: string }) => job.id === engineerJobId);
    expect(engineer?.matchReasons).toContain('Matches your headline');
  });

  it('matches a typo and a seniority prefix, and counts the profile position as a role', async () => {
    const seniorJobId = await createJob({ title: `Senior ${MARKER} Frontend Developer (React)` });
    const backendJobId = await createJob({ title: `${MARKER} Backend Developer` });

    const { accessToken } = await registerCandidate(app, 'fuzzy');
    await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ position: 'Frontend Develper' })
      .expect(200);

    const res = await request(app.getHttpServer())
      .get('/portal/jobs/recommended?limit=20')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    // A position alone counts as a preference now.
    expect(res.body.hasPreferences).toBe(true);
    const ids = res.body.jobs.map((job: { id: string }) => job.id);
    expect(ids).toContain(seniorJobId);
    // Sharing only the generic word "Developer" is not a match.
    expect(ids).not.toContain(backendJobId);

    // A perfect fit on everything but the role is still not a match.
    await request(app.getHttpServer())
      .patch('/portal/preferences')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ preferredLocations: ['Nowhere'], preferredEmploymentTypes: ['FULL_TIME'], preferredWorkModes: ['ON_SITE'] })
      .expect(200);
    const logistics = await request(app.getHttpServer())
      .get('/portal/jobs/recommended?limit=20')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(logistics.body.jobs.map((job: { id: string }) => job.id)).not.toContain(backendJobId);
    const senior = res.body.jobs.find((job: { id: string }) => job.id === seniorJobId);
    expect(senior.matchScore).toBeGreaterThanOrEqual(85);
    expect(senior.matchReasons[0]).toContain('Frontend Develper');

    // Paged: one job per page, same ranking, and `matches` indexes them all.
    const first = await request(app.getHttpServer())
      .get('/portal/jobs/recommended?page=1&pageSize=1')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(first.body.jobs).toHaveLength(1);
    expect(first.body.total).toBe(res.body.total);
    expect(first.body.matches.map((m: { id: string }) => m.id)).toEqual(ids);
    if (first.body.total > 1) {
      const second = await request(app.getHttpServer())
        .get('/portal/jobs/recommended?page=2&pageSize=1')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(second.body.jobs[0].id).toBe(ids[1]);
    }
  });

  it('turning email off still writes the in-app notification but sends no mail', async () => {
    const { accessToken, userId } = await registerCandidate(app, 'quiet');
    const settings = await request(app.getHttpServer())
      .get('/portal/settings')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(settings.body).toEqual({ emailNotifications: true });

    await request(app.getHttpServer())
      .patch('/portal/settings')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ emailNotifications: false })
      .expect(200, { emailNotifications: false });

    const sendSpy = vi.spyOn(mailService, 'send');
    await request(app.getHttpServer())
      .post(`/portal/jobs/${engineerJobId}/apply`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    expect(sendSpy).not.toHaveBeenCalled();
    sendSpy.mockRestore();

    const rows = await prisma.notification.findMany({ where: { userId } });
    expect(rows.map((row) => row.kind)).toEqual(['APPLICATION_RECEIVED']);
  });

  it('changes the password: checks the current one, signs out other sessions, keeps this one', async () => {
    const { agent, email, accessToken } = await registerCandidate(app, 'pw');
    const change = (body: Record<string, string>) =>
      request(app.getHttpServer())
        .post('/auth/change-password')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(body);

    await request(app.getHttpServer())
      .post('/auth/change-password')
      .send({ currentPassword: 'E2eStrongPw9', newPassword: 'NewStrongPw456' })
      .expect(401);
    await change({ currentPassword: 'wrong-password', newPassword: 'NewStrongPw456' }).expect(400);
    await change({ currentPassword: 'E2eStrongPw9', newPassword: 'short' }).expect(400);
    await change({ currentPassword: 'E2eStrongPw9', newPassword: 'E2eStrongPw9' }).expect(400);

    const ok = await change({ currentPassword: 'E2eStrongPw9', newPassword: 'NewStrongPw456' }).expect(200);
    expect(ok.body.accessToken).toEqual(expect.any(String));
    expect(ok.headers['set-cookie']).toBeDefined();

    // `agent` still holds the refresh cookie from registration — a stand-in
    // for "another device", now signed out by the tokenVersion bump.
    await agent.post('/auth/refresh').expect(401);

    await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'E2eStrongPw9' }).expect(401);
    await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'NewStrongPw456' }).expect(200);
  });
});
