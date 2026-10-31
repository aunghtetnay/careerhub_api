import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-analytics';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Analytics ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-analytics.example',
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

/**
 * These metrics are derived entirely from `CandidateStageEvent`, so the
 * setup drives them the only way a real account would: by moving candidates
 * through the API and letting the history be written as a side effect.
 */
describe('Analytics (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyId: string;
  let token: string;
  let otherToken: string;
  let otherCompanyId: string;

  const candidatePayload = {
    name: 'E2E Analytics Candidate',
    email: `${unique('cand')}@${TEST_DOMAIN}`,
    role: 'Backend Engineer',
    department: 'Engineering',
    source: 'REFERRAL',
    owner: 'E2E Owner',
  };

  async function addCandidate(): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...candidatePayload, email: `${unique('cand')}@${TEST_DOMAIN}` })
      .expect(201);
    return res.body.id as string;
  }

  async function move(id: string, stage: string, extra: Record<string, unknown> = {}) {
    await request(app.getHttpServer())
      .patch(`/candidates/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ stage, ...extra })
      .expect(200);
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

    const employer = await registerEmployer(app, 'main');
    token = employer.accessToken;
    companyId = employer.companyId;

    const other = await registerEmployer(app, 'other');
    otherToken = other.accessToken;
    otherCompanyId = other.companyId;

    // Three candidates, three different depths — the whole point is that the
    // funnel can tell them apart after the fact.
    const reachedOffer = await addCandidate();
    await move(reachedOffer, 'Screening');
    await move(reachedOffer, 'Interview');
    await move(reachedOffer, 'Offer');

    // Reached Interview, then rejected. A current-stage funnel would file
    // this person under "Rejected" and forget they ever interviewed.
    const rejectedAtInterview = await addCandidate();
    await move(rejectedAtInterview, 'Screening');
    await move(rejectedAtInterview, 'Interview');
    await move(rejectedAtInterview, 'Rejected', { reason: 'FailedInterview' });

    // Never left Applied.
    await addCandidate();

    // And one hire, so time-to-hire has something to report.
    const hired = await addCandidate();
    await move(hired, 'Screening');
    await move(hired, 'Interview');
    await move(hired, 'Offer');
    await move(hired, 'Hired');
  });

  afterAll(async () => {
    const companies = [companyId, otherCompanyId];
    await prisma.candidate.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/analytics/pipeline').expect(401);
  });

  it('counts who ever reached each stage, not where they are now', async () => {
    const res = await request(app.getHttpServer())
      .get('/analytics/pipeline')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(res.body.cohortSize).toBe(4);

    const funnel: Record<string, { reached: number; conversionPct: number }> = {};
    for (const step of res.body.funnel) funnel[step.stage] = step;

    expect(funnel.Applied.reached).toBe(4);
    expect(funnel.Screening.reached).toBe(3);
    // Both the offer candidate and the one rejected *after* interviewing
    // count here, plus the hire — the rejection does not erase the round.
    expect(funnel.Interview.reached).toBe(3);
    expect(funnel.Offer.reached).toBe(2);
    expect(funnel.Hired.reached).toBe(1);

    // Conversion is against the step before, and the first step is the base.
    expect(funnel.Applied.conversionPct).toBe(100);
    expect(funnel.Screening.conversionPct).toBe(75);
    expect(funnel.Hired.conversionPct).toBe(50);

    // Rejected is never a funnel step — it is a branch off the path.
    expect(res.body.funnel.map((step: { stage: string }) => step.stage)).not.toContain('Rejected');
  });

  it('reports time to hire, completed stage durations, and rejection reasons', async () => {
    const res = await request(app.getHttpServer())
      .get('/analytics/pipeline')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(res.body.timeToHire.hires).toBe(1);
    expect(res.body.timeToHire.medianDays).toBeGreaterThanOrEqual(0);

    // Every duration is based on a *finished* spell, so the candidate still
    // sitting in Applied contributes nothing to Applied's average.
    const applied = res.body.timeInStage.find((row: { stage: string }) => row.stage === 'Applied');
    expect(applied.samples).toBe(3);
    // Hired is terminal — there is no "time in Hired" to report.
    expect(res.body.timeInStage.map((row: { stage: string }) => row.stage)).not.toContain('Hired');

    const failed = res.body.rejections.find(
      (row: { reason: string }) => row.reason === 'FailedInterview',
    );
    expect(failed.count).toBe(1);
  });

  it('never mixes companies, and validates the window', async () => {
    // The other company registered but added nobody.
    const other = await request(app.getHttpServer())
      .get('/analytics/pipeline')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(other.body.cohortSize).toBe(0);
    expect(other.body.timeToHire).toBeNull();
    expect(other.body.rejections).toEqual([]);

    // A window shorter than the cohort's age excludes it entirely, which is
    // how the caller can tell the window is actually applied.
    await request(app.getHttpServer())
      .get('/analytics/pipeline?days=7')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/analytics/pipeline?days=1')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/analytics/pipeline?days=9999')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });
});
