import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { confirmEmail } from './confirm-email.js';
import { grantMembership } from './activate-company.js';

const TEST_DOMAIN = 'e2e-test.local';
/** The seeded demo accounts (`@careerhub.io`) were created by
 * `prisma/seed.ts` with this password. It predates the strength rules and
 * would be refused if set through the app today — the seed writes the hash
 * directly, so it still works, but it is not a password this app would
 * accept from a user. */
const SEED_PASSWORD = 'Password123!';

const SLUG_PREFIX = 'e2e-approval';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const jobPayload = {
  title: 'E2E Approval Engineer',
  department: 'Engineering',
  location: 'Remote',
  workMode: 'REMOTE',
  employmentType: 'FULL_TIME',
  openings: 1,
  tags: ['e2e'],
  requirements: ['Experience'],
};

/**
 * Self-signup used to return a token with the company already `Active`, so
 * anyone could register a company and have jobs on the public board seconds
 * later. `CompanyStatus` existed but was never checked anywhere.
 */
describe('Company approval (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let companyId: string;
  let adminToken: string;
  let operatorToken: string;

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

    const employer = await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Approval Co',
        careersSlug: `${SLUG_PREFIX}-${unique('co')}`.toLowerCase(),
        website: 'https://e2e-approval.example',
        headquarters: 'Remote',
        supportEmail: `${unique('support')}@${TEST_DOMAIN}`,
        plan: 'Starter',
        adminName: 'E2E Approval Admin',
        adminEmail: `${unique('admin')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    adminToken = employer.body.accessToken;
    companyId = employer.body.user.companyId;
    // A membership but *not* platform approval: the two gates are
    // independent, and this spec is about the approval one. Without this
    // the membership guard would refuse first and the approval rule would
    // never be reached.
    await grantMembership(app, companyId);

    const operator = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    operatorToken = operator.body.accessToken;
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { companyId } });
    await prisma.job.deleteMany({ where: { companyId } });
    await prisma.pipelineStageConfig.deleteMany({ where: { companyId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('starts a self-registered company as Pending', async () => {
    const company = await request(app.getHttpServer())
      .get(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(company.body.status).toBe('Pending');
  });

  it('lets a pending company set itself up, but not publish', async () => {
    // Everything short of publishing works — the gate is on reaching
    // candidates, not on using the product.
    await request(app.getHttpServer())
      .patch(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ about: 'We are getting set up.' })
      .expect(200);

    const draft = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...jobPayload, status: 'Draft' })
      .expect(201);

    // But publishing is refused, on create and on the transition into Open.
    await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...jobPayload, status: 'Open' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/jobs/${draft.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'Open' })
      .expect(403);

    // Editing its own draft still works.
    await request(app.getHttpServer())
      .patch(`/jobs/${draft.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'E2E Approval Engineer II' })
      .expect(200);
  });

  it('cannot change its own status, and publishes once an operator approves', async () => {
    // A company approving itself would make the whole gate decorative.
    await request(app.getHttpServer())
      .patch(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'Active' })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ status: 'Active' })
      .expect(200);

    const job = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...jobPayload, status: 'Open', title: 'E2E Approved Role' })
      .expect(201);

    const listed = await request(app.getHttpServer())
      .get('/public/jobs?q=E2E Approved Role')
      .expect(200);
    expect(listed.body.items.some((item: { id: string }) => item.id === job.body.id)).toBe(true);
    await request(app.getHttpServer()).get(`/public/jobs/${job.body.id}`).expect(200);
  });

  it('takes a suspended company off the public board and closes applications', async () => {
    const job = await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...jobPayload, status: 'Open', title: 'E2E Suspended Role' })
      .expect(201);
    await request(app.getHttpServer()).get(`/public/jobs/${job.body.id}`).expect(200);

    const seeker = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'E2E Approval Seeker',
        email: `${unique('seeker')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    await confirmEmail(app, seeker.body.user.id);

    await request(app.getHttpServer())
      .patch(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ status: 'Suspended' })
      .expect(200);

    // Gone from the detail page, the listing, and the facet counts alike —
    // they all read the same rule, so they cannot disagree.
    await request(app.getHttpServer()).get(`/public/jobs/${job.body.id}`).expect(404);
    const listed = await request(app.getHttpServer())
      .get('/public/jobs?q=E2E Suspended Role')
      .expect(200);
    expect(listed.body.items).toHaveLength(0);

    // And not applicable by direct id either. An application nobody will
    // ever read is worse for the candidate than a 404.
    await request(app.getHttpServer())
      .post(`/portal/jobs/${job.body.id}/apply`)
      .set('Authorization', `Bearer ${seeker.body.accessToken}`)
      .expect(404);

    // And the company's own team is out, on the session they already hold.
    // Suspending used to hide the jobs from the public and leave the
    // employer the entire workspace — every module, every candidate, every
    // CV — while the platform screen claimed they were locked out.
    for (const path of ['/jobs', '/candidates', '/interviews', '/offers', '/hires', '/users']) {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403)
        .expect(({ body }) => {
          expect(body.code).toBe('COMPANY_SUSPENDED');
        });
    }

    // But their own company record stays readable, and must: it is what
    // the "suspended" screen names and what the banner reads to know to
    // render at all. Locking this one too would leave the team with six
    // failed requests and no explanation anywhere.
    await request(app.getHttpServer())
      .get(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.status).toBe('Suspended');
      });

    // Writes too, not only reads.
    await request(app.getHttpServer())
      .post('/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...jobPayload, title: 'E2E Should Not Exist' })
      .expect(403);

    // The operator is not a tenant and keeps their view — a suspended
    // company is the one they most need to look at.
    await request(app.getHttpServer())
      .get(`/jobs?companyId=${companyId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/companies/${companyId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ status: 'Active' })
      .expect(200);

    // Reinstating gives it straight back, on the same session.
    await request(app.getHttpServer())
      .get('/jobs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
