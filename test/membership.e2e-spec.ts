import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MailService } from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MembershipScheduler } from '../src/membership/membership.scheduler.js';

const TEST_DOMAIN = 'e2e-test.local';
const SLUG_PREFIX = 'e2e-membership';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
/** The seeded demo accounts predate the password rules; see `auth.e2e-spec`. */
const SEED_PASSWORD = 'Password123!';

/** One endpoint from each gated module, so the guard is checked where it is
 * actually mounted rather than only in principle. */
const GATED = [
  '/jobs',
  '/candidates',
  '/interviews',
  '/offers',
  '/hires',
  '/analytics/pipeline',
  '/pipeline-stages',
  '/users',
];

describe('Membership (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailService: MailService;
  let companyId: string;
  let token: string;
  let operatorToken: string;

  async function registerCompany() {
    const res = await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Membership Co',
        careersSlug: `${SLUG_PREFIX}-${unique('co')}`.toLowerCase(),
        website: 'https://e2e-membership.example',
        headquarters: 'Remote',
        supportEmail: `${unique('support')}@${TEST_DOMAIN}`,
        plan: 'Starter',
        adminName: 'E2E Membership Admin',
        adminEmail: `${unique('admin')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    return { token: res.body.accessToken as string, companyId: res.body.user.companyId as string };
  }

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const asOperator = () => ({ Authorization: `Bearer ${operatorToken}` });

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
    mailService = app.get(MailService);

    const registered = await registerCompany();
    token = registered.token;
    companyId = registered.companyId;

    const operator = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    operatorToken = operator.body.accessToken;
  });

  afterAll(async () => {
    await prisma.membershipRequest.deleteMany({ where: { company: { careersSlug: { startsWith: SLUG_PREFIX } } } });
    await prisma.pipelineStageConfig.deleteMany({ where: { company: { careersSlug: { startsWith: SLUG_PREFIX } } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('starts a new company as NEVER_MEMBER, never EXPIRED', async () => {
    const res = await request(app.getHttpServer())
      .get('/membership')
      .set(auth())
      .expect(200);

    expect(res.body).toMatchObject({
      status: 'NEVER_MEMBER',
      // The distinction the whole four-state model exists for: this company
      // gets a first-time pitch, not a renewal.
      hasBeenMember: false,
      activePlan: null,
      canAccessPlatform: false,
    });
  });

  it('refuses every gated module by API, not just in the sidebar', async () => {
    for (const path of GATED) {
      const res = await request(app.getHttpServer()).get(path).set(auth());
      expect(res.status, `${path} should be 403 for a never-member`).toBe(403);
      // The reason travels with the refusal so the client can send them to
      // the right screen instead of showing one generic error.
      expect(res.body.code).toBe('MEMBERSHIP_REQUIRED');
      expect(res.body.membershipStatus).toBe('NEVER_MEMBER');
    }
  });

  it('leaves the company profile and the membership flow reachable', async () => {
    // Gating these would leave a new customer with no way to become one.
    await request(app.getHttpServer()).get(`/companies/${companyId}`).set(auth()).expect(200);
    await request(app.getHttpServer()).get('/membership/plans').set(auth()).expect(200);
    await request(app.getHttpServer()).get('/membership').set(auth()).expect(200);
  });

  it('publishes exactly three configurable plans', async () => {
    const res = await request(app.getHttpServer())
      .get('/membership/plans')
      .set(auth())
      .expect(200);

    expect(res.body).toHaveLength(3);
    for (const plan of res.body) {
      expect(plan).toMatchObject({
        id: expect.any(String),
        name: expect.any(String),
        description: expect.any(String),
        features: expect.any(Array),
      });
    }
    // At most one recommended, or the ribbon means nothing.
    expect(res.body.filter((plan: { recommended?: boolean }) => plan.recommended)).toHaveLength(1);
  });

  it('records a request, mails sales, and does not activate anything', async () => {
    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    const res = await request(app.getHttpServer())
      .post('/membership/request')
      .set(auth())
      .send({ plan: 'Growth' })
      .expect(200);

    expect(res.body).toMatchObject({
      status: 'PENDING',
      requestedPlan: 'Growth',
      // The point of the whole flow: money changes hands offline, so
      // nothing may read as active yet.
      activePlan: null,
      canAccessPlatform: false,
    });
    expect(res.body.requestedAt).not.toBeNull();

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const mail = sendSpy.mock.calls[0][0];
    expect(mail.to).toBe('sales.careerhub@gmail.com');
    expect(mail.subject).toContain('New Membership Request');
    expect(mail.subject).toContain('E2E Membership Co');
    expect(mail.text).toContain(companyId);
    expect(mail.text).toContain('PENDING');
    expect(mail.text).toContain('E2E Membership Admin');

    // Still locked out — a pending request is not access.
    await request(app.getHttpServer()).get('/jobs').set(auth()).expect(403);
  });

  it('cannot be asked for twice, however the duplicate arrives', async () => {
    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    // A double-click, a replayed POST on refresh, and a second tab all look
    // like this. The compare-and-set means only one can ever win.
    const [first, second] = await Promise.all([
      request(app.getHttpServer()).post('/membership/request').set(auth()).send({ plan: 'Starter' }),
      request(app.getHttpServer()).post('/membership/request').set(auth()).send({ plan: 'Growth' }),
    ]);
    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([409, 409]);

    // And no second email to sales, which would be the visible symptom.
    expect(sendSpy).not.toHaveBeenCalled();

    // Exactly one open request on file.
    const open = await prisma.membershipRequest.count({ where: { companyId, status: 'PENDING' } });
    expect(open).toBe(1);
  });

  it('survives a new session — the pending state is on the server, not the tab', async () => {
    const relogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email: (
          await prisma.user.findFirstOrThrow({ where: { companyId }, select: { email: true } })
        ).email,
        password: 'E2eStrongPw9',
      })
      .expect(200);

    const res = await request(app.getHttpServer())
      .get('/membership')
      .set({ Authorization: `Bearer ${relogin.body.accessToken}` })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'PENDING', requestedPlan: 'Growth' });
  });

  it('only a platform operator can activate, and activation opens the product', async () => {
    // A company activating its own membership would make the gate
    // decorative.
    await request(app.getHttpServer())
      .post(`/membership/${companyId}/activate`)
      .set(auth())
      .send({})
      .expect(403);

    const activated = await request(app.getHttpServer())
      .post(`/membership/${companyId}/activate`)
      .set(asOperator())
      .send({ note: 'Paid by bank transfer' })
      .expect(200);

    expect(activated.body).toMatchObject({
      status: 'ACTIVE',
      // Defaulted to what they actually asked for.
      activePlan: 'Growth',
      hasBeenMember: true,
      canAccessPlatform: true,
    });

    for (const path of GATED) {
      await request(app.getHttpServer()).get(path).set(auth()).expect(200);
    }

    // The request is closed off rather than left dangling.
    const open = await prisma.membershipRequest.count({ where: { companyId, status: 'PENDING' } });
    expect(open).toBe(0);
    const approved = await prisma.membershipRequest.findFirstOrThrow({
      where: { companyId, status: 'APPROVED' },
    });
    expect(approved.decisionNote).toBe('Paid by bank transfer');
  });

  it('treats a lapsed expiry date as expired without anything having to run', async () => {
    // No scheduled task writes this down, so the stored status alone is not
    // trusted — the date is the fact.
    await prisma.company.update({
      where: { id: companyId },
      data: { membershipExpiresAt: new Date(Date.now() - 1000) },
    });

    const res = await request(app.getHttpServer()).get('/membership').set(auth()).expect(200);
    expect(res.body).toMatchObject({ status: 'EXPIRED', canAccessPlatform: false });
    // Crucially not NEVER_MEMBER: this company gets a renewal screen.
    expect(res.body.hasBeenMember).toBe(true);
    // And the old plan does not linger as though still in force.
    expect(res.body.activePlan).toBeNull();

    const blocked = await request(app.getHttpServer()).get('/jobs').set(auth());
    expect(blocked.status).toBe(403);
    expect(blocked.body.membershipStatus).toBe('EXPIRED');
  });

  it('lets a lapsed member renew, and keeps the earlier request as history', async () => {
    const renewed = await request(app.getHttpServer())
      .post('/membership/request')
      .set(auth())
      .send({ plan: 'Enterprise' })
      .expect(200);
    expect(renewed.body).toMatchObject({
      status: 'PENDING',
      requestedPlan: 'Enterprise',
      hasBeenMember: true,
    });

    // Nothing is overwritten: the first request is still there.
    const history = await request(app.getHttpServer())
      .get(`/membership/${companyId}/requests`)
      .set(asOperator())
      .expect(200);
    expect(history.body).toHaveLength(2);
    expect(history.body.map((row: { plan: string }) => row.plan)).toEqual(['Enterprise', 'Growth']);

    await request(app.getHttpServer())
      .post(`/membership/${companyId}/activate`)
      .set(asOperator())
      .send({})
      .expect(200);
    await request(app.getHttpServer()).get('/jobs').set(auth()).expect(200);
  });

  it('can be ended on the spot, and refuses a plan that is not on sale', async () => {
    const expired = await request(app.getHttpServer())
      .post(`/membership/${companyId}/expire`)
      .set(asOperator())
      .expect(200);
    expect(expired.body).toMatchObject({ status: 'EXPIRED', activePlan: null, hasBeenMember: true });
    await request(app.getHttpServer()).get('/jobs').set(auth()).expect(403);

    await request(app.getHttpServer())
      .post('/membership/request')
      .set(auth())
      .send({ plan: 'NotAPlan' })
      .expect(400);

    // An expiry date in the past would activate something already over.
    await request(app.getHttpServer())
      .post(`/membership/${companyId}/activate`)
      .set(asOperator())
      .send({ expiresAt: new Date(Date.now() - 86_400_000).toISOString() })
      .expect(400);
  });

  it('reports the derived status in the companies list, not the stored column', async () => {
    await request(app.getHttpServer())
      .post(`/membership/${companyId}/activate`)
      .set(asOperator())
      .send({})
      .expect(200);

    // Lapsed by date, with nothing having run to write it down. The list is
    // how an operator scans the estate, and it used to read the raw column
    // — so it said Active for a company the access guard was refusing.
    await prisma.company.update({
      where: { id: companyId },
      data: { membershipExpiresAt: new Date(Date.now() - 1000) },
    });

    const listed = await request(app.getHttpServer())
      .get(`/companies?q=E2E Membership Co`)
      .set(asOperator())
      .expect(200);

    const row = listed.body.items.find((item: { id: string }) => item.id === companyId);
    expect(row.membershipStatus).toBe('EXPIRED');
    // And the lapsed plan does not linger as though still in force.
    expect(row.activePlan).toBeNull();

    // The three readings agree, which is the whole point.
    const detail = await request(app.getHttpServer())
      .get(`/membership?companyId=${companyId}`)
      .set(asOperator())
      .expect(200);
    expect(detail.body.status).toBe('EXPIRED');
    await request(app.getHttpServer()).get('/jobs').set(auth()).expect(403);
  });

  it('paginates and searches the companies list', async () => {
    const page = await request(app.getHttpServer())
      .get('/companies?page=1&pageSize=2')
      .set(asOperator())
      .expect(200);
    expect(page.body.items.length).toBeLessThanOrEqual(2);
    expect(page.body).toMatchObject({ page: 1, pageSize: 2 });
    expect(page.body.total).toBeGreaterThanOrEqual(page.body.items.length);

    // Search narrows it, and a wildcard is literal text rather than a
    // match-everything.
    const found = await request(app.getHttpServer())
      .get('/companies?q=E2E Membership Co')
      .set(asOperator())
      .expect(200);
    expect(found.body.items.length).toBeGreaterThan(0);
    const wildcard = await request(app.getHttpServer())
      .get('/companies?q=%25')
      .set(asOperator())
      .expect(200);
    expect(wildcard.body.total).toBe(0);

    await request(app.getHttpServer()).get('/companies?pageSize=500').set(asOperator()).expect(400);
  });

  it('warns before expiry once, then expires and tells them — and never twice', async () => {
    const scheduler = app.get(MembershipScheduler);
    const sendSpy = vi.spyOn(mailService, 'send');

    // Active, ending in three days.
    await request(app.getHttpServer())
      .post(`/membership/${companyId}/activate`)
      .set(asOperator())
      .send({ expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString() })
      .expect(200);

    sendSpy.mockClear();
    expect(await scheduler.warnExpiringSoon()).toBe(1);
    const warning = sendSpy.mock.calls.find((call) => call[0].subject.includes('ends in'));
    expect(warning?.[0].subject).toContain('3 days');
    // Addressed to the company's own admin, who is the person who can act.
    expect(warning?.[0].to).toContain(`@${TEST_DOMAIN}`);

    // Running again the next morning must not warn a second time — this is
    // the whole reason the notice timestamp exists.
    sendSpy.mockClear();
    expect(await scheduler.warnExpiringSoon()).toBe(0);
    expect(sendSpy).not.toHaveBeenCalled();

    // Now past its date. Access is already gone by derivation; the job only
    // settles the stored value and sends the notice.
    await prisma.company.update({
      where: { id: companyId },
      data: { membershipExpiresAt: new Date(Date.now() - 1000) },
    });
    await request(app.getHttpServer()).get('/jobs').set(auth()).expect(403);

    sendSpy.mockClear();
    expect(await scheduler.expireLapsed()).toBe(1);
    expect(sendSpy.mock.calls[0][0].subject).toContain('has expired');

    const settled = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    expect(settled.membershipStatus).toBe('EXPIRED');
    expect(settled.activePlan).toBeNull();

    // And it does not expire the same company again on the next run.
    sendSpy.mockClear();
    expect(await scheduler.expireLapsed()).toBe(0);
    expect(sendSpy).not.toHaveBeenCalled();

    // Renewing re-arms the warning for the new term.
    await request(app.getHttpServer())
      .post(`/membership/${companyId}/activate`)
      .set(asOperator())
      .send({ expiresAt: new Date(Date.now() + 2 * 86_400_000).toISOString() })
      .expect(200);
    sendSpy.mockClear();
    expect(await scheduler.warnExpiringSoon()).toBe(1);
  });

  it('never lets a company that has not subscribed reach another company by id', async () => {
    const other = await registerCompany();
    // Scoped the same way every other company-scoped read is: a staff
    // session is forced to its own company and cannot name another.
    await request(app.getHttpServer())
      .get(`/membership?companyId=${companyId}`)
      .set({ Authorization: `Bearer ${other.token}` })
      .expect(200)
      .expect(({ body }) => {
        expect(body.status).toBe('NEVER_MEMBER');
      });
  });
});
