import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { grantMembership } from './activate-company.js';
import { MailService } from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// Every account this spec creates uses this email domain, so `afterAll` can
// clean up without touching the seeded mock data (`prisma/seed.ts`) or
// anything a real user creates locally.
const TEST_DOMAIN = 'e2e-test.local';
/** The seeded demo accounts were created by `prisma/seed.ts` with this
 * password. It predates the strength rules and would be refused if set
 * through the app today — the seed writes the hash directly, so it still
 * works, but it is not a password this app would accept from a user. */
const SEED_PASSWORD = 'Password123!';

const uniqueEmail = (label: string) => `${label}-${Date.now()}@${TEST_DOMAIN}`;

/** Same approach as `users.e2e-spec.ts`'s `extractToken` — the raw reset
 * token is never persisted, only observable via the email `MailService.send`
 * was about to send. Spied, not mocked, so the dev-console fallback still
 * runs underneath. */
function extractToken(sendCall: { text: string }): string {
  const match = /token=([a-f0-9]+)/.exec(sendCall.text);
  if (!match) throw new Error('No token found in the sent email.');
  return match[1];
}

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailService: MailService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    // Mirrors the app-level setup in `src/main.ts` — a bare `createNestApplication()`
    // doesn't pick that up automatically.
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    prisma = moduleFixture.get(PrismaService);
    mailService = moduleFixture.get(MailService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    // The companies too. Registering an employer creates one, and only the
    // users were ever deleted — so every run of this spec left another
    // orphan company behind in whatever database it ran against.
    const slugs = { careersSlug: { startsWith: 'e2e-' } };
    await prisma.pipelineStageConfig.deleteMany({ where: { company: slugs } });
    await prisma.membershipRequest.deleteMany({ where: { company: slugs } });
    await prisma.company.deleteMany({ where: slugs });
    await app.close();
  });

  it('registers a candidate, authenticates the access token, and rejects no/bad tokens', async () => {
    const email = uniqueEmail('candidate');

    const registerRes = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name: 'E2E Candidate', email, password: 'E2eStrongPw9' })
      .expect(201);

    expect(registerRes.body.user).toMatchObject({ email, type: 'CANDIDATE', companyId: null });
    expect(typeof registerRes.body.accessToken).toBe('string');
    const refreshCookie = registerRes.headers['set-cookie'];
    expect(refreshCookie).toBeDefined();

    const accessToken: string = registerRes.body.accessToken;

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200)
      .expect(({ body }) => {
        // `/auth/me` looks the row up fresh rather than echoing raw JWT claims,
        // so the FE gets enough to rehydrate a session, not just `sub`/`type`.
        expect(body).toMatchObject({ email, name: 'E2E Candidate', type: 'CANDIDATE' });
      });

    await request(app.getHttpServer()).get('/auth/me').expect(401);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${accessToken}tampered`)
      .expect(401);
  });

  it('creates a Company + STAFF admin together and rejects a duplicate careersSlug', async () => {
    const adminEmail = uniqueEmail('admin');
    const careersSlug = `e2e-employer-${Date.now()}`;

    const res = await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Co',
        careersSlug,
        website: 'https://e2e.example',
        headquarters: 'Remote',
        supportEmail: uniqueEmail('support'),
        plan: 'Starter',
        adminName: 'E2E Admin',
        adminEmail,
        password: 'E2eStrongPw9',
      })
      .expect(201);

    expect(res.body.user).toMatchObject({ type: 'STAFF', staffRole: 'ADMIN' });
    expect(res.body.user.companyId).toEqual(expect.any(String));

    await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Co 2',
        careersSlug,
        website: 'https://e2e2.example',
        headquarters: 'Remote',
        supportEmail: uniqueEmail('support2'),
        plan: 'Starter',
        adminName: 'Someone Else',
        adminEmail: uniqueEmail('admin2'),
        password: 'E2eStrongPw9',
      })
      .expect(409);

    await prisma.pipelineStageConfig.deleteMany({
      where: { company: { careersSlug } },
    });
    await prisma.company.deleteMany({ where: { careersSlug } });
  });

  it('rejects a wrong password; refresh returns a full user; logout invalidates the refresh cookie', async () => {
    const email = uniqueEmail('revoke');
    const agent = request.agent(app.getHttpServer());

    await agent.post('/auth/register').send({ name: 'E2E Revoke', email, password: 'E2eStrongPw9' });

    await agent.post('/auth/login').send({ email, password: 'wrong-password' }).expect(401);

    const loginRes = await agent.post('/auth/login').send({ email, password: 'E2eStrongPw9' }).expect(200);
    const accessToken: string = loginRes.body.accessToken;

    // Refresh rides the cookie the agent captured from `login`, and returns the
    // same `{ accessToken, user }` shape — the FE rehydrates a session from
    // this alone after a hard reload, with no second request.
    await agent
      .post('/auth/refresh')
      .expect(200)
      .expect(({ body }) => {
        expect(typeof body.accessToken).toBe('string');
        expect(body.user).toMatchObject({ email, type: 'CANDIDATE' });
      });

    await agent.post('/auth/logout').set('Authorization', `Bearer ${accessToken}`).expect(204);

    // The refresh cookie from before logout is now stale — its `tokenVersion` no
    // longer matches the row `logout` bumped, so it must be rejected.
    await agent.post('/auth/refresh').expect(401);
  });

  it('tells an invited member to use their invitation link, not that their password is wrong', async () => {
    const employer = await request(app.getHttpServer())
      .post('/auth/register/employer')
      .send({
        companyName: 'E2E Invite Co',
        careersSlug: `e2e-invite-${Date.now()}`,
        website: 'https://e2e-invite.example',
        headquarters: 'Remote',
        supportEmail: uniqueEmail('invite-support'),
        plan: 'Starter',
        adminName: 'E2E Invite Admin',
        adminEmail: uniqueEmail('invite-admin'),
        password: 'E2eStrongPw9',
      })
      .expect(201);

    // Scaffolding: inviting is behind the company-access guard, and a
    // freshly registered company has not paid yet.
    await grantMembership(app, employer.body.user.companyId);

    const inviteeEmail = uniqueEmail('invitee');
    await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${employer.body.accessToken}`)
      .send({ name: 'E2E Invitee', email: inviteeEmail, staffRole: 'RECRUITER' })
      .expect(201);

    // An invited row's hash is 32 random bytes nobody was ever told, so no
    // password reaches a valid answer. Before this, the only thing the
    // invitee could be told was that their password was wrong — which was
    // true and useless, and left them with nothing to try next.
    const refused = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: inviteeEmail, password: 'E2eStrongPw9' })
      .expect(401);
    expect(refused.body.message).toContain('invitation link');
    expect(refused.body.message).not.toContain('Incorrect email or password');

    // An address that does not exist still gets the generic answer: the
    // invited branch is reachable, account enumeration past it is not.
    const unknown = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: uniqueEmail('ghost'), password: 'E2eStrongPw9' })
      .expect(401);
    expect(unknown.body.message).toBe('Incorrect email or password.');
  });

  it('rejects an unwhitelisted extra field on the register body', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'E2E Extra Field',
        email: uniqueEmail('extra'),
        password: 'E2eStrongPw9',
        isAdmin: true,
      })
      .expect(400);
  });

  it('refuses a weak password wherever one is set, but never at sign-in', async () => {
    const register = (password: string) =>
      request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'E2E Weak', email: uniqueEmail('weak'), password });

    // The single most common password in the world used to be accepted.
    await register('password').expect(400);
    await register('Password').expect(400);
    // The seeded demo password: long enough, mixed case, has a digit — and
    // still the first thing anyone would guess.
    await register(SEED_PASSWORD).expect(400);
    await register('alllowercase1').expect(400);
    await register('ALLUPPERCASE1').expect(400);
    await register('NoDigitsHere').expect(400);
    await register('Short1').expect(400);
    await register('E2eStrongPw9').expect(201);

    // Sign-in keeps the bare length check. Applying the rules here would
    // lock out everyone who set a password before they existed, and would
    // tell an attacker which guesses were shaped like real passwords.
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'candidate@careerhub.io', password: SEED_PASSWORD })
      .expect(200);
  });

  it('emails a verification link on register, and the link confirms the address exactly once', async () => {
    const email = uniqueEmail('verify');
    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name: 'E2E Verify', email, password: 'E2eStrongPw9' })
      .expect(201);

    // Registering still signs the person in — the account just isn't
    // confirmed yet, and the session says so.
    expect(typeof registered.body.accessToken).toBe('string');
    expect(registered.body.user.emailVerified).toBe(false);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0][0].to).toBe(email);
    const token = extractToken(sendSpy.mock.calls[0][0]);

    const verified = await request(app.getHttpServer())
      .post('/auth/verify-email')
      .send({ token })
      .expect(200);
    expect(verified.body.user).toMatchObject({ email, emailVerified: true });
    // A fresh session comes back, so the FE can drop the stale one.
    expect(typeof verified.body.accessToken).toBe('string');

    // Single use: the token is cleared, so replaying the link fails.
    await request(app.getHttpServer()).post('/auth/verify-email').send({ token }).expect(401);
    await request(app.getHttpServer()).post('/auth/verify-email').send({ token: 'nonsense' }).expect(401);

    // And `/auth/me` agrees, not just the response that did the verifying.
    const me = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${verified.body.accessToken}`)
      .expect(200);
    expect(me.body.emailVerified).toBe(true);
  });

  it('rotates the token on resend, requires a session, and goes quiet once verified', async () => {
    const email = uniqueEmail('resend');
    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name: 'E2E Resend', email, password: 'E2eStrongPw9' })
      .expect(201);
    const accessToken: string = registered.body.accessToken;
    const firstToken = extractToken(sendSpy.mock.calls[0][0]);

    // Unauthenticated: this would otherwise be a mail relay pointed at any
    // address someone cared to type.
    await request(app.getHttpServer()).post('/auth/resend-verification').expect(401);

    sendSpy.mockClear();
    await request(app.getHttpServer())
      .post('/auth/resend-verification')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const secondToken = extractToken(sendSpy.mock.calls[0][0]);
    expect(secondToken).not.toBe(firstToken);

    // Only one hash is stored per user, so the superseded link is dead.
    await request(app.getHttpServer()).post('/auth/verify-email').send({ token: firstToken }).expect(401);
    await request(app.getHttpServer()).post('/auth/verify-email').send({ token: secondToken }).expect(200);

    // Already verified: still 200, but nothing is sent and no new token is
    // minted against a finished account.
    sendSpy.mockClear();
    await request(app.getHttpServer())
      .post('/auth/resend-verification')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('emails a working reset link, and the old password (and old sessions) stop working once it is used', async () => {
    const email = uniqueEmail('reset');
    const agent = request.agent(app.getHttpServer());
    const sendSpy = vi.spyOn(mailService, 'send');

    // `agent` keeps the refresh cookie from registering, a live "other
    // session" this reset should invalidate below, same as `logout`'s test
    // above checks for the logout path.
    await agent.post('/auth/register').send({ name: 'E2E Reset', email, password: 'E2eStrongPw9' });

    sendSpy.mockClear();
    await request(app.getHttpServer())
      .post('/auth/forgot-password')
      .send({ email })
      .expect(200);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const token = extractToken(sendSpy.mock.calls[0][0]);

    // The old password still works right up until the token is redeemed.
    await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'E2eStrongPw9' }).expect(200);

    const resetRes = await request(app.getHttpServer())
      .post('/auth/reset-password')
      .send({ token, password: 'NewStrongPw456' })
      .expect(200);
    expect(resetRes.body.user).toMatchObject({ email });
    expect(typeof resetRes.body.accessToken).toBe('string');

    // Old password now rejected, new one works.
    await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'E2eStrongPw9' }).expect(401);
    await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'NewStrongPw456' }).expect(200);

    // The refresh cookie issued at registration is from before the reset
    // bumped `tokenVersion`, so it must no longer work.
    await agent.post('/auth/refresh').expect(401);

    // A redeemed token can't be replayed.
    await request(app.getHttpServer())
      .post('/auth/reset-password')
      .send({ token, password: 'AnotherStrongPw789' })
      .expect(401);
  });

  it("forgot-password reports success for an email that doesn't exist, without sending mail", async () => {
    const sendSpy = vi.spyOn(mailService, 'send');
    sendSpy.mockClear();

    await request(app.getHttpServer())
      .post('/auth/forgot-password')
      .send({ email: uniqueEmail('never-registered') })
      .expect(200);

    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('rejects a garbage reset-password token', async () => {
    await request(app.getHttpServer())
      .post('/auth/reset-password')
      .send({ token: 'not-a-real-token', password: 'E2eStrongPw9' })
      .expect(401);
  });
});
