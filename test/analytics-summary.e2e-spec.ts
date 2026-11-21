import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-summary';
const SEED_PASSWORD = 'Password123!';
const DAY_MS = 24 * 60 * 60 * 1000;
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** A window that comfortably contains "a few days ago" and nothing older. */
const WINDOW_DAYS = 30;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Summary ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-summary.example',
      headquarters: 'Remote',
      supportEmail: `${unique(label)}@${TEST_DOMAIN}`,
      plan: 'Starter',
      adminName: `E2E ${label} Admin`,
      adminEmail: `${unique(label)}@${TEST_DOMAIN}`,
      password: 'E2eStrongPw9',
    })
    .expect(201);
  const companyId = res.body.user.companyId as string;
  await activateCompany(app, companyId);
  return { accessToken: res.body.accessToken as string, companyId };
}

/**
 * The counts a hiring lead asks for by name: how many applied, how many
 * were offered, how many were hired, in a period they choose.
 *
 * These are **event-dated**, which is the whole difference from the funnel
 * in `analytics.e2e-spec`. That one follows a cohort wherever it goes; this
 * one counts what happened inside the window, whenever the person first
 * appeared. The fixtures below deliberately include a candidate who applied
 * long before the window and was offered inside it, because that is the
 * case the two reports answer differently.
 */
describe('Analytics summary (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyId: string;
  let otherCompanyId: string;
  let token: string;
  let otherToken: string;
  let operatorToken: string;

  /** Inside the reporting window, but not so close to the edge that a slow
   * run could push it out. */
  const recently = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY_MS);
  /** Comfortably before it. */
  const longAgo = new Date(Date.now() - 400 * DAY_MS);

  const windowQuery = `from=${recently(WINDOW_DAYS).toISOString()}&to=${new Date(Date.now() + 60_000).toISOString()}`;

  async function addCandidate(authToken: string, createdAt?: Date): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'E2E Summary Candidate',
        email: `${unique('cand')}@${TEST_DOMAIN}`,
        role: 'Backend Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);
    const id = res.body.id as string;
    if (createdAt) {
      await prisma.candidate.update({ where: { id }, data: { createdAt } });
    }
    return id;
  }

  /** Creates an offer and back-dates its lifecycle, because the point of
   * every assertion here is *when* each thing happened. */
  async function addOffer(opts: {
    sentAt: Date | null;
    decidedAt?: Date;
    status: 'SENT' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'WITHDRAWN';
  }) {
    const res = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        candidateName: 'E2E Summary Candidate',
        role: 'Backend Engineer',
        department: 'Engineering',
        baseSalary: 2_000_000,
        equity: '—',
        startDate: new Date(Date.now() + 30 * DAY_MS).toISOString(),
        approvers: [],
        owner: 'E2E Owner',
      })
      .expect(201);
    await prisma.offer.update({
      where: { id: res.body.id },
      data: { status: opts.status, sentAt: opts.sentAt, decidedAt: opts.decidedAt ?? null },
    });
    return res.body.id as string;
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

    const main = await registerEmployer(app, 'main');
    token = main.accessToken;
    companyId = main.companyId;

    const other = await registerEmployer(app, 'other');
    otherToken = other.accessToken;
    otherCompanyId = other.companyId;

    const operator = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    operatorToken = operator.body.accessToken;

    // Two applied inside the window, one long before it. The old one is
    // the interesting fixture: it is offered *inside* the window, so it
    // must count toward offers and not toward applications.
    await addCandidate(token, recently(5));
    await addCandidate(token, recently(3));
    const veteran = await addCandidate(token, longAgo);

    // Interviewed in the window — twice, to prove the count is of people
    // and not of events.
    await request(app.getHttpServer())
      .patch(`/candidates/${veteran}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ stage: 'Screening' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/candidates/${veteran}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ stage: 'Interview' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/candidates/${veteran}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ stage: 'Screening' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/candidates/${veteran}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ stage: 'Interview' })
      .expect(200);

    // Four offers answered inside the window, one still open, and one
    // sent before these columns existed.
    await addOffer({ sentAt: recently(10), decidedAt: recently(4), status: 'ACCEPTED' });
    await addOffer({ sentAt: recently(9), decidedAt: recently(6), status: 'ACCEPTED' });
    await addOffer({ sentAt: recently(8), decidedAt: recently(2), status: 'DECLINED' });
    await addOffer({ sentAt: recently(20), decidedAt: recently(1), status: 'EXPIRED' });
    await addOffer({ sentAt: recently(7), status: 'SENT' });
    await addOffer({ sentAt: null, status: 'ACCEPTED' });
  });

  afterAll(async () => {
    const companies = [companyId, otherCompanyId];
    await prisma.hire.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.offer.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.candidate.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: companies } } });
    // Only this spec's own users. Most specs here delete every account on
    // the shared test domain, which works only because files run
    // sequentially — and shows up as an unrelated spec's correct password
    // suddenly returning 401 whenever that assumption slips. Scoping the
    // delete to the companies this file created costs nothing and cannot
    // take anyone else's session with it.
    await prisma.user.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  const get = (query: string, authToken: string) =>
    request(app.getHttpServer())
      .get(`/analytics/summary?${query}`)
      .set('Authorization', `Bearer ${authToken}`);

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/analytics/summary').expect(401);
  });

  it('counts what happened in the window, not who applied in it', async () => {
    const res = await get(windowQuery, token).expect(200);

    expect(res.body.scope).toBe('company');
    // Two of the three applied inside the window; the veteran did not.
    expect(res.body.applied.current).toBe(2);
    // But the veteran was interviewed inside it, and counts once despite
    // two trips through the stage.
    expect(res.body.interviewed.current).toBe(1);
    // Five offers have a send date; the sixth predates the column.
    expect(res.body.offersSent.current).toBe(5);
    expect(res.body.offersAccepted.current).toBe(2);
    expect(res.body.offersDeclined.current).toBe(1);
    expect(res.body.offersExpired.current).toBe(1);
    expect(res.body.offersWithdrawn.current).toBe(0);
  });

  it('rates acceptance against answers, not against everything sent', async () => {
    const res = await get(windowQuery, token).expect(200);
    // Two accepted, one declined. The expired offer is not a "no" — nobody
    // said anything — and the still-open one has not been answered yet.
    expect(res.body.acceptRatePct.current).toBe(67);
  });

  it('reports how long candidates took to answer, and on how many', async () => {
    const res = await get(windowQuery, token).expect(200);
    // The four offers decided in the window: 6, 3, 6 and 19 days.
    expect(res.body.timeToDecide.samples).toBe(4);
    expect(res.body.timeToDecide.medianDays).toBe(6);
  });

  it('says how many offers it cannot date, rather than quietly dropping them', async () => {
    const res = await get(windowQuery, token).expect(200);
    // The one created without a `sentAt`. Without this the offers list
    // would show six and the report five, with nothing to explain the gap.
    expect(res.body.untimestampedOffers).toBe(1);
  });

  it('echoes the window and the comparison window it used', async () => {
    const res = await get(windowQuery, token).expect(200);
    expect(res.body.days).toBe(WINDOW_DAYS);
    expect(new Date(res.body.previousTo).getTime()).toBe(new Date(res.body.from).getTime());
    expect(new Date(res.body.previousFrom).getTime()).toBeLessThan(
      new Date(res.body.previousTo).getTime(),
    );
  });

  it('never mixes companies', async () => {
    const res = await get(windowQuery, otherToken).expect(200);
    expect(res.body.applied.current).toBe(0);
    expect(res.body.offersSent.current).toBe(0);
    expect(res.body.acceptRatePct.current).toBeNull();
    expect(res.body.timeToDecide).toBeNull();
  });

  describe('as a platform operator', () => {
    it('answers for the whole estate when no company is named', async () => {
      const res = await get(windowQuery, operatorToken).expect(200);

      expect(res.body.scope).toBe('platform');
      // At least this spec's own fixtures, plus whatever else exists.
      expect(res.body.applied.current).toBeGreaterThanOrEqual(2);
      expect(res.body.offersSent.current).toBeGreaterThanOrEqual(5);
      // The two companies this spec registered joined inside the window.
      expect(res.body.newCompanies.current).toBeGreaterThanOrEqual(2);
    });

    it('narrows to one company when named, and drops the platform-only figure', async () => {
      const res = await get(`${windowQuery}&companyId=${companyId}`, operatorToken).expect(200);
      expect(res.body.scope).toBe('company');
      expect(res.body.applied.current).toBe(2);
      expect(res.body.newCompanies).toBeUndefined();
    });
  });

  it('validates the period the same way the pipeline report does', async () => {
    await get('from=2026-07-01T00:00:00.000Z&to=2026-04-01T00:00:00.000Z', token).expect(400);
    await get('from=not-a-date', token).expect(400);
  });
});
