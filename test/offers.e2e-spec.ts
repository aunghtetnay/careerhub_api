import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { vi } from 'vitest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { OffersScheduler } from '../src/offers/offers.scheduler.js';
import { MailService } from '../src/mail/mail.service.js';
import { activateCompany } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
/** The seeded demo accounts (`@careerhub.io`) were created by
 * `prisma/seed.ts` with this password. It predates the strength rules and
 * would be refused if set through the app today — the seed writes the hash
 * directly, so it still works, but it is not a password this app would
 * accept from a user. */
const SEED_PASSWORD = 'Password123!';

const SLUG_PREFIX = 'e2e-offers';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Offers ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-offers.example',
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

const validOfferPayload = {
  candidateName: 'E2E Test Candidate',
  role: 'E2E Test Engineer',
  department: 'Engineering',
  baseSalary: 90000,
  equity: '0.05%',
  startDate: '2026-11-02',
  approvers: ['E2E Approver'],
  owner: 'E2E Owner',
};

describe('Offers (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailService: MailService;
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

    mailService = app.get(MailService);

    const companyA = await registerEmployer(app, 'A');
    const companyB = await registerEmployer(app, 'B');
    companyAId = companyA.companyId;
    companyBId = companyB.companyId;
    tokenA = companyA.accessToken;
    tokenB = companyB.accessToken;
  });

  afterAll(async () => {
    await prisma.offer.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.candidate.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/offers').expect(401);
  });

  it('creates an offer for the caller\'s own company, always starting Draft with no approvals', async () => {
    const res = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validOfferPayload)
      .expect(201);

    expect(res.body).toMatchObject({
      companyId: companyAId,
      candidateName: 'E2E Test Candidate',
      currency: 'USD',
      status: 'DRAFT',
      approvalsReceived: 0,
    });
  });

  it('scopes the list to the caller\'s own company — company B never sees company A\'s offer', async () => {
    const [listA, listB] = await Promise.all([
      request(app.getHttpServer())
        .get('/offers')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200),
      request(app.getHttpServer())
        .get('/offers')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200),
    ]);

    expect(
      listA.body.some((o: { candidateName: string }) => o.candidateName === 'E2E Test Candidate'),
    ).toBe(true);
    expect(
      listB.body.some((o: { candidateName: string }) => o.candidateName === 'E2E Test Candidate'),
    ).toBe(false);
    expect(
      listA.body.every((o: { companyId: string }) => o.companyId === companyAId),
    ).toBe(true);
  });

  it('moves through the approval chain by PATCH and rejects cross-company access to it', async () => {
    const created = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validOfferPayload)
      .expect(201);
    const offerId: string = created.body.id;

    const requested = await request(app.getHttpServer())
      .patch(`/offers/${offerId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'PENDING_APPROVAL' })
      .expect(200);
    expect(requested.body).toMatchObject({ status: 'PENDING_APPROVAL' });

    const withdrawn = await request(app.getHttpServer())
      .patch(`/offers/${offerId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'WITHDRAWN' })
      .expect(200);
    expect(withdrawn.body).toMatchObject({ status: 'WITHDRAWN' });

    // Company B's session can't read or write company A's offer by id, even
    // knowing its real id — enforced server-side, not client-trusted.
    await request(app.getHttpServer())
      .get(`/offers/${offerId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/offers/${offerId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ status: 'ACCEPTED' })
      .expect(404);
  });

  it('rejects an invalid enum value on update', async () => {
    const created = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validOfferPayload)
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/offers/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'CARRIER_PIGEON' })
      .expect(400);
  });

  it('stores an optional candidateId link, rejecting one from another company', async () => {
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Linked Candidate',
        email: 'e2e.linked@example.com',
        role: 'E2E Test Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const linked = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validOfferPayload, candidateId: candidate.body.id })
      .expect(201);
    expect(linked.body.candidateId).toBe(candidate.body.id);

    await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ ...validOfferPayload, candidateId: candidate.body.id })
      .expect(400);
  });

  it('gives a sent offer a deadline, nudges before it, and closes it after', async () => {
    const scheduler = app.get(OffersScheduler);
    const sendSpy = vi.spyOn(mailService, 'send');

    // Linked, because the nudge and the closing notice are addressed to
    // the candidate — an offer with nobody attached has nobody to tell.
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Deadline Candidate',
        email: 'e2e.deadline@example.com',
        role: 'E2E Test Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const offer = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validOfferPayload, candidateId: candidate.body.id })
      .expect(201);
    // Drafting does not start the clock — the candidate cannot see it yet.
    expect(offer.body.expiresAt).toBeNull();

    const sent = await request(app.getHttpServer())
      .patch(`/offers/${offer.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'SENT' })
      .expect(200);
    // Sending does, with a default rather than nothing: an offer with no
    // closing date reads as open forever, which is how one gets missed.
    expect(sent.body.expiresAt).not.toBeNull();

    // Two days out: nudge once, and not again the next morning.
    await prisma.offer.update({
      where: { id: offer.body.id },
      data: { expiresAt: new Date(Date.now() + 2 * 86_400_000), reminderSentAt: null },
    });
    sendSpy.mockClear();
    expect(await scheduler.nudgeExpiringSoon()).toBe(1);
    expect(await scheduler.nudgeExpiringSoon()).toBe(0);

    // Past the deadline. The status is settled and both sides are told —
    // an offer nobody answered is a decision the team now has to make.
    await prisma.offer.update({
      where: { id: offer.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    sendSpy.mockClear();
    expect(await scheduler.expireLapsed()).toBe(1);
    expect(await scheduler.expireLapsed()).toBe(0);

    const closed = await prisma.offer.findUniqueOrThrow({ where: { id: offer.body.id } });
    expect(closed.status).toBe('EXPIRED');
    // Settled by the deadline passing rather than by anyone answering, but
    // settled all the same — an expiry with no `decidedAt` would drop out
    // of every "offers closed this month" count.
    expect(closed.decidedAt).not.toBeNull();
    expect(
      sendSpy.mock.calls.some((call) => call[0].subject.includes('did not respond')),
    ).toBe(true);
  });

  /**
   * `status` is a current value with no date on it, and `updatedAt` moves on
   * any edit — correcting a typo in an accepted offer next March would move
   * that acceptance into March. So "how many offers did we send this year"
   * was not a question the data could answer. These two columns are the
   * answer, and the same reasoning that put `CandidateStageEvent` behind the
   * funnel rather than inferring it from each candidate's current stage.
   */
  it('records when an offer went out and when it was settled', async () => {
    const draft = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validOfferPayload)
      .expect(201);
    // A draft has reached neither point.
    expect(draft.body.sentAt).toBeNull();
    expect(draft.body.decidedAt).toBeNull();

    const sent = await request(app.getHttpServer())
      .patch(`/offers/${draft.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'SENT' })
      .expect(200);
    expect(sent.body.sentAt).not.toBeNull();
    // Sending is not settling — the candidate has not answered.
    expect(sent.body.decidedAt).toBeNull();

    // An edit that does not move the status leaves both alone, which is the
    // whole point of not using `updatedAt`.
    const edited = await request(app.getHttpServer())
      .patch(`/offers/${draft.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ equity: '0.05%' })
      .expect(200);
    expect(edited.body.sentAt).toBe(sent.body.sentAt);
    expect(edited.body.decidedAt).toBeNull();

    const withdrawn = await request(app.getHttpServer())
      .patch(`/offers/${draft.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'WITHDRAWN' })
      .expect(200);
    expect(withdrawn.body.decidedAt).not.toBeNull();
    // And the send date is not rewritten by the ending — when the candidate
    // first saw it stays true however it finished.
    expect(withdrawn.body.sentAt).toBe(sent.body.sentAt);
  });

  it('sends an offer with no approvers, which is how the pipeline sends one', async () => {
    // Requiring at least one approver made every team invent a name, and
    // made sending an offer straight from the pipeline impossible without
    // fabricating data.
    const offer = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validOfferPayload, approvers: [] })
      .expect(201);
    expect(offer.body.approvers).toEqual([]);

    await request(app.getHttpServer())
      .patch(`/offers/${offer.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'SENT' })
      .expect(200);
  });

  it('requires ?companyId for a platform operator, and can\'t write offers at all', async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;

    // No `companyId` — an operator has none of its own, unlike a STAFF session.
    await request(app.getHttpServer())
      .get('/offers')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get(`/offers?companyId=${companyAId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(
          body.every((o: { companyId: string }) => o.companyId === companyAId),
        ).toBe(true);
      });

    // Read-only — creating/editing offers is a STAFF action even for an
    // operator.
    await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send(validOfferPayload)
      .expect(403);
  });
});
