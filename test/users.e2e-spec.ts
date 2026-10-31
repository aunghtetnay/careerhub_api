import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MailService } from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { activateCompany } from './activate-company.js';

/** The raw invite token is never persisted (only its hash is) — the only
 * place to observe it in a test is the email `MailService.send` was about to
 * send. Spying (not mocking) lets the real dev-console-fallback path still
 * run underneath, same as it would outside tests. */
function extractToken(sendCall: { text: string }): string {
  const match = /token=([a-f0-9]+)/.exec(sendCall.text);
  if (!match) throw new Error('No accept-invite token found in the sent email.');
  return match[1];
}

const TEST_DOMAIN = 'e2e-test.local';
/** The seeded demo accounts (`@careerhub.io`) were created by
 * `prisma/seed.ts` with this password. It predates the strength rules and
 * would be refused if set through the app today — the seed writes the hash
 * directly, so it still works, but it is not a password this app would
 * accept from a user. */
const SEED_PASSWORD = 'Password123!';

const SLUG_PREFIX = 'e2e-users';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function registerEmployer(app: INestApplication<App>, label: string) {
  const res = await request(app.getHttpServer())
    .post('/auth/register/employer')
    .send({
      companyName: `E2E Users ${label}`,
      careersSlug: `${SLUG_PREFIX}-${unique(label)}`.toLowerCase(),
      website: 'https://e2e-users.example',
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
    email: res.body.user.email as string,
  };
}

describe('Users / Team (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailService: MailService;
  let companyAId: string;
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
    tokenA = companyA.accessToken;
    tokenB = companyB.accessToken;
  });

  afterAll(async () => {
    // `companyB`'s id itself was never kept (only its token, for the
    // cross-company negative test below) — filter by the same `careersSlug`
    // prefix the company cleanup itself uses, rather than an explicit id list.
    await prisma.pipelineStageConfig.deleteMany({
      where: { company: { careersSlug: { startsWith: SLUG_PREFIX } } },
    });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await prisma.company.deleteMany({ where: { careersSlug: { startsWith: SLUG_PREFIX } } });
    await app.close();
  });

  it('rejects an anonymous request', async () => {
    await request(app.getHttpServer()).get('/users').expect(401);
  });

  it("invites a team member into the caller's own company, starting Invited", async () => {
    const res = await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'E2E Invitee', email: `invitee-${unique('a')}@${TEST_DOMAIN}`, staffRole: 'RECRUITER' })
      .expect(201);

    expect(res.body).toMatchObject({
      companyId: companyAId,
      name: 'E2E Invitee',
      staffRole: 'RECRUITER',
      status: 'Invited',
    });
    // Never leaks the password hash or token version over HTTP.
    expect(res.body.passwordHash).toBeUndefined();
    expect(res.body.tokenVersion).toBeUndefined();
  });

  it("scopes the list to the caller's own company — company B never sees company A's invitee", async () => {
    const [listA, listB] = await Promise.all([
      request(app.getHttpServer()).get('/users').set('Authorization', `Bearer ${tokenA}`).expect(200),
      request(app.getHttpServer()).get('/users').set('Authorization', `Bearer ${tokenB}`).expect(200),
    ]);

    expect(listA.body.some((u: { name: string }) => u.name === 'E2E Invitee')).toBe(true);
    expect(listB.body.some((u: { name: string }) => u.name === 'E2E Invitee')).toBe(false);
    expect(listA.body.every((u: { companyId: string }) => u.companyId === companyAId)).toBe(true);
  });

  it('changes role by PATCH and rejects cross-company access to it', async () => {
    const created = await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'E2E Role Target', email: `role-${unique('a')}@${TEST_DOMAIN}`, staffRole: 'INTERVIEWER' })
      .expect(201);
    const memberId: string = created.body.id;

    const updated = await request(app.getHttpServer())
      .patch(`/users/${memberId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ staffRole: 'HIRING_MANAGER' })
      .expect(200);
    expect(updated.body).toMatchObject({ staffRole: 'HIRING_MANAGER' });

    // Company B's admin can't read or write company A's member by id, even
    // knowing its real id — enforced server-side, not client-trusted.
    await request(app.getHttpServer())
      .get(`/users/${memberId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/users/${memberId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ staffRole: 'ADMIN' })
      .expect(404);
  });

  it('rejects an invalid enum value on invite and on update', async () => {
    await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Bad Role', email: `badrole-${unique('a')}@${TEST_DOMAIN}`, staffRole: 'CEO' })
      .expect(400);

    const created = await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Bad Status Target', email: `badstatus-${unique('a')}@${TEST_DOMAIN}`, staffRole: 'RECRUITER' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/users/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'ON_VACATION' })
      .expect(400);
  });

  it('rejects invite/update from a signed-in non-admin staff member', async () => {
    // A seeded, real, log-in-capable non-admin — invited-only accounts in
    // this app have no usable password (see UsersService.invite), so there's
    // no other way to get a genuine non-admin STAFF token to test the guard.
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'moe.moe@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const recruiterToken: string = login.body.accessToken;
    expect(login.body.user.staffRole).toBe('RECRUITER');

    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${recruiterToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${recruiterToken}`)
      .send({ name: 'Should Not Exist', email: `blocked-${unique('a')}@${TEST_DOMAIN}`, staffRole: 'RECRUITER' })
      .expect(403);
  });

  it("requires ?companyId for a platform operator, and can't write team members at all", async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'operator@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
    const operatorToken: string = login.body.accessToken;

    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get(`/users?companyId=${companyAId}`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.every((u: { companyId: string }) => u.companyId === companyAId)).toBe(true);
      });

    await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ name: 'Operator Invite', email: `operator-invite-${unique('a')}@${TEST_DOMAIN}`, staffRole: 'RECRUITER' })
      .expect(403);
  });

  it('deactivating an account blocks its next login', async () => {
    const companyC = await registerEmployer(app, 'C');

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: companyC.email, password: 'E2eStrongPw9' })
      .expect(200);
    const selfId: string = login.body.user.id;

    await request(app.getHttpServer())
      .patch(`/users/${selfId}`)
      .set('Authorization', `Bearer ${companyC.accessToken}`)
      .send({ status: 'Deactivated' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: companyC.email, password: 'E2eStrongPw9' })
      .expect(401);
  });

  it('emails a working accept-invite link, and the invitee can log in once they set a password', async () => {
    const sendSpy = vi.spyOn(mailService, 'send');
    const email = `accept-${unique('a')}@${TEST_DOMAIN}`;

    const invited = await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'E2E Acceptor', email, staffRole: 'RECRUITER' })
      .expect(201);

    expect(sendSpy).toHaveBeenCalledWith(expect.objectContaining({ to: email }));
    const token = extractToken(sendSpy.mock.calls.at(-1)![0]);

    const accepted = await request(app.getHttpServer())
      .post('/auth/accept-invite')
      .send({ token, password: 'NewStrongPw123' })
      .expect(200);
    expect(accepted.body.user).toMatchObject({ id: invited.body.id, email });
    expect(accepted.body.accessToken).toBeTruthy();

    // The member is a real, active login now — no longer stuck `Invited`.
    const afterAccept = await request(app.getHttpServer())
      .get(`/users/${invited.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(afterAccept.body.status).toBe('Active');

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'NewStrongPw123' })
      .expect(200);

    // The token is single-use — cleared the moment it's accepted.
    await request(app.getHttpServer())
      .post('/auth/accept-invite')
      .send({ token, password: 'AnotherStrongPw123' })
      .expect(401);

    sendSpy.mockRestore();
  });

  it('rejects a garbage accept-invite token', async () => {
    await request(app.getHttpServer())
      .post('/auth/accept-invite')
      .send({ token: 'not-a-real-token', password: 'NewStrongPw123' })
      .expect(401);
  });

  it("resend-invite rotates the token — the old link stops working, the new one doesn't", async () => {
    const sendSpy = vi.spyOn(mailService, 'send');
    const email = `resend-${unique('a')}@${TEST_DOMAIN}`;

    const invited = await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'E2E Resend Target', email, staffRole: 'RECRUITER' })
      .expect(201);
    const originalToken = extractToken(sendSpy.mock.calls.at(-1)![0]);

    await request(app.getHttpServer())
      .post(`/users/${invited.body.id}/resend-invite`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const freshToken = extractToken(sendSpy.mock.calls.at(-1)![0]);
    expect(freshToken).not.toBe(originalToken);

    await request(app.getHttpServer())
      .post('/auth/accept-invite')
      .send({ token: originalToken, password: 'NewStrongPw123' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/accept-invite')
      .send({ token: freshToken, password: 'NewStrongPw123' })
      .expect(200);

    sendSpy.mockRestore();
  });

  it('rejects resend-invite from a non-admin, and once a member has already accepted', async () => {
    const invited = await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'E2E Guard Target', email: `guard-${unique('a')}@${TEST_DOMAIN}`, staffRole: 'RECRUITER' })
      .expect(201);

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'moe.moe@careerhub.io', password: SEED_PASSWORD })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/users/${invited.body.id}/resend-invite`)
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/users/${invited.body.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'Active' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/users/${invited.body.id}/resend-invite`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(400);
  });
});
