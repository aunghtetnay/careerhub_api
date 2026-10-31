import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-public-jobs';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Public Jobs ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-public-jobs.example',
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

function jobPayload(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    title: 'E2E Public Test Engineer',
    department: 'Engineering',
    location: 'Remote',
    workMode: 'REMOTE',
    employmentType: 'FULL_TIME',
    status: 'Open',
    openings: 1,
    tags: ['e2e'],
    requirements: ['2+ years of experience'],
    ...overrides,
  };
}

describe('Public jobs (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyAId: string;
  let companyBId: string;
  let tokenA: string;
  let tokenB: string;
  let openJobAId: string;
  let openJobBId: string;
  let draftJobId: string;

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

    const openA = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(jobPayload({ title: 'E2E Public Open A' }))
      .expect(201);
    openJobAId = openA.body.id;

    const openB = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenB}`)
      .send(jobPayload({ title: 'E2E Public Open B', department: 'Design' }))
      .expect(201);
    openJobBId = openB.body.id;

    const draft = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(jobPayload({ title: 'E2E Public Draft A', status: 'Draft' }))
      .expect(201);
    draftJobId = draft.body.id;
  });

  afterAll(async () => {
    await prisma.job.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('succeeds with no Authorization header at all', async () => {
    await request(app.getHttpServer()).get('/public/jobs').expect(200);
  });

  // The dev DB has real seeded jobs too, so every list assertion narrows to
  // this spec's own rows with `q` rather than assuming an empty table.
  const OWN = '/public/jobs?q=E2E%20Public&pageSize=50';

  it('returns a page of Open jobs across both companies, with company name, and excludes Draft', async () => {
    const res = await request(app.getHttpServer()).get(OWN).expect(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 50 });
    const ids = res.body.items.map((job: { id: string }) => job.id);

    expect(ids).toEqual(expect.arrayContaining([openJobAId, openJobBId]));
    expect(ids).not.toContain(draftJobId);
    expect(res.body.total).toBe(ids.length);

    const jobA = res.body.items.find((job: { id: string }) => job.id === openJobAId);
    expect(jobA).toMatchObject({
      companyId: companyAId,
      companyName: 'E2E Public Jobs A',
      title: 'E2E Public Open A',
      department: 'Engineering',
      location: 'Remote',
      workMode: 'REMOTE',
      employmentType: 'FULL_TIME',
      tags: ['e2e'],
      requirements: ['2+ years of experience'],
      openings: 1,
    });
  });

  it('never leaks internal-only fields', async () => {
    const res = await request(app.getHttpServer()).get(OWN).expect(200);
    const jobA = res.body.items.find((job: { id: string }) => job.id === openJobAId);

    expect(jobA).not.toHaveProperty('candidates');
    expect(jobA).not.toHaveProperty('candidateNames');
    expect(jobA).not.toHaveProperty('postedById');
  });

  it('filters server-side by category (repeated param), type, mode, and date posted', async () => {
    const byCategory = await request(app.getHttpServer())
      .get(`${OWN}&categories=Design&categories=Nonexistent`)
      .expect(200);
    expect(byCategory.body.items.map((job: { id: string }) => job.id)).toEqual([openJobBId]);

    const byType = await request(app.getHttpServer()).get(`${OWN}&types=CONTRACT`).expect(200);
    expect(byType.body.total).toBe(0);

    const byMode = await request(app.getHttpServer()).get(`${OWN}&modes=REMOTE&location=remote`).expect(200);
    expect(byMode.body.total).toBe(2);

    // Backdate B past the 7-day window; A (posted just now) stays in.
    await prisma.$executeRaw`UPDATE jobs SET "postedAt" = now() - interval '20 days' WHERE id = ${openJobBId}`;
    const recent = await request(app.getHttpServer()).get(`${OWN}&postedWithin=7d`).expect(200);
    expect(recent.body.items.map((job: { id: string }) => job.id)).toEqual([openJobAId]);

    const oldestFirst = await request(app.getHttpServer()).get(`${OWN}&sort=oldest`).expect(200);
    expect(oldestFirst.body.items[0].id).toBe(openJobBId);
  });

  it('paginates, and rejects out-of-range or unknown query values', async () => {
    const first = await request(app.getHttpServer()).get('/public/jobs?q=E2E%20Public&pageSize=1').expect(200);
    const second = await request(app.getHttpServer())
      .get('/public/jobs?q=E2E%20Public&pageSize=1&page=2')
      .expect(200);
    expect(first.body.items).toHaveLength(1);
    expect(second.body.items).toHaveLength(1);
    expect(first.body.items[0].id).not.toBe(second.body.items[0].id);
    expect(first.body.total).toBe(2);

    await request(app.getHttpServer()).get('/public/jobs?pageSize=500').expect(400);
    await request(app.getHttpServer()).get('/public/jobs?types=FREELANCE').expect(400);
    await request(app.getHttpServer()).get('/public/jobs?postedWithin=90d').expect(400);
  });

  it('serves one open job by id, 404ing a draft', async () => {
    const res = await request(app.getHttpServer()).get(`/public/jobs/${openJobAId}`).expect(200);
    expect(res.body).toMatchObject({ id: openJobAId, companyName: 'E2E Public Jobs A' });
    expect(res.body).not.toHaveProperty('postedById');

    await request(app.getHttpServer()).get(`/public/jobs/${draftJobId}`).expect(404);
  });

  it('treats a % or _ in the search box as literal text, not as a wildcard', async () => {
    // Prisma passes `contains` straight into a SQL LIKE pattern, so these
    // used to be wildcards: searching `%` returned every job on the board
    // and `_` matched any single character. Not dangerous — the value is
    // still a bound parameter — but a search box that ignores what you typed
    // looks broken.
    const all = await request(app.getHttpServer()).get('/public/jobs').expect(200);
    expect(all.body.total).toBeGreaterThan(0);

    const percent = await request(app.getHttpServer())
      .get('/public/jobs?q=%25')
      .expect(200);
    expect(percent.body.total).toBe(0);

    const underscore = await request(app.getHttpServer())
      .get('/public/jobs?q=_')
      .expect(200);
    expect(underscore.body.total).toBe(0);

    // And an ordinary search still works, so the escaping did not break it.
    const real = await request(app.getHttpServer())
      .get('/public/jobs?q=E2E%20Public')
      .expect(200);
    expect(real.body.total).toBeGreaterThan(0);
  });

  it('reports facets counted over every open job', async () => {
    const res = await request(app.getHttpServer()).get('/public/jobs/facets').expect(200);
    expect(res.body.total).toBeGreaterThanOrEqual(2);
    expect(res.body.companyNames).toEqual(expect.arrayContaining(['E2E Public Jobs A', 'E2E Public Jobs B']));
    const departments = res.body.categories.map((facet: { value: string }) => facet.value);
    expect(departments).toEqual(expect.arrayContaining(['Engineering', 'Design']));
  });
});
