import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule, ObserveInstrument } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  // The API served no security headers at all and announced
  // `x-powered-by: Express` on every response.
  //
  // `contentSecurityPolicy` is off here on purpose: this process serves JSON
  // to a separate SPA origin and never returns a document, so a CSP on these
  // responses protects nothing — the policy that matters belongs on the
  // responses that carry the HTML, which Caddy serves. Turning it on here
  // would look like coverage without being any.
  //
  // HSTS is left to Caddy for the same reason: it terminates TLS, and a
  // `Strict-Transport-Security` header from a service behind it is ignored
  // on plain HTTP anyway.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      hsts: false,
      // Lets the SPA's own origin read responses; `enableCors` below governs
      // who may actually make the request.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  // Removed rather than rewritten: telling callers the framework buys them
  // a shortlist of CVEs to try and buys us nothing.
  app.getHttpAdapter().getInstance().disable('x-powered-by');

  app.use(cookieParser());
  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
