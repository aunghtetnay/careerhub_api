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

const SLUG_PREFIX = 'e2e-jobs';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Jobs ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-jobs.example',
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

const validJobPayload = {
  title: 'E2E Test Engineer',
  department: 'Engineering',
  location: 'Remote',
  workMode: 'REMOTE',
  employmentType: 'FULL_TIME',
  status: 'Open',
  openings: 1,
  tags: ['e2e'],
  requirements: ['2+ years of experience'],
};

describe('Jobs (e2e)', () => {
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
    await prisma.job.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/jobs').expect(401);
  });

  it('creates a job for the caller\'s own company, never a client-supplied one', async () => {
    const res = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validJobPayload)
      .expect(201);

    expect(res.body).toMatchObject({
      companyId: companyAId,
      title: 'E2E Test Engineer',
      workMode: 'REMOTE',
      status: 'Open',
      candidates: 0,
      candidateNames: [],
    });
  });

  it('scopes the list to the caller\'s own company — company B never sees company A\'s job', async () => {
    const [listA, listB] = await Promise.all([
      request(app.getHttpServer()).get('/jobs').set('Authorization', `Bearer ${tokenA}`).expect(200),
      request(app.getHttpServer()).get('/jobs').set('Authorization', `Bearer ${tokenB}`).expect(200),
    ]);

    expect(listA.body.some((job: { title: string }) => job.title === 'E2E Test Engineer')).toBe(true);
    expect(listB.body.some((job: { title: string }) => job.title === 'E2E Test Engineer')).toBe(false);
    expect(listA.body.every((job: { companyId: string }) => job.companyId === companyAId)).toBe(true);
  });

  it('updates and duplicates a job, and rejects cross-company access to it', async () => {
    const created = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validJobPayload)
      .expect(201);
    const jobId: string = created.body.id;

    await request(app.getHttpServer())
      .patch(`/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'Closed' })
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('Closed'));

    // Company B's session can't read or write company A's job by id, even
    // knowing its real id — the company scope is enforced server-side, not
    // trusted from the client.
    await request(app.getHttpServer())
      .get(`/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ status: 'Draft' })
      .expect(404);

    const duplicated = await request(app.getHttpServer())
      .post(`/jobs/${jobId}/duplicate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(201);

    expect(duplicated.body).toMatchObject({
      companyId: companyAId,
      title: 'E2E Test Engineer (Copy)',
      status: 'Draft',
      candidates: 0,
      candidateNames: [],
    });
  });

  it('rejects an invalid enum value on create', async () => {
    await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validJobPayload, workMode: 'FROM_THE_MOON' })
      .expect(400);
  });

  it('refuses a closing date in the past, but still lets an expired job be edited', async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validJobPayload, title: 'E2E Expired On Create', closingDate: yesterday })
      .expect(400);

    const job = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validJobPayload, title: 'E2E Closing Soon', closingDate: tomorrow })
      .expect(201);

    // Moving it backwards is refused...
    await request(app.getHttpServer())
      .patch(`/jobs/${job.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ closingDate: yesterday })
      .expect(400);

    // ...but a job whose date has already passed must stay editable, which
    // means re-sending the stored date has to keep working.
    await prisma.job.update({
      where: { id: job.body.id },
      data: { closingDate: new Date(yesterday) },
    });
    const stored = await prisma.job.findUniqueOrThrow({ where: { id: job.body.id } });
    await request(app.getHttpServer())
      .patch(`/jobs/${job.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'E2E Closing Soon, retitled', closingDate: stored.closingDate!.toISOString() })
      .expect(200);
  });

  it('hides a job past its closing date from the public board without anyone acting', async () => {
    const job = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validJobPayload, title: 'E2E Deadline Job', status: 'Open' })
      .expect(201);
    await request(app.getHttpServer()).get(`/public/jobs/${job.body.id}`).expect(200);

    // Backdated directly: the point is that no scheduled task has to run.
    await prisma.job.update({
      where: { id: job.body.id },
      data: { closingDate: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    });

    await request(app.getHttpServer()).get(`/public/jobs/${job.body.id}`).expect(404);
    // Still Open on the company's own board, so the recruiter can see it
    // needs a decision rather than finding it silently changed.
    const own = await request(app.getHttpServer())
      .get(`/jobs/${job.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(own.body.status).toBe('Open');
  });

  it('archives instead of deleting, and keeps the applicants', async () => {
    const job = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validJobPayload, title: 'E2E Archive Me', status: 'Open' })
      .expect(201);

    const archived = await request(app.getHttpServer())
      .delete(`/jobs/${job.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    // Archiving closes it too — an archived job left Open would still read
    // as open everywhere it is counted, including against the plan quota.
    expect(archived.body.status).toBe('Closed');
    expect(archived.body.archivedAt).not.toBeNull();

    // The row is still there, with its history.
    expect(await prisma.job.findUnique({ where: { id: job.body.id } })).not.toBeNull();

    // Gone from the live list, present in the archive view, never public.
    const live = await request(app.getHttpServer())
      .get('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(live.body.some((row: { id: string }) => row.id === job.body.id)).toBe(false);
    const archive = await request(app.getHttpServer())
      .get('/jobs?archived=true')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(archive.body.some((row: { id: string }) => row.id === job.body.id)).toBe(true);
    await request(app.getHttpServer()).get(`/public/jobs/${job.body.id}`).expect(404);

    // It cannot be republished straight from the archive.
    await request(app.getHttpServer())
      .patch(`/jobs/${job.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'Open' })
      .expect(400);
    await request(app.getHttpServer())
      .delete(`/jobs/${job.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(400);

    // Restoring returns it as Closed — republishing stays a decision, and
    // has to pass the plan check like any other.
    const restored = await request(app.getHttpServer())
      .post(`/jobs/${job.body.id}/restore`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(201);
    expect(restored.body.archivedAt).toBeNull();
    expect(restored.body.status).toBe('Closed');
  });

  it('requires ?companyId for a platform operator, and can\'t write jobs at all', async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;

    // No `companyId` — an operator has none of its own, unlike a STAFF session.
    await request(app.getHttpServer())
      .get('/jobs')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get(`/jobs?companyId=${companyAId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.every((job: { companyId: string }) => job.companyId === companyAId)).toBe(true);
      });

    // Read-only — creating/editing jobs is a STAFF action even for an operator.
    await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send(validJobPayload)
      .expect(403);
  });
});
