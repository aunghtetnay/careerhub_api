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

const SLUG_PREFIX = 'e2e-hires';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Hires ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-hires.example',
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

const validHirePayload = {
  name: 'E2E Test Hire',
  role: 'E2E Test Engineer',
  department: 'Engineering',
  startDate: '2026-11-02',
  owner: 'E2E Owner',
  tasksTotal: 12,
  documentsRequired: 4,
};

describe('Hires (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyAId: string;
  let companyBId: string;
  let tokenA: string;
  let tokenB: string;
  // An accepted offer (with a linked candidate) for company A, used by the
  // real-relation tests below — created once in `beforeAll` since accepting
  // an offer needs its own candidate + offer + PATCH-to-ACCEPTED setup.
  let acceptedOfferId: string;
  let acceptedOfferCandidateId: string;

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

    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Accepted Candidate',
        email: 'e2e.accepted-candidate@example.com',
        role: 'E2E Test Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);
    acceptedOfferCandidateId = candidate.body.id;

    const offer = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        candidateName: 'E2E Accepted Candidate',
        role: 'E2E Test Engineer',
        department: 'Engineering',
        baseSalary: 90000,
        equity: '0.05%',
        startDate: '2026-11-02',
        approvers: ['E2E Approver'],
        owner: 'E2E Owner',
        candidateId: acceptedOfferCandidateId,
      })
      .expect(201);
    acceptedOfferId = offer.body.id;

    await request(app.getHttpServer())
      .patch(`/offers/${acceptedOfferId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'ACCEPTED' })
      .expect(200);
  });

  afterAll(async () => {
    await prisma.hire.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.offer.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.candidate.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/hires').expect(401);
  });

  it('creates a hire for the caller\'s own company, always starting Pre-boarding with nothing completed', async () => {
    const res = await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validHirePayload)
      .expect(201);

    expect(res.body).toMatchObject({
      companyId: companyAId,
      name: 'E2E Test Hire',
      status: 'PRE_BOARDING',
      tasksCompleted: 0,
      documentsReceived: 0,
      hrisSync: 'NOT_STARTED',
    });
  });

  it('scopes the list to the caller\'s own company — company B never sees company A\'s hire', async () => {
    const [listA, listB] = await Promise.all([
      request(app.getHttpServer())
        .get('/hires')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200),
      request(app.getHttpServer())
        .get('/hires')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200),
    ]);

    expect(listA.body.some((h: { name: string }) => h.name === 'E2E Test Hire')).toBe(true);
    expect(listB.body.some((h: { name: string }) => h.name === 'E2E Test Hire')).toBe(false);
    expect(
      listA.body.every((h: { companyId: string }) => h.companyId === companyAId),
    ).toBe(true);
  });

  it('retries HRIS sync and cancels onboarding by PATCH, and rejects cross-company access to it', async () => {
    const created = await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validHirePayload)
      .expect(201);
    const hireId: string = created.body.id;

    await request(app.getHttpServer())
      .patch(`/hires/${hireId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ hrisSync: 'FAILED' })
      .expect(200);

    const retried = await request(app.getHttpServer())
      .patch(`/hires/${hireId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ hrisSync: 'SYNCED' })
      .expect(200);
    expect(retried.body).toMatchObject({ hrisSync: 'SYNCED' });

    const cancelled = await request(app.getHttpServer())
      .patch(`/hires/${hireId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED' });

    // Company B's session can't read or write company A's hire by id, even
    // knowing its real id — enforced server-side, not client-trusted.
    await request(app.getHttpServer())
      .get(`/hires/${hireId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/hires/${hireId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ status: 'COMPLETED' })
      .expect(404);
  });

  it('rejects an invalid enum value on update', async () => {
    const created = await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validHirePayload)
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/hires/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'CARRIER_PIGEON' })
      .expect(400);
  });

  it('requires ?companyId for a platform operator, and can\'t write hires at all', async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;

    // No `companyId` — an operator has none of its own, unlike a STAFF session.
    await request(app.getHttpServer())
      .get('/hires')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get(`/hires?companyId=${companyAId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(
          body.every((h: { companyId: string }) => h.companyId === companyAId),
        ).toBe(true);
      });

    // Read-only — creating/editing hires is a STAFF action even for an
    // operator.
    await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send(validHirePayload)
      .expect(403);
  });

  it('creates a hire from an accepted offer, deriving candidateId from it', async () => {
    const res = await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validHirePayload, offerId: acceptedOfferId })
      .expect(201);

    expect(res.body).toMatchObject({
      offerId: acceptedOfferId,
      candidateId: acceptedOfferCandidateId,
    });

    await prisma.hire.delete({ where: { id: res.body.id } });
  });

  it('rejects an offerId for an offer that is not yet accepted', async () => {
    const draftOffer = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        candidateName: 'E2E Draft Offer Candidate',
        role: 'E2E Test Engineer',
        department: 'Engineering',
        baseSalary: 85000,
        equity: '0.03%',
        startDate: '2026-11-09',
        approvers: ['E2E Approver'],
        owner: 'E2E Owner',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validHirePayload, offerId: draftOffer.body.id })
      .expect(400);

    await prisma.offer.delete({ where: { id: draftOffer.body.id } });
  });

  it('rejects a cross-company offerId', async () => {
    await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ ...validHirePayload, offerId: acceptedOfferId })
      .expect(400);
  });

  it('starts onboarding straight from a hired candidate, once', async () => {
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Direct Hire',
        email: 'e2e.direct.hire@example.com',
        role: 'E2E Hire Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const payload = {
      name: 'E2E Direct Hire',
      role: 'E2E Hire Engineer',
      department: 'Engineering',
      startDate: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      owner: 'E2E Owner',
      tasksTotal: 5,
      documentsRequired: 3,
      candidateId: candidate.body.id,
    };

    // Not yet hired — onboarding someone the pipeline does not consider
    // hired would make the two screens disagree about the same person.
    await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(payload)
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/candidates/${candidate.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ stage: 'Hired' })
      .expect(200);

    const hire = await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(payload)
      .expect(201);
    expect(hire.body.candidateId).toBe(candidate.body.id);

    // And not twice — a second onboarding record for one person is the
    // thing a "start onboarding" button clicked twice would produce.
    await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(payload)
      .expect(400);

    // Another company's candidate is never reachable by id.
    await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenB}`)
      .send(payload)
      .expect(400);
  });

  it('rejects onboarding the same accepted offer twice', async () => {
    const first = await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validHirePayload, offerId: acceptedOfferId })
      .expect(201);

    await request(app.getHttpServer())
      .post('/hires')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validHirePayload, offerId: acceptedOfferId })
      .expect(400);

    await prisma.hire.delete({ where: { id: first.body.id } });
  });
});
