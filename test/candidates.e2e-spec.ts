import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';
import { confirmEmail } from './confirm-email.js';

const TEST_DOMAIN = 'e2e-test.local';
/** The seeded demo accounts (`@careerhub.io`) were created by
 * `prisma/seed.ts` with this password. It predates the strength rules and
 * would be refused if set through the app today — the seed writes the hash
 * directly, so it still works, but it is not a password this app would
 * accept from a user. */
const SEED_PASSWORD = 'Password123!';

const SLUG_PREFIX = 'e2e-candidates';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Candidates ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-candidates.example',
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

const validCandidatePayload = {
  name: 'E2E Test Candidate',
  email: 'e2e.candidate@example.com',
  role: 'E2E Test Engineer',
  department: 'Engineering',
  source: 'REFERRAL',
  owner: 'E2E Owner',
};

describe('Candidates (e2e)', () => {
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
    await prisma.candidate.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/candidates').expect(401);
  });

  it('creates a candidate for the caller\'s own company, always starting at Applied with no rating', async () => {
    const res = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validCandidatePayload)
      .expect(201);

    expect(res.body).toMatchObject({
      companyId: companyAId,
      name: 'E2E Test Candidate',
      source: 'REFERRAL',
      stage: 'Applied',
      rating: 0,
    });
  });

  it('scopes the list to the caller\'s own company — company B never sees company A\'s candidate', async () => {
    const [listA, listB] = await Promise.all([
      request(app.getHttpServer())
        .get('/candidates')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200),
      request(app.getHttpServer())
        .get('/candidates')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200),
    ]);

    expect(
      listA.body.some((c: { name: string }) => c.name === 'E2E Test Candidate'),
    ).toBe(true);
    expect(
      listB.body.some((c: { name: string }) => c.name === 'E2E Test Candidate'),
    ).toBe(false);
    expect(
      listA.body.every((c: { companyId: string }) => c.companyId === companyAId),
    ).toBe(true);
  });

  it('advances stage via PATCH, bumps lastActivity, and rejects cross-company access to it', async () => {
    const created = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validCandidatePayload)
      .expect(201);
    const candidateId: string = created.body.id;
    const createdActivity: string = created.body.lastActivity;

    const updated = await request(app.getHttpServer())
      .patch(`/candidates/${candidateId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ stage: 'Screening' })
      .expect(200);
    expect(updated.body.stage).toBe('Screening');
    expect(new Date(updated.body.lastActivity).getTime()).toBeGreaterThanOrEqual(
      new Date(createdActivity).getTime(),
    );

    // Company B's session can't read or write company A's candidate by id,
    // even knowing its real id — enforced server-side, not client-trusted.
    await request(app.getHttpServer())
      .get(`/candidates/${candidateId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/candidates/${candidateId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ stage: 'Rejected' })
      .expect(404);
  });

  it('records every stage move as history, with reason, author, and time in stage', async () => {
    const created = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validCandidatePayload)
      .expect(201);
    const candidateId: string = created.body.id;

    // An opening event exists from creation alone, so "time in Applied" is
    // measurable before anyone touches the candidate.
    const atCreate = await request(app.getHttpServer())
      .get(`/candidates/${candidateId}/stage-history`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(atCreate.body).toHaveLength(1);
    expect(atCreate.body[0]).toMatchObject({ fromStage: null, toStage: 'Applied', current: true });

    await request(app.getHttpServer())
      .patch(`/candidates/${candidateId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ stage: 'Screening' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/candidates/${candidateId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ stage: 'Rejected', reason: 'SkillsMismatch', reasonNote: 'No backend depth.' })
      .expect(200);

    const history = await request(app.getHttpServer())
      .get(`/candidates/${candidateId}/stage-history`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(history.body).toHaveLength(3);
    // Oldest first, and each move knows where it came from.
    expect(history.body.map((entry: { toStage: string }) => entry.toStage)).toEqual([
      'Applied',
      'Screening',
      'Rejected',
    ]);
    expect(history.body[1]).toMatchObject({ fromStage: 'Applied', toStage: 'Screening' });
    expect(history.body[2]).toMatchObject({
      fromStage: 'Screening',
      toStage: 'Rejected',
      reason: 'SkillsMismatch',
      note: 'No backend depth.',
      current: true,
    });
    // Attributed to the staff member who moved them, not to nobody.
    expect(typeof history.body[2].authorName).toBe('string');
    expect(history.body[2].authorName.length).toBeGreaterThan(0);
    // Every entry carries a duration; only the last one is still running.
    for (const entry of history.body) {
      expect(entry.durationMs).toBeGreaterThanOrEqual(0);
    }
    expect(history.body.filter((entry: { current: boolean }) => entry.current)).toHaveLength(1);

    // And the list carries when the current stage started, so the board can
    // age every card without a request per candidate.
    const list = await request(app.getHttpServer())
      .get('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const listed = list.body.find((row: { id: string }) => row.id === candidateId);
    expect(listed.stageSince).toEqual(history.body[2].createdAt);

    // History is company-scoped like everything else here.
    await request(app.getHttpServer())
      .get(`/candidates/${candidateId}/stage-history`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
  });

  it('refuses a reason without a stage change, rather than silently dropping it', async () => {
    const created = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validCandidatePayload)
      .expect(201);

    // A recruiter who typed a reason and got a 200 would reasonably believe
    // it was filed somewhere.
    await request(app.getHttpServer())
      .patch(`/candidates/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ rating: 4, reason: 'SkillsMismatch' })
      .expect(400);

    // Re-sending the stage they are already in is not a move either.
    await request(app.getHttpServer())
      .patch(`/candidates/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ stage: 'Applied', reason: 'SkillsMismatch' })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/candidates/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'NotARealReason', stage: 'Screening' })
      .expect(400);
  });

  it('moves a batch in one request, reporting moved, unchanged, and out-of-scope ids', async () => {
    const make = async (stage?: string) => {
      const created = await request(app.getHttpServer())
        .post('/candidates')
        .set('Authorization', `Bearer ${tokenA}`)
        .send(validCandidatePayload)
        .expect(201);
      if (stage) {
        await request(app.getHttpServer())
          .patch(`/candidates/${created.body.id}`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ stage })
          .expect(200);
      }
      return created.body.id as string;
    };

    const first = await make();
    const second = await make();
    // Already where the batch is headed — nothing to do, but not an error.
    const alreadyThere = await make('Screening');
    // Company B's candidate, and a plain nonsense id.
    const other = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenB}`)
      .send(validCandidatePayload)
      .expect(201);

    const result = await request(app.getHttpServer())
      .patch('/candidates/bulk')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        // Duplicated on purpose: it must not be counted twice.
        ids: [first, second, second, alreadyThere, other.body.id, 'no-such-id'],
        stage: 'Screening',
      })
      .expect(200);

    expect(result.body.moved).toBe(2);
    expect(result.body.unchanged).toBe(1);
    // Another company's row and an unknown id are reported the same way —
    // distinguishing them would leak that the row exists.
    const byId = (a: string, b: string) => a.localeCompare(b);
    expect([...result.body.notFound].sort(byId)).toEqual(
      [other.body.id, 'no-such-id'].sort(byId),
    );

    // The moves are real, and each one wrote its own history entry.
    for (const id of [first, second]) {
      const history = await request(app.getHttpServer())
        .get(`/candidates/${id}/stage-history`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(history.body.map((entry: { toStage: string }) => entry.toStage)).toEqual([
        'Applied',
        'Screening',
      ]);
    }

    // The one already in Screening got no second event for standing still.
    const untouched = await request(app.getHttpServer())
      .get(`/candidates/${alreadyThere}/stage-history`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(untouched.body).toHaveLength(2);

    // Company B's candidate was never touched.
    const otherAfter = await request(app.getHttpServer())
      .get(`/candidates/${other.body.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(otherAfter.body.stage).toBe('Applied');
  });

  it('validates a bulk request before changing anything', async () => {
    const bulk = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch('/candidates/bulk')
        .set('Authorization', `Bearer ${tokenA}`)
        .send(body);

    await bulk({ ids: [] }).expect(400);
    // Neither a stage nor an owner: nothing to do, and silently succeeding
    // would look like it worked.
    await bulk({ ids: ['x'] }).expect(400);
    await bulk({ ids: ['x'], reason: 'SkillsMismatch' }).expect(400);
    await bulk({ ids: ['x'], stage: 'NotAStage' }).expect(400);
    await bulk({ ids: Array.from({ length: 201 }, (_, i) => `id-${i}`), stage: 'Screening' }).expect(
      400,
    );

    // An owner-only change is valid, and reports nothing moved.
    const created = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validCandidatePayload)
      .expect(201);
    const owned = await bulk({ ids: [created.body.id], owner: 'Nora Q' }).expect(200);
    expect(owned.body).toMatchObject({ moved: 0, unchanged: 1, notFound: [] });

    const after = await request(app.getHttpServer())
      .get(`/candidates/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(after.body.owner).toBe('Nora Q');
  });

  it('rejects an invalid enum value on create', async () => {
    await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validCandidatePayload, source: 'CARRIER_PIGEON' })
      .expect(400);
  });

  it('requires ?companyId for a platform operator, and can\'t write candidates at all', async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;

    // No `companyId` — an operator has none of its own, unlike a STAFF session.
    await request(app.getHttpServer())
      .get('/candidates')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get(`/candidates?companyId=${companyAId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(
          body.every((c: { companyId: string }) => c.companyId === companyAId),
        ).toBe(true);
      });

    // Read-only — creating/editing candidates is a STAFF action even for an
    // operator.
    await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send(validCandidatePayload)
      .expect(403);
  });

  it('returns null profile for an HR-added candidate — no linked portal account', async () => {
    const created = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validCandidatePayload)
      .expect(201);

    const res = await request(app.getHttpServer())
      .get(`/candidates/${created.body.id}/profile`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(res.body).toEqual({ profile: null, applicationResume: null });
  });

  it('returns the linked candidate\'s real profile, scoped to the caller\'s own company', async () => {
    const job = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'E2E Profile Engineer',
        department: 'Engineering',
        location: 'Remote',
        workMode: 'REMOTE',
        employmentType: 'FULL_TIME',
        status: 'Open',
        openings: 1,
        tags: [],
        requirements: [],
      })
      .expect(201);

    const candidateAuth = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'E2E Profile Candidate',
        email: `${unique('profile-cand')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    const candidateToken: string = candidateAuth.body.accessToken;
    await confirmEmail(app, candidateAuth.body.user.id);

    await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${candidateToken}`)
      .send({ phone: '+1 555 0100', location: 'Remote', headline: 'E2E headline', workAuthorization: 'Authorized' })
      .expect(200);

    const application = await request(app.getHttpServer())
      .post(`/portal/jobs/${job.body.id}/apply`)
      .set('Authorization', `Bearer ${candidateToken}`)
      .expect(201);

    const profile = await request(app.getHttpServer())
      .get(`/candidates/${application.body.id}/profile`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(profile.body.profile).toMatchObject({
      phone: '+1 555 0100',
      location: 'Remote',
      headline: 'E2E headline',
      workAuthorization: 'Authorized',
    });

    // Company B has no relation to this candidate.
    await request(app.getHttpServer())
      .get(`/candidates/${application.body.id}/profile`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    await prisma.candidate.delete({ where: { id: application.body.id } });
    await prisma.job.delete({ where: { id: job.body.id } });
  });
});
