import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { StaffRole } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';
import { confirmEmail } from './confirm-email.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-staff-perms';
const PASSWORD = 'E2eStrongPw9';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const jobPayload = {
  title: 'E2E Permissions Engineer',
  department: 'Engineering',
  location: 'Remote',
  workMode: 'REMOTE',
  employmentType: 'FULL_TIME',
  status: 'Open',
  openings: 1,
  tags: [],
  requirements: [],
};

const candidatePayload = {
  name: 'E2E Permissions Candidate',
  email: 'e2e.perms@example.com',
  role: 'E2E Permissions Engineer',
  department: 'Engineering',
  source: 'REFERRAL',
  owner: 'E2E Owner',
};

describe('Staff role permissions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyId: string;
  const tokens: Partial<Record<StaffRole, string>> = {};
  const names: Partial<Record<StaffRole, string>> = {};

  const login = async (email: string) => {
    const res = await request(app.getHttpServer()).post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return res.body.accessToken as string;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = moduleFixture.get(PrismaService);

    const employer = await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Staff Perms Co',
        careersSlug: `${SLUG_PREFIX}-${unique('co')}`.toLowerCase(),
        website: 'https://e2e-staff-perms.example',
        headquarters: 'Remote',
        supportEmail: `${unique('support')}@${TEST_DOMAIN}`,
        plan: 'Starter',
        adminName: 'E2E Perms Admin',
        adminEmail: `${unique('admin')}@${TEST_DOMAIN}`,
        password: PASSWORD,
      })
      .expect(201);
    companyId = employer.body.user.companyId;
    await activateCompany(app, companyId);
    tokens.ADMIN = employer.body.accessToken;

    // Active staff of each other role, created directly — the invite/accept
    // flow is covered by `users.e2e-spec.ts` and isn't what's under test.
    const passwordHash = await argon2.hash(PASSWORD);
    for (const role of ['RECRUITER', 'HIRING_MANAGER', 'INTERVIEWER'] as const) {
      const email = `${unique(role.toLowerCase())}@${TEST_DOMAIN}`;
      names[role] = `E2E ${role}`;
      await prisma.user.create({
        data: { email, passwordHash, name: names[role]!, type: 'STAFF', companyId, staffRole: role },
      });
      tokens[role] = await login(email);
    }
  });

  afterAll(async () => {
    // The panel-scoping test schedules rounds; they hold a foreign key on
    // the company and must go before it does.
    await prisma.interview.deleteMany({ where: { companyId } });
    await prisma.candidate.deleteMany({ where: { companyId } });
    await prisma.job.deleteMany({ where: { companyId } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('gives an INTERVIEWER read access to every hiring resource', async () => {
    for (const path of ['/jobs', '/candidates', '/interviews', '/offers', '/hires']) {
      await request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${tokens.INTERVIEWER}`).expect(200);
    }
  });

  it('shows an INTERVIEWER only the candidates they are on a panel for', async () => {
    const add = async (name: string) => {
      const res = await request(app.getHttpServer())
        .post('/candidates')
        .set('Authorization', `Bearer ${tokens.ADMIN}`)
        .send({ ...candidatePayload, name, email: `${unique('cand')}@${TEST_DOMAIN}` })
        .expect(201);
      return res.body.id as string;
    };

    const mine = await add('E2E Panel Mine');
    const notMine = await add('E2E Panel Not Mine');

    // One round with this interviewer on the panel, one with somebody else.
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokens.ADMIN}`)
      .send({
        candidateId: mine,
        candidateName: 'E2E Panel Mine',
        role: 'E2E Permissions Engineer',
        type: 'TECHNICAL',
        mode: 'VIDEO',
        meetingLink: 'https://meet.example.com/e2e-room',
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
        durationMins: 45,
        panel: [names.INTERVIEWER!],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/interviews')
      .set('Authorization', `Bearer ${tokens.ADMIN}`)
      .send({
        candidateId: notMine,
        candidateName: 'E2E Panel Not Mine',
        role: 'E2E Permissions Engineer',
        type: 'TECHNICAL',
        mode: 'VIDEO',
        meetingLink: 'https://meet.example.com/e2e-room',
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
        durationMins: 45,
        panel: [names.HIRING_MANAGER!],
      })
      .expect(201);

    const auth = { Authorization: `Bearer ${tokens.INTERVIEWER}` };
    const listed = await request(app.getHttpServer()).get('/candidates').set(auth).expect(200);
    const ids = listed.body.map((row: { id: string }) => row.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(notMine);

    // 404 rather than 403 by id, so an out-of-scope id cannot be used to
    // confirm that the candidate exists at all.
    await request(app.getHttpServer()).get(`/candidates/${mine}`).set(auth).expect(200);
    await request(app.getHttpServer()).get(`/candidates/${notMine}`).set(auth).expect(404);
    // Everything that funnels through the same lookup is covered with it.
    await request(app.getHttpServer()).get(`/candidates/${notMine}/notes`).set(auth).expect(404);
    await request(app.getHttpServer()).get(`/candidates/${notMine}/stage-history`).set(auth).expect(404);

    // The same rule on the interviews themselves.
    const rounds = await request(app.getHttpServer()).get('/interviews').set(auth).expect(200);
    expect(rounds.body).toHaveLength(1);
    expect(rounds.body[0].candidateId).toBe(mine);

    // A RECRUITER still sees the whole company, which is what the role is for.
    const asRecruiter = await request(app.getHttpServer())
      .get('/candidates')
      .set('Authorization', `Bearer ${tokens.RECRUITER}`)
      .expect(200);
    const recruiterIds = asRecruiter.body.map((row: { id: string }) => row.id);
    expect(recruiterIds).toContain(mine);
    expect(recruiterIds).toContain(notMine);
  });

  it('refuses every hiring write from an INTERVIEWER, before the body is even validated', async () => {
    const auth = { Authorization: `Bearer ${tokens.INTERVIEWER}` };
    const writes: [method: 'post' | 'patch', path: string][] = [
      ['post', '/jobs'],
      ['patch', '/jobs/any-id'],
      ['post', '/jobs/any-id/duplicate'],
      ['post', '/candidates'],
      ['patch', '/candidates/any-id'],
      ['post', '/interviews'],
      ['patch', '/interviews/any-id'],
      ['post', '/offers'],
      ['patch', '/offers/any-id'],
      ['post', '/hires'],
      ['patch', '/hires/any-id'],
    ];
    for (const [method, path] of writes) {
      await request(app.getHttpServer())[method](path).set(auth).send({}).expect(403);
    }
  });

  it('lets ADMIN, RECRUITER, and HIRING_MANAGER create jobs and candidates, recording who posted each job', async () => {
    for (const role of ['ADMIN', 'RECRUITER', 'HIRING_MANAGER'] as const) {
      const job = await request(app.getHttpServer())
        .post('/jobs')
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send({ ...jobPayload, title: `E2E ${role} posting` })
        .expect(201);
      const poster = await prisma.job.findUniqueOrThrow({
        where: { id: job.body.id },
        select: { postedBy: { select: { name: true } } },
      });
      expect(poster.postedBy?.name).toBe(role === 'ADMIN' ? 'E2E Perms Admin' : names[role]);

      await request(app.getHttpServer())
        .post('/candidates')
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send(candidatePayload)
        .expect(201);
    }
  });

  it('no longer accepts a hiringManager field on a job', async () => {
    await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokens.ADMIN}`)
      .send({ ...jobPayload, hiringManager: 'Someone' })
      .expect(400);
  });

  it("assigns a self-applied candidate to the job's poster", async () => {
    const job = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${tokens.HIRING_MANAGER}`)
      .send({ ...jobPayload, title: 'E2E Owned posting' })
      .expect(201);
    const seeker = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name: 'E2E Perms Seeker', email: `${unique('seeker')}@${TEST_DOMAIN}`, password: PASSWORD })
      .expect(201);
    await confirmEmail(app, seeker.body.user.id);
    const applied = await request(app.getHttpServer())
      .post(`/portal/jobs/${job.body.id}/apply`)
      .set('Authorization', `Bearer ${seeker.body.accessToken}`)
      .expect(201);
    expect(applied.body.owner).toBe(names.HIRING_MANAGER);
  });

  it('keeps settings ADMIN-only: a HIRING_MANAGER cannot invite staff or edit the company profile', async () => {
    await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokens.HIRING_MANAGER}`)
      .send({ name: 'Nope', email: `${unique('nope')}@${TEST_DOMAIN}`, staffRole: 'RECRUITER' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${tokens.HIRING_MANAGER}`)
      .send({ companyName: 'Renamed' })
      .expect(403);
  });
});
