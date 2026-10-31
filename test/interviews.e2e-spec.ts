import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MailService } from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { InterviewsScheduler } from '../src/interviews/interviews.scheduler.js';
import { activateCompany } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
/** The seeded demo accounts (`@careerhub.io`) were created by
 * `prisma/seed.ts` with this password. It predates the strength rules and
 * would be refused if set through the app today — the seed writes the hash
 * directly, so it still works, but it is not a password this app would
 * accept from a user. */
const SEED_PASSWORD = 'Password123!';

const SLUG_PREFIX = 'e2e-interviews';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Interviews ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-interviews.example',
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

const validInterviewPayload = {
  candidateName: 'E2E Test Candidate',
  role: 'E2E Test Engineer',
  type: 'TECHNICAL',
  mode: 'VIDEO',
  meetingLink: 'https://meet.example.com/e2e-room',
  scheduledAt: '2026-10-01T10:00:00',
  durationMins: 60,
  panel: ['E2E Interviewer'],
};

describe('Interviews (e2e)', () => {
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
    mailService = moduleFixture.get(MailService);

    const companyA = await registerEmployer(app, 'A');
    const companyB = await registerEmployer(app, 'B');
    companyAId = companyA.companyId;
    companyBId = companyB.companyId;
    tokenA = companyA.accessToken;
    tokenB = companyB.accessToken;
  });

  afterAll(async () => {
    await prisma.interview.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.candidate.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId: { in: [companyAId, companyBId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/interviews').expect(401);
  });

  it('creates an interview for the caller\'s own company, always starting Scheduled with no scorecards', async () => {
    const res = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validInterviewPayload)
      .expect(201);

    expect(res.body).toMatchObject({
      companyId: companyAId,
      candidateName: 'E2E Test Candidate',
      type: 'TECHNICAL',
      status: 'SCHEDULED',
      scorecardsSubmitted: 0,
    });
  });

  it('scopes the list to the caller\'s own company — company B never sees company A\'s interview', async () => {
    const [listA, listB] = await Promise.all([
      request(app.getHttpServer())
        .get('/interviews')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200),
      request(app.getHttpServer())
        .get('/interviews')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200),
    ]);

    expect(
      listA.body.some((i: { candidateName: string }) => i.candidateName === 'E2E Test Candidate'),
    ).toBe(true);
    expect(
      listB.body.some((i: { candidateName: string }) => i.candidateName === 'E2E Test Candidate'),
    ).toBe(false);
    expect(
      listA.body.every((i: { companyId: string }) => i.companyId === companyAId),
    ).toBe(true);
  });

  it('reschedules by PATCH (resetting status + scorecards) and rejects cross-company access to it', async () => {
    const created = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(validInterviewPayload)
      .expect(201);
    const interviewId: string = created.body.id;

    // Simulate the FE marking feedback awaited, then rescheduling — which
    // should send the interview back to a clean Scheduled state.
    await request(app.getHttpServer())
      .patch(`/interviews/${interviewId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'AWAITING_FEEDBACK', scorecardsSubmitted: 1 })
      .expect(200);

    const rescheduled = await request(app.getHttpServer())
      .patch(`/interviews/${interviewId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        scheduledAt: '2026-10-05T09:00:00',
        durationMins: 45,
        status: 'SCHEDULED',
        scorecardsSubmitted: 0,
      })
      .expect(200);
    expect(rescheduled.body).toMatchObject({ status: 'SCHEDULED', scorecardsSubmitted: 0, durationMins: 45 });

    // Company B's session can't read or write company A's interview by id,
    // even knowing its real id — enforced server-side, not client-trusted.
    await request(app.getHttpServer())
      .get(`/interviews/${interviewId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/interviews/${interviewId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ status: 'CANCELLED' })
      .expect(404);
  });

  it('rejects an invalid enum value on create', async () => {
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validInterviewPayload, mode: 'CARRIER_PIGEON' })
      .expect(400);
  });

  it('stores an optional candidateId link, rejecting one from another company, and emails the candidate', async () => {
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

    const sendSpy = vi.spyOn(mailService, 'send');
    const linked = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validInterviewPayload, candidateId: candidate.body.id })
      .expect(201);
    expect(linked.body.candidateId).toBe(candidate.body.id);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'e2e.linked@example.com', subject: expect.stringContaining('scheduled') }),
    );

    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ ...validInterviewPayload, candidateId: candidate.body.id })
      .expect(400);

    // A reschedule (a `scheduledAt` in the PATCH) emails again, "rescheduled"
    // in the subject this time; an unrelated field edit (just the panel)
    // stays silent — not every generic PATCH is candidate-facing.
    sendSpy.mockClear();
    await request(app.getHttpServer())
      .patch(`/interviews/${linked.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ panel: ['Someone Else'] })
      .expect(200);
    expect(sendSpy).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .patch(`/interviews/${linked.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ scheduledAt: '2026-10-06T09:00:00' })
      .expect(200);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'e2e.linked@example.com', subject: expect.stringContaining('rescheduled') }),
    );

    // Cancelling emails once, "cancelled" in the subject; cancelling an
    // already-cancelled interview again stays silent (no status change).
    sendSpy.mockClear();
    await request(app.getHttpServer())
      .patch(`/interviews/${linked.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'e2e.linked@example.com', subject: expect.stringContaining('cancelled') }),
    );

    sendSpy.mockClear();
    await request(app.getHttpServer())
      .patch(`/interviews/${linked.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(sendSpy).not.toHaveBeenCalled();

    sendSpy.mockRestore();
  });

  it('creates a "propose times" interview (NEEDS_SCHEDULING, no scheduledAt given), emailing a link to the portal', async () => {
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Proposed Candidate',
        email: 'e2e.proposed@example.com',
        role: 'E2E Test Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const sendSpy = vi.spyOn(mailService, 'send');
    const res = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        candidateName: candidate.body.name,
        role: candidate.body.role,
        type: 'TECHNICAL',
        mode: 'VIDEO',
        meetingLink: 'https://meet.example.com/e2e-room',
        durationMins: 45,
        panel: ['E2E Interviewer'],
        candidateId: candidate.body.id,
        proposedSlots: ['2026-11-02T09:00:00.000Z', '2026-11-01T09:00:00.000Z'],
      })
      .expect(201);

    expect(res.body).toMatchObject({ status: 'NEEDS_SCHEDULING' });
    expect(new Date(res.body.scheduledAt).toISOString()).toBe('2026-11-01T09:00:00.000Z');
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'e2e.proposed@example.com',
        text: expect.stringContaining('/portal/interviews'),
      }),
    );
    sendSpy.mockRestore();

    // proposedSlots with no candidateId is rejected — no one to notify.
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        candidateName: 'No Candidate Link',
        role: 'E2E Test Engineer',
        type: 'TECHNICAL',
        mode: 'VIDEO',
        meetingLink: 'https://meet.example.com/e2e-room',
        durationMins: 45,
        panel: ['E2E Interviewer'],
        proposedSlots: ['2026-11-02T09:00:00.000Z'],
      })
      .expect(400);
  });

  it('notifies a portal-linked candidate in-app AND by exactly one email — never a second, direct one', async () => {
    // A self-applied candidate is a `Candidate` row with a `userId`. Building
    // one directly rather than through the portal apply flow keeps this spec
    // free of a `Job` row it would otherwise have to create and clean up.
    const seeker = await prisma.user.create({
      data: {
        email: `${unique('seeker')}@${TEST_DOMAIN}`,
        passwordHash: 'unused',
        name: 'E2E Portal Seeker',
        type: 'CANDIDATE',
      },
    });
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: seeker.name,
        email: seeker.email,
        role: 'E2E Test Engineer',
        department: 'Engineering',
        source: 'CAREERS_PAGE',
        owner: 'E2E Owner',
      })
      .expect(201);
    await prisma.candidate.update({ where: { id: candidate.body.id }, data: { userId: seeker.id } });

    const sendSpy = vi.spyOn(mailService, 'send');
    const created = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validInterviewPayload, candidateId: candidate.body.id })
      .expect(201);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({ to: seeker.email, subject: expect.stringContaining('scheduled') }),
    );

    sendSpy.mockClear();
    await request(app.getHttpServer())
      .patch(`/interviews/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    sendSpy.mockRestore();

    const rows = await prisma.notification.findMany({
      where: { userId: seeker.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((row) => row.kind)).toEqual(['INTERVIEW_SCHEDULED', 'INTERVIEW_CANCELLED']);
  });

  it('attaches a calendar invite that updates the same entry on reschedule and removes it on cancel', async () => {
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Invite Candidate',
        email: 'e2e.invite@example.com',
        role: 'E2E Interview Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    const scheduled = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validInterviewPayload, candidateId: candidate.body.id })
      .expect(201);

    const firstIcs = sendSpy.mock.calls[0][0].attachments?.[0];
    expect(firstIcs?.filename).toBe('interview.ics');
    expect(firstIcs?.content).toContain('METHOD:REQUEST');
    expect(firstIcs?.content).toContain('STATUS:CONFIRMED');
    // CRLF line endings — a calendar file joined with bare newlines is
    // rejected outright by some clients.
    expect(firstIcs?.content).toContain('\r\n');
    const uidLine = firstIcs!.content
      .split('\r\n')
      .find((line: string) => line.startsWith('UID:'))!;
    expect(uidLine).toContain(scheduled.body.id);

    // A reschedule must update the entry the candidate already has, not add
    // a second one — so the UID is the same and the SEQUENCE has advanced.
    sendSpy.mockClear();
    await request(app.getHttpServer())
      .patch(`/interviews/${scheduled.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ scheduledAt: new Date(Date.now() + 14 * 86_400_000).toISOString() })
      .expect(200);

    const secondIcs = sendSpy.mock.calls[0][0].attachments?.[0];
    const seq = (ics: string) =>
      Number(ics.split('\r\n').find((line: string) => line.startsWith('SEQUENCE:'))!.slice(9));
    expect(
      secondIcs!.content.split('\r\n').find((line: string) => line.startsWith('UID:')),
    ).toBe(uidLine);
    expect(seq(secondIcs!.content)).toBeGreaterThan(seq(firstIcs!.content));

    // Cancelling has to remove the entry, which a plain update would not.
    sendSpy.mockClear();
    await request(app.getHttpServer())
      .patch(`/interviews/${scheduled.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'CANCELLED' })
      .expect(200);

    const cancelIcs = sendSpy.mock.calls[0][0].attachments?.[0];
    expect(cancelIcs?.content).toContain('METHOD:CANCEL');
    expect(cancelIcs?.content).toContain('STATUS:CANCELLED');
  });

  it('requires a way to join, and puts it in the email and the calendar entry', async () => {
    const base = { ...validInterviewPayload };
    delete (base as Record<string, unknown>).meetingLink;

    // A video round without a link, and an on-site round without an
    // address, both tell the candidate when to show up and not where.
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...base, mode: 'VIDEO' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...base, mode: 'ON_SITE' })
      .expect(400);

    // A phone round is fine without one: the default arrangement is that
    // the company calls the number already on file.
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...base, mode: 'PHONE' })
      .expect(201);

    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Join Candidate',
        email: 'e2e.join@example.com',
        role: 'E2E Interview Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    const link = 'https://meet.example.com/e2e-join-room';
    const scheduled = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...base, mode: 'VIDEO', meetingLink: link, candidateId: candidate.body.id })
      .expect(201);
    expect(scheduled.body.meetingLink).toBe(link);

    // In the email body...
    const sent = sendSpy.mock.calls[0][0];
    expect(sent.text).toContain(link);
    // ...and in the calendar entry, where the client turns it into a join
    // button. Without these the entry looks complete and is useless.
    const ics = sent.attachments![0].content;
    expect(ics).toContain(`LOCATION:${link}`);
    expect(ics).toContain(`URL:${link}`);

    // Switching an existing round to a mode that needs an address must be
    // checked against the mode that will be in force, not the one stored.
    await request(app.getHttpServer())
      .patch(`/interviews/${scheduled.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ mode: 'ON_SITE', meetingLink: null })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/interviews/${scheduled.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ mode: 'ON_SITE', meetingLink: null, location: 'Level 5, Sule Square, Yangon' })
      .expect(200);
  });

  it("writes the interview time in the company's zone, not UTC", async () => {
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Zone Candidate',
        email: 'e2e.zone@example.com',
        role: 'E2E Interview Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    // 03:30 UTC is 10:00 in Yangon. The email used to say "3:30 AM UTC",
    // which the candidate had to convert by hand — and misreading it means
    // missing the interview.
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        ...validInterviewPayload,
        candidateId: candidate.body.id,
        scheduledAt: '2026-11-02T03:30:00.000Z',
      })
      .expect(201);

    const body = sendSpy.mock.calls[0][0].text;
    expect(body).toContain('10:00');
    expect(body).not.toContain('3:30 AM UTC');
  });

  it('reminds the candidate the day before, once, and re-arms when the slot moves', async () => {
    const scheduler = app.get(InterviewsScheduler);
    const candidate = await request(app.getHttpServer())
      .post('/candidates')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'E2E Reminder Candidate',
        email: 'e2e.reminder@example.com',
        role: 'E2E Interview Engineer',
        department: 'Engineering',
        source: 'REFERRAL',
        owner: 'E2E Owner',
      })
      .expect(201);

    const soon = new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString();
    const created = await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ...validInterviewPayload, candidateId: candidate.body.id, scheduledAt: soon })
      .expect(201);

    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();
    expect(await scheduler.remindTomorrow()).toBeGreaterThanOrEqual(1);

    const reminder = sendSpy.mock.calls.find((call) => call[0].subject.startsWith('Reminder:'));
    expect(reminder).toBeDefined();
    // Carries the joining details and the calendar file, not just "you have
    // an interview" — otherwise it sends them hunting for the first email,
    // which is the thing it exists to prevent.
    expect(reminder![0].text).toContain('meet.example.com');
    expect(reminder![0].attachments?.[0].filename).toBe('interview.ics');

    // Not again the next morning.
    sendSpy.mockClear();
    await scheduler.remindTomorrow();
    expect(
      sendSpy.mock.calls.filter((call) => call[0].subject.startsWith('Reminder:')),
    ).toHaveLength(0);

    // Moving the slot re-arms it — a rescheduled interview needs its own
    // reminder.
    await request(app.getHttpServer())
      .patch(`/interviews/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ scheduledAt: new Date(Date.now() + 22 * 60 * 60 * 1000).toISOString() })
      .expect(200);
    sendSpy.mockClear();
    expect(await scheduler.remindTomorrow()).toBeGreaterThanOrEqual(1);

    // An interview further out is left alone.
    await prisma.interview.update({
      where: { id: created.body.id },
      data: { scheduledAt: new Date(Date.now() + 10 * 86_400_000), reminderSentAt: null },
    });
    sendSpy.mockClear();
    await scheduler.remindTomorrow();
    expect(
      sendSpy.mock.calls.filter((call) => call[0].subject.startsWith('Reminder:')),
    ).toHaveLength(0);
  });

  it('requires ?companyId for a platform operator, and can\'t write interviews at all', async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;

    // No `companyId` — an operator has none of its own, unlike a STAFF session.
    await request(app.getHttpServer())
      .get('/interviews')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get(`/interviews?companyId=${companyAId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(
          body.every((i: { companyId: string }) => i.companyId === companyAId),
        ).toBe(true);
      });

    // Read-only — creating/editing interviews is a STAFF action even for an
    // operator.
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send(validInterviewPayload)
      .expect(403);
  });
});
