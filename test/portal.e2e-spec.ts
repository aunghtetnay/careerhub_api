import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { vi } from 'vitest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailService } from '../src/mail/mail.service.js';
import { activateCompany } from './activate-company.js';
import { confirmEmail } from './confirm-email.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-portal';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const supportEmail = `${unique(label)}@${TEST_DOMAIN}`;
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Portal ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-portal.example',
      headquarters: 'Remote',
      supportEmail,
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
    supportEmail,
  };
}

async function registerCandidate(app: INestApplication<App>, label: string) {
  const email = `${unique(label)}@${TEST_DOMAIN}`;
  const res = await request(app.getHttpServer())
    .post('/auth/register')
    .send({ name: `E2E Portal ${label}`, email, password: 'E2eStrongPw9' })
    .expect(201);

  const userId = res.body.user.id as string;
  await confirmEmail(app, userId);

  return {
    accessToken: res.body.accessToken as string,
    userId,
    email,
  };
}

async function createJob(app: INestApplication<App>, staffToken: string, overrides: Record<string, unknown> = {}) {
  const res = await request(app.getHttpServer())
    .post('/jobs')
    .set('Authorization', `Bearer ${staffToken}`)
    .send({
      title: 'E2E Portal Engineer',
      department: 'Engineering',
      location: 'Remote',
      workMode: 'REMOTE',
      employmentType: 'FULL_TIME',
      status: 'Open',
      openings: 1,
      tags: ['e2e'],
      requirements: ['2+ years of experience'],
      ...overrides,
    })
    .expect(201);
  return res.body.id as string;
}

describe('Portal (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailService: MailService;
  let companyAId: string;
  let staffTokenA: string;
  let candidateAToken: string;
  let candidateAId: string;
  let candidateBToken: string;
  let candidateBId: string;
  let candidateBEmail: string;
  let companyASupportEmail: string;
  let openJobId: string;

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
    companyAId = companyA.companyId;
    staffTokenA = companyA.accessToken;
    companyASupportEmail = companyA.supportEmail;

    const candidateA = await registerCandidate(app, 'CandA');
    candidateAToken = candidateA.accessToken;
    candidateAId = candidateA.userId;

    const candidateB = await registerCandidate(app, 'CandB');
    candidateBToken = candidateB.accessToken;
    candidateBId = candidateB.userId;
    candidateBEmail = candidateB.email;

    openJobId = await createJob(app, staffTokenA);
  });

  afterAll(async () => {
    await prisma.interview.deleteMany({ where: { companyId: companyAId } });
    await prisma.offer.deleteMany({ where: { companyId: companyAId } });
    await prisma.savedJob.deleteMany({ where: { userId: { in: [candidateAId, candidateBId] } } });
    await prisma.candidate.deleteMany({ where: { companyId: companyAId } });
    await prisma.job.deleteMany({ where: { companyId: companyAId } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: companyAId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/portal/applications').expect(401);
  });

  it('rejects a STAFF session — every /portal route is candidate-only', async () => {
    await request(app.getHttpServer())
      .get('/portal/applications')
      .set('Authorization', `Bearer ${staffTokenA}`)
      .expect(403);
  });

  it('404s applying to a job that does not exist', async () => {
    await request(app.getHttpServer())
      .post('/portal/jobs/does-not-exist/apply')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(404);
  });

  it('404s applying to a job that is not Open', async () => {
    const draftJobId = await createJob(app, staffTokenA, { status: 'Draft' });
    await request(app.getHttpServer())
      .post(`/portal/jobs/${draftJobId}/apply`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(404);
  });

  let applicationId: string;

  it('refuses to apply until the email address is confirmed, but still allows browsing and saving', async () => {
    // Registered through the raw endpoint, not `registerCandidate`, so this
    // one stays unverified.
    const unverified = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'E2E Portal Unverified',
        email: `${unique('unverified')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    const token: string = unverified.body.accessToken;
    const userId: string = unverified.body.user.id;

    await request(app.getHttpServer())
      .post(`/portal/jobs/${openJobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    // Everything short of applying stays open — the gate is on the one
    // action a recruiter acts on, not on the product.
    await request(app.getHttpServer())
      .get('/portal/jobs/recommended')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/portal/jobs/${openJobId}/save`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ headline: 'Still editable' })
      .expect(200);

    // And it lifts the moment the address is confirmed.
    await confirmEmail(app, userId);
    await request(app.getHttpServer())
      .post(`/portal/jobs/${openJobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    // Cleaned up here rather than in `afterAll`, which only knows about
    // candidates A and B. Rows left behind by this user would survive the
    // blanket `user.deleteMany` that every suite runs against the shared
    // test domain, and the foreign key would then fail that cleanup — in
    // this suite and, because they run in parallel, in the others too.
    await prisma.savedJob.deleteMany({ where: { userId } });
    await prisma.candidate.deleteMany({ where: { userId } });
  });

  it('applies to an open job, creating a real, company-scoped Candidate row', async () => {
    const res = await request(app.getHttpServer())
      .post(`/portal/jobs/${openJobId}/apply`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(201);

    expect(res.body).toMatchObject({
      companyId: companyAId,
      jobId: openJobId,
      userId: candidateAId,
      source: 'CAREERS_PAGE',
      stage: 'Applied',
    });
    applicationId = res.body.id;
  });

  it('is idempotent — applying again returns the same Candidate row, not a duplicate', async () => {
    const res = await request(app.getHttpServer())
      .post(`/portal/jobs/${openJobId}/apply`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(201);
    expect(res.body.id).toBe(applicationId);

    const list = await request(app.getHttpServer())
      .get('/portal/applications')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(200);
    expect(list.body.filter((a: { id: string }) => a.id === applicationId)).toHaveLength(1);
  });

  it('returns application detail with the job joined, scoped to the caller', async () => {
    const res = await request(app.getHttpServer())
      .get(`/portal/applications/${applicationId}`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(200);
    expect(res.body.job).toMatchObject({ id: openJobId });

    // Candidate B never applied — can't read A's application by id.
    await request(app.getHttpServer())
      .get(`/portal/applications/${applicationId}`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(404);
  });

  it('saves and unsaves a job, both idempotently', async () => {
    await request(app.getHttpServer())
      .post(`/portal/jobs/${openJobId}/save`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(204);
    // Saving twice is a no-op, not a conflict.
    await request(app.getHttpServer())
      .post(`/portal/jobs/${openJobId}/save`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(204);

    const saved = await request(app.getHttpServer())
      .get('/portal/saved-jobs')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(200);
    expect(saved.body.map((job: { id: string }) => job.id)).toContain(openJobId);

    await request(app.getHttpServer())
      .delete(`/portal/jobs/${openJobId}/save`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(204);
    // Unsaving something already unsaved is also a no-op.
    await request(app.getHttpServer())
      .delete(`/portal/jobs/${openJobId}/save`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(204);

    const savedAfter = await request(app.getHttpServer())
      .get('/portal/saved-jobs')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(200);
    expect(savedAfter.body.map((job: { id: string }) => job.id)).not.toContain(openJobId);
  });

  let interviewId: string;
  const slotA = '2026-11-10T10:00:00.000Z';
  const slotB = '2026-11-11T14:00:00.000Z';

  it('an interview created with proposedSlots lands NEEDS_SCHEDULING, earliest slot provisional', async () => {
    const res = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({
        candidateName: 'E2E Portal CandA',
        role: 'E2E Portal Engineer',
        type: 'TECHNICAL',
        mode: 'VIDEO',
        meetingLink: 'https://meet.example.com/e2e-room',
        durationMins: 45,
        panel: ['E2E Interviewer'],
        candidateId: applicationId,
        proposedSlots: [slotB, slotA],
      })
      .expect(201);

    expect(res.body).toMatchObject({ status: 'NEEDS_SCHEDULING', candidateId: applicationId });
    expect(new Date(res.body.scheduledAt).toISOString()).toBe(slotA);
    interviewId = res.body.id;
  });

  it('rejects a candidate confirming a time that was never proposed', async () => {
    await request(app.getHttpServer())
      .patch(`/portal/interviews/${interviewId}/schedule`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ scheduledAt: '2026-12-25T09:00:00.000Z' })
      .expect(400);
  });

  it('rejects a different candidate confirming a slot that is not theirs', async () => {
    await request(app.getHttpServer())
      .patch(`/portal/interviews/${interviewId}/schedule`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .send({ scheduledAt: slotB })
      .expect(404);
  });

  it('lets the owning candidate confirm one of the proposed slots', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/portal/interviews/${interviewId}/schedule`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ scheduledAt: slotB })
      .expect(200);

    expect(res.body).toMatchObject({ status: 'SCHEDULED' });
    expect(new Date(res.body.scheduledAt).toISOString()).toBe(slotB);
    expect(res.body.proposedSlots).toEqual([]);

    const list = await request(app.getHttpServer())
      .get('/portal/interviews')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(200);
    expect(list.body.map((i: { id: string }) => i.id)).toContain(interviewId);
  });

  it('rejects re-scheduling an interview that is no longer NEEDS_SCHEDULING', async () => {
    await request(app.getHttpServer())
      .patch(`/portal/interviews/${interviewId}/schedule`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ scheduledAt: slotA })
      .expect(400);
  });

  let offerId: string;

  it('only lets the owning candidate accept an offer, and only while Sent', async () => {
    const created = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({
        candidateName: 'E2E Portal CandA',
        role: 'E2E Portal Engineer',
        department: 'Engineering',
        baseSalary: 95000,
        equity: '0.02%',
        startDate: '2026-12-01',
        approvers: ['E2E Approver'],
        owner: 'E2E Owner',
        candidateId: applicationId,
      })
      .expect(201);
    offerId = created.body.id;

    // Still DRAFT — not actionable yet.
    await request(app.getHttpServer())
      .patch(`/portal/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ status: 'ACCEPTED' })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/offers/${offerId}`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({ status: 'SENT' })
      .expect(200);

    // Candidate B has no relation to this offer.
    await request(app.getHttpServer())
      .patch(`/portal/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .send({ status: 'ACCEPTED' })
      .expect(404);

    const accepted = await request(app.getHttpServer())
      .patch(`/portal/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ status: 'ACCEPTED' })
      .expect(200);
    expect(accepted.body.status).toBe('ACCEPTED');
    // The candidate answering is when the offer was decided, and the
    // instant a time-to-respond figure is measured to. `updatedAt` cannot
    // stand in for it: any later edit would move it.
    expect(accepted.body.decidedAt).not.toBeNull();

    const list = await request(app.getHttpServer())
      .get('/portal/offers')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(200);
    expect(list.body.map((o: { id: string }) => o.id)).toContain(offerId);

    // Already answered — can't respond again.
    await request(app.getHttpServer())
      .patch(`/portal/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ status: 'DECLINED' })
      .expect(400);
  });

  it('returns an empty profile for a candidate who has not filled anything in yet', async () => {
    const res = await request(app.getHttpServer())
      .get('/portal/profile')
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(200);

    expect(res.body).toMatchObject({
      phone: null,
      location: null,
      headline: null,
      workAuthorization: null,
      position: null,
      expectedSalary: null,
      expectedSalaryCurrency: 'MMK',
      links: [],
      resumeFileName: null,
      resumeUrl: null,
      avatarUrl: null,
    });
  });

  it('updates and round-trips profile fields, scoped to the caller only', async () => {
    const updated = await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({
        phone: '+95 9 123 456 789',
        location: 'Yangon, Myanmar',
        headline: 'Product designer with 5 years across fintech and marketplaces.',
        workAuthorization: 'Authorized to work in Myanmar',
        position: 'Product Designer',
        expectedSalary: 2_500_000,
        expectedSalaryCurrency: 'MMK',
        links: [{ label: 'Portfolio', url: 'https://example.com/portfolio' }],
      })
      .expect(200);

    expect(updated.body).toMatchObject({
      phone: '+95 9 123 456 789',
      location: 'Yangon, Myanmar',
      position: 'Product Designer',
      expectedSalary: 2_500_000,
      expectedSalaryCurrency: 'MMK',
      links: [{ label: 'Portfolio', url: 'https://example.com/portfolio' }],
    });

    const fetched = await request(app.getHttpServer())
      .get('/portal/profile')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(200);
    expect(fetched.body).toMatchObject(updated.body);

    // Candidate B's own profile is untouched by A's update.
    const other = await request(app.getHttpServer())
      .get('/portal/profile')
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(200);
    expect(other.body.phone).toBeNull();
  });

  it('clears position and expected salary with null, and rejects a bad salary', async () => {
    await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ expectedSalary: -5 })
      .expect(400);
    await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ expectedSalaryCurrency: 'EUR' })
      .expect(400);

    const cleared = await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ position: null, expectedSalary: null })
      .expect(200);
    expect(cleared.body).toMatchObject({ position: null, expectedSalary: null });
    // Untouched fields survive a partial patch.
    expect(cleared.body.phone).toBe('+95 9 123 456 789');
  });

  it('rejects a malformed link URL', async () => {
    await request(app.getHttpServer())
      .patch('/portal/profile')
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ links: [{ label: 'Bad', url: 'not-a-url' }] })
      .expect(400);
  });

  it('validates a resume-upload request before ever reaching R2', async () => {
    const ask = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/portal/profile/resume-upload-url')
        .set('Authorization', `Bearer ${candidateAToken}`)
        .send(body);

    // The whole point: the file goes straight to R2, so this request is the
    // only place an executable can be turned away.
    await ask({
      fileName: 'cv.exe',
      contentType: 'application/x-msdownload',
      contentLength: 1000,
    }).expect(400);
    // A disallowed extension is refused even when the declared type is fine —
    // the name is what a recruiter's browser sees on download.
    await ask({ fileName: 'cv.exe', contentType: 'application/pdf', contentLength: 1000 }).expect(400);
    await ask({
      fileName: 'cv.pdf',
      contentType: 'application/pdf',
      contentLength: 6 * 1024 * 1024,
    }).expect(400);
    await ask({ fileName: 'cv.pdf', contentType: 'application/pdf' }).expect(400);
    // Valid requests get as far as storage, which is unconfigured here.
    await ask({ fileName: 'cv.pdf', contentType: 'application/pdf', contentLength: 150_000 }).expect(503);
    await ask({
      fileName: 'cv.docx',
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      contentLength: 150_000,
    }).expect(503);
  });

  it('validates a profile-photo upload request before ever reaching R2', async () => {
    const ask = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/portal/profile/avatar-upload-url')
        .set('Authorization', `Bearer ${candidateAToken}`)
        .send(body);

    // SVG can carry script; only raster types are allowed.
    await ask({ fileName: 'me.svg', contentType: 'image/svg+xml', contentLength: 1000 }).expect(400);
    await ask({ fileName: 'me.png', contentType: 'image/png', contentLength: 3 * 1024 * 1024 }).expect(400);
    await ask({ fileName: 'me.png', contentType: 'image/png' }).expect(400);
    // A valid request gets as far as storage, which is unconfigured here.
    await ask({ fileName: 'me.png', contentType: 'image/png', contentLength: 150_000 }).expect(503);
  });

  it('lets a candidate withdraw, recording it as their decision and not a rejection', async () => {
    const jobId = await createJob(app, staffTokenA, { title: 'E2E Withdraw Role' });
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(201);

    const withdrawn = await request(app.getHttpServer())
      .post(`/portal/applications/${applied.body.id}/withdraw`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(200);

    // Out of the funnel on the recruiter's board...
    expect(withdrawn.body.stage).toBe('Rejected');
    // ...but recorded as the candidate's own decision, which is a different
    // fact and the one the portal shows them.
    expect(withdrawn.body.withdrawnAt).not.toBeNull();

    // Counted honestly in the rejection breakdown rather than attributed to
    // the team.
    const history = await request(app.getHttpServer())
      .get(`/candidates/${applied.body.id}/stage-history`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .expect(200);
    const last = history.body[history.body.length - 1];
    expect(last).toMatchObject({ toStage: 'Rejected', reason: 'WithdrewOrUnresponsive' });
    expect(last.authorName).toContain('withdrew');

    // Not twice, and never someone else's application.
    await request(app.getHttpServer())
      .post(`/portal/applications/${applied.body.id}/withdraw`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(400);
    await request(app.getHttpServer())
      .post(`/portal/applications/${applied.body.id}/withdraw`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(404);
  });

  it('gives the candidate a timeline, without the internal reasons behind it', async () => {
    const jobId = await createJob(app, staffTokenA, { title: 'E2E Timeline Role' });
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/candidates/${applied.body.id}`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({ stage: 'Screening' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/candidates/${applied.body.id}`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({ stage: 'Rejected', reason: 'SkillsMismatch', reasonNote: 'Internal only.' })
      .expect(200);

    const view = await request(app.getHttpServer())
      .get(`/portal/applications/${applied.body.id}`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(200);

    expect(view.body.timeline.map((entry: { toStage: string }) => entry.toStage)).toEqual([
      'Applied',
      'Screening',
      'Rejected',
    ]);
    // The reason, the note and the recruiter's name are internal. None of
    // them are things to hand a candidate.
    for (const entry of view.body.timeline) {
      expect(entry).not.toHaveProperty('reason');
      expect(entry).not.toHaveProperty('note');
      expect(entry).not.toHaveProperty('authorName');
    }
    expect(JSON.stringify(view.body)).not.toContain('Internal only.');
  });

  it('moves the candidate when they answer an offer, and tells the team', async () => {
    const jobId = await createJob(app, staffTokenA, { title: 'E2E Offer Response Role' });
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(201);

    const makeOffer = async () => {
      const offer = await request(app.getHttpServer())
        .post('/offers')
        .set('Authorization', `Bearer ${staffTokenA}`)
        .send({
          candidateId: applied.body.id,
          candidateName: 'E2E Portal B',
          role: 'E2E Offer Response Role',
          department: 'Engineering',
          baseSalary: 1000,
          equity: '—',
          startDate: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          approvers: ['E2E Approver'],
          owner: 'E2E Owner',
        })
        .expect(201);
      await request(app.getHttpServer())
        .patch(`/offers/${offer.body.id}`)
        .set('Authorization', `Bearer ${staffTokenA}`)
        .send({ status: 'SENT' })
        .expect(200);
      return offer.body.id as string;
    };

    const sendSpy = vi.spyOn(mailService, 'send');
    const offerId = await makeOffer();

    sendSpy.mockClear();
    await request(app.getHttpServer())
      .patch(`/portal/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .send({ status: 'ACCEPTED' })
      .expect(200);

    // The decisive event drives the board, rather than waiting for a
    // recruiter to notice and move them by hand.
    const hired = await request(app.getHttpServer())
      .get(`/candidates/${applied.body.id}`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .expect(200);
    expect(hired.body.stage).toBe('Hired');

    const history = await request(app.getHttpServer())
      .get(`/candidates/${applied.body.id}/stage-history`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .expect(200);
    const last = history.body[history.body.length - 1];
    expect(last.toStage).toBe('Hired');
    expect(last.authorName).toContain('accepted offer');

    // And the team hears about it, rather than a row quietly changing
    // colour on a screen nobody is watching.
    const told = sendSpy.mock.calls.find((call) => call[0].subject.includes('accepted your offer'));
    expect(told).toBeDefined();

    // The candidate gets a confirmation of their own — without it the only
    // acknowledgement of accepting a job was a button changing state.
    const congrats = sendSpy.mock.calls.find((call) =>
      call[0].subject.startsWith('Congratulations'),
    );
    expect(congrats).toBeDefined();

    // Both land with a reply-to the candidate and the team can actually
    // use. Before this, every email came from the Career Hub sender and
    // answering one reached nobody — including an offer nudge whose own
    // text says to reply to the team.
    // Lowercased, because registration normalises the address it stores.
    expect(told![0].replyTo).toBe(candidateBEmail.toLowerCase());
    expect(congrats![0].replyTo).toBe(companyASupportEmail.toLowerCase());
  });

  it('congratulates a candidate the recruiter marks hired, rather than announcing a stage', async () => {
    const jobId = await createJob(app, staffTokenA, { title: 'E2E Congrats Role' });
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(201);

    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    await request(app.getHttpServer())
      .patch(`/candidates/${applied.body.id}`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({ stage: 'Hired' })
      .expect(200);

    const mail = sendSpy.mock.calls.at(-1)![0];
    expect(mail.subject).toContain('Congratulations');
    // Not the flat "moved to Hired" wording every other stage gets.
    expect(mail.subject).not.toContain('moved to');
  });

  it('does not email the candidate about reaching the Offer stage, only about the offer', async () => {
    const jobId = await createJob(app, staffTokenA, { title: 'E2E Offer Stage Role' });
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(201);

    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    await request(app.getHttpServer())
      .patch(`/candidates/${applied.body.id}`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({ stage: 'Offer' })
      .expect(200);

    // Nothing in the inbox: the offer email follows seconds behind and is
    // the one that says something the candidate can act on. Both arriving
    // together was two emails in the same second, one of them pointing at
    // a portal page with nothing on it yet.
    expect(sendSpy.mock.calls).toHaveLength(0);

    // The in-app row is still written, so the move is not invisible.
    const inbox = await request(app.getHttpServer())
      .get('/portal/notifications')
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(200);
    expect(
      inbox.body.some((n: { title: string }) => n.title.includes('moved to Offer')),
    ).toBe(true);
  });

  it('gives the offer the job\'s currency, not dollars', async () => {
    // Jobs here are posted in kyat by default and `Offer.currency` defaulted
    // to USD, so an offer of 2,000,000 MMK reached the candidate rendered as
    // "$2000k" — two million dollars for a job paying two million kyat.
    const jobId = await createJob(app, staffTokenA, {
      title: 'E2E Kyat Role',
      salaryMin: 1_000_000,
      salaryMax: 2_000_000,
      salaryCurrency: 'MMK',
    });
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${candidateBToken}`)
      .expect(201);

    const offer = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({
        candidateId: applied.body.id,
        candidateName: 'E2E Portal B',
        role: 'E2E Kyat Role',
        department: 'Engineering',
        baseSalary: 2_000_000,
        equity: '—',
        startDate: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        approvers: [],
        owner: 'E2E Owner',
      })
      .expect(201);
    expect(offer.body.currency).toBe('MMK');
  });

  it('records a declined offer as its own rejection reason', async () => {
    const jobId = await createJob(app, staffTokenA, { title: 'E2E Declined Role' });
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .expect(201);

    const offer = await request(app.getHttpServer())
      .post('/offers')
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({
        candidateId: applied.body.id,
        candidateName: 'E2E Portal A',
        role: 'E2E Declined Role',
        department: 'Engineering',
        baseSalary: 1000,
        equity: '—',
        startDate: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        approvers: ['E2E Approver'],
        owner: 'E2E Owner',
      })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/offers/${offer.body.id}`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .send({ status: 'SENT' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/portal/offers/${offer.body.id}/respond`)
      .set('Authorization', `Bearer ${candidateAToken}`)
      .send({ status: 'DECLINED' })
      .expect(200);

    const history = await request(app.getHttpServer())
      .get(`/candidates/${applied.body.id}/stage-history`)
      .set('Authorization', `Bearer ${staffTokenA}`)
      .expect(200);
    const last = history.body[history.body.length - 1];
    // Its own reason, not lumped in with "withdrew" — a declined offer is
    // the most expensive outcome a hiring team has, and the one they most
    // need to be able to count.
    expect(last).toMatchObject({ toStage: 'Rejected', reason: 'DeclinedOffer' });
  });

  it("refuses to save a storage key issued to someone else, but allows clearing the photo", async () => {
    const patch = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch('/portal/profile')
        .set('Authorization', `Bearer ${candidateAToken}`)
        .send(body);

    await patch({ resumeKey: `resumes/${candidateBId}/stolen.pdf`, resumeFileName: 'x.pdf' }).expect(400);
    await patch({ avatarKey: `avatars/${candidateBId}/stolen.png` }).expect(400);
    await patch({ avatarKey: 'resumes/anything.pdf' }).expect(400);

    const cleared = await patch({ avatarKey: null }).expect(200);
    expect(cleared.body.avatarUrl).toBeNull();
  });
});
