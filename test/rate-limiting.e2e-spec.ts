import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { afterEach, beforeEach } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const TEST_DOMAIN = 'e2e-test.local';
const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/**
 * There was no rate limiting anywhere: twelve wrong passwords in a row were
 * all answered normally.
 *
 * The rest of the suite runs with limiting off (see `vitest.config.e2e.ts`),
 * so this spec turns it on around each test. `skipIf` is evaluated per
 * request, and `fileParallelism: false` means nothing else is in flight.
 */
describe('Rate limiting (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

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
  });

  beforeEach(() => {
    process.env.RATE_LIMIT_DISABLED = 'false';
  });

  afterEach(() => {
    // Restored even if a test throws, or every later spec file would run
    // with limiting on and fail for reasons it is not about.
    process.env.RATE_LIMIT_DISABLED = 'true';
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } } });
    await app.close();
  });

  it('stops repeated wrong-password attempts with 429 instead of answering all of them', async () => {
    const attempt = () =>
      request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: `${unique('nobody')}@${TEST_DOMAIN}`, password: 'WrongStrongPw1' });

    const codes: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      codes.push((await attempt()).status);
    }

    // The first few are answered normally — a person mistyping a password
    // must not be locked out.
    expect(codes.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    // After that the endpoint stops answering at all.
    expect(codes.slice(5)).toEqual([429, 429, 429]);
  });

  it('says why in words, not with a class name', async () => {
    const attempt = () =>
      request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: `${unique('nobody')}@${TEST_DOMAIN}`, password: 'WrongStrongPw1' });

    let blocked: request.Response | undefined;
    for (let i = 0; i < 8 && !blocked; i += 1) {
      const res = await attempt();
      if (res.status === 429) blocked = res;
    }

    // Every client renders `message` verbatim, so the default
    // "ThrottlerException: Too Many Requests" reached users as-is under the
    // login form — a class name and an error type, with nothing to say that
    // waiting would fix it.
    expect(blocked).toBeDefined();
    expect(blocked!.body.message).not.toContain('ThrottlerException');
    expect(blocked!.body.message).toBe('Too many attempts. Try again in a minute.');
  });

  it('limits the endpoints that send mail to an address the caller chose', async () => {
    const ask = () =>
      request(app.getHttpServer())
        .post('/auth/forgot-password')
        .send({ email: `${unique('target')}@${TEST_DOMAIN}` });

    // Stricter than login, because the abuse here is mailbombing a third
    // party rather than guessing a password.
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
  });

  it('leaves ordinary authenticated work alone', async () => {
    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'E2E Throttle User',
        email: `${unique('user')}@${TEST_DOMAIN}`,
        password: 'E2eStrongPw9',
      })
      .expect(201);
    const token: string = registered.body.accessToken;

    // The default ceiling is meant to catch a runaway script, not to shape
    // normal use — a recruiter working a pipeline fires a lot of requests,
    // and a limit that interrupts that teaches people the app is broken.
    for (let i = 0; i < 20; i += 1) {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    }
  });
});
