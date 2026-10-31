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
const SLUG_PREFIX = 'e2e-screening';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const BASE_JOB = {
  title: 'E2E Screening Engineer',
  department: 'Engineering',
  location: 'Remote',
  workMode: 'REMOTE',
  employmentType: 'FULL_TIME',
  status: 'Open',
  openings: 1,
  tags: ['e2e'],
  requirements: [],
};

const QUESTIONS = [
  { prompt: 'How many years of experience do you have?', type: 'NUMBER', options: ['ignored'], required: true },
  { prompt: 'Expected monthly salary (MMK)?', type: 'NUMBER', options: [], required: false },
  { prompt: 'Can you work from Yangon?', type: 'YES_NO', options: [], required: true },
  { prompt: 'Notice period', type: 'CHOICE', options: [' Immediate ', '1 month', '1 month', ''], required: true },
  { prompt: 'Anything else we should know?', type: 'TEXT', options: [], required: false },
];

describe('Screening questions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyId: string;
  let staffToken: string;
  let candidateToken: string;
  let candidateUserId: string;
  let jobId: string;
  let questionIds: string[];

  const server = () => app.getHttpServer();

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

    const employer = await request(server())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Screening Co',
        careersSlug: `${SLUG_PREFIX}-${unique('co')}`.toLowerCase(),
        website: 'https://e2e-screening.example',
        headquarters: 'Remote',
        supportEmail: `${unique('support')}@${TEST_DOMAIN}`,
        plan: 'Starter',
        adminName: 'E2E Screening Admin',
        adminEmail: `${unique('admin')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    staffToken = employer.body.accessToken;
    companyId = employer.body.user.companyId;
    await activateCompany(app, companyId);

    const candidate = await request(server())
      .post('/auth/register')
      .send({ name: 'E2E Screening Seeker', email: `${unique('seeker')}@${TEST_DOMAIN}`, password: 'E2eStrongPw9' })
      .expect(201);
    candidateToken = candidate.body.accessToken;
    candidateUserId = candidate.body.user.id;
    await confirmEmail(app, candidateUserId);
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { companyId } });
    // `job_questions` cascade with their job.
    await prisma.job.deleteMany({ where: { companyId } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId } });
    await prisma.notification.deleteMany({ where: { userId: candidateUserId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('creates a job with its questions in order, cleaning up options', async () => {
    const res = await request(server())
      .post('/jobs')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ ...BASE_JOB, questions: QUESTIONS })
      .expect(201);

    jobId = res.body.id;
    questionIds = res.body.questions.map((question: { id: string }) => question.id);
    expect(res.body.questions.map((q: { order: number }) => q.order)).toEqual([0, 1, 2, 3, 4]);
    // Options only survive on a CHOICE question — trimmed, deduped, blanks gone.
    expect(res.body.questions[0].options).toEqual([]);
    expect(res.body.questions[3].options).toEqual(['Immediate', '1 month']);
  });

  it('rejects a multiple-choice question with fewer than two options', async () => {
    await request(server())
      .post('/jobs')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        ...BASE_JOB,
        questions: [{ prompt: 'Pick one', type: 'CHOICE', options: ['Only', ' '], required: true }],
      })
      .expect(400);
  });

  it('rejects an unknown question type', async () => {
    await request(server())
      .post('/jobs')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        ...BASE_JOB,
        questions: [{ prompt: 'Upload a file', type: 'FILE', options: [], required: true }],
      })
      .expect(400);
  });

  it('shows the questions on the public job, without internal fields', async () => {
    const res = await request(server()).get(`/public/jobs/${jobId}`).expect(200);
    expect(res.body.questions).toHaveLength(5);
    expect(res.body.questions[2]).toEqual({
      id: questionIds[2],
      prompt: 'Can you work from Yangon?',
      type: 'YES_NO',
      options: [],
      required: true,
    });
  });

  it('keeps the questions on a PATCH that does not send them, and copies them on duplicate', async () => {
    const patched = await request(server())
      .patch(`/jobs/${jobId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ openings: 2 })
      .expect(200);
    expect(patched.body.questions.map((q: { id: string }) => q.id)).toEqual(questionIds);

    const copy = await request(server())
      .post(`/jobs/${jobId}/duplicate`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);
    expect(copy.body.questions.map((q: { prompt: string }) => q.prompt)).toEqual(
      QUESTIONS.map((q) => q.prompt),
    );
  });

  describe('applying', () => {
    const apply = (body: object) =>
      request(server())
        .post(`/portal/jobs/${jobId}/apply`)
        .set('Authorization', `Bearer ${candidateToken}`)
        .send(body);

    const answers = (overrides: Record<number, string> = {}) =>
      [
        ['4'],
        [''],
        ['Yes'],
        ['1 month'],
        ['Happy to relocate.'],
      ].map(([answer], index) => ({ questionId: questionIds[index], answer: overrides[index] ?? answer }));

    it('rejects a missing answer to a required question', async () => {
      const res = await apply({ answers: answers({ 2: '' }) }).expect(400);
      expect(res.body.message).toContain('Can you work from Yangon?');
    });

    it('rejects answers of the wrong shape', async () => {
      await apply({ answers: answers({ 0: 'four' }) }).expect(400);
      await apply({ answers: answers({ 0: '-1' }) }).expect(400);
      await apply({ answers: answers({ 2: 'Maybe' }) }).expect(400);
      await apply({ answers: answers({ 3: '2 months' }) }).expect(400);
    });

    it('rejects an answer to a question the job does not ask', async () => {
      await apply({ answers: [...answers(), { questionId: 'not-a-question', answer: 'x' }] }).expect(400);
    });

    it("refuses a CV key that wasn't issued to this candidate", async () => {
      await apply({
        answers: answers(),
        resumeKey: 'resumes/someone-else/cv.pdf',
        resumeFileName: 'cv.pdf',
      }).expect(400);
      await apply({ answers: answers(), resumeKey: `resumes/${candidateUserId}/cv.pdf` }).expect(400);
    });

    it('applies with valid answers, snapshotting them and the uploaded CV', async () => {
      const res = await apply({
        answers: answers(),
        resumeKey: `resumes/${candidateUserId}/abc-cv.pdf`,
        resumeFileName: 'cv.pdf',
      }).expect(201);

      // The optional salary question was left blank, so it's left out.
      expect(res.body.screeningAnswers).toEqual([
        { questionId: questionIds[0], prompt: QUESTIONS[0].prompt, type: 'NUMBER', answer: '4' },
        { questionId: questionIds[2], prompt: QUESTIONS[2].prompt, type: 'YES_NO', answer: 'Yes' },
        { questionId: questionIds[3], prompt: QUESTIONS[3].prompt, type: 'CHOICE', answer: '1 month' },
        { questionId: questionIds[4], prompt: QUESTIONS[4].prompt, type: 'TEXT', answer: 'Happy to relocate.' },
      ]);
      expect(res.body.resumeKey).toBe(`resumes/${candidateUserId}/abc-cv.pdf`);
      expect(res.body.resumeFileName).toBe('cv.pdf');

      // The staff candidate list carries the answers too.
      const list = await request(server())
        .get('/candidates')
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      const row = list.body.find((candidate: { id: string }) => candidate.id === res.body.id);
      expect(row.screeningAnswers).toHaveLength(4);
    });

    it('keeps the snapshot when the job’s questions are later replaced', async () => {
      const patched = await request(server())
        .patch(`/jobs/${jobId}`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ questions: [] })
        .expect(200);
      expect(patched.body.questions).toEqual([]);

      const application = await prisma.candidate.findFirstOrThrow({
        where: { jobId, userId: candidateUserId },
      });
      expect(application.screeningAnswers).toHaveLength(4);
    });

    it('applies to a job with no questions with no body at all, using the profile CV (none here)', async () => {
      const plain = await request(server())
        .post('/jobs')
        .set('Authorization', `Bearer ${staffToken}`)
        .send(BASE_JOB)
        .expect(201);
      expect(plain.body.questions).toEqual([]);

      const res = await request(server())
        .post(`/portal/jobs/${plain.body.id}/apply`)
        .set('Authorization', `Bearer ${candidateToken}`)
        .expect(201);
      expect(res.body.screeningAnswers).toBeNull();
      expect(res.body.resumeKey).toBeNull();

      const profile = await request(server())
        .get(`/candidates/${res.body.id}/profile`)
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(profile.body.applicationResume).toBeNull();
    });
  });
});
