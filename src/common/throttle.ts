import { Throttle } from '@nestjs/throttler';

/**
 * There was no rate limiting anywhere: twelve wrong passwords in a row were
 * all answered normally, and the public register and demo-request endpoints
 * could be called without limit.
 *
 * Three named tiers rather than a number at each call site, so the intent is
 * legible and the numbers can be tuned in one place.
 *
 * Each one *overrides* the single `default` throttler rather than declaring
 * its own named one. A named throttler in `ThrottlerModule.forRoot` applies
 * to every route in the app, so declaring an `auth` tier there would cap
 * everything at five requests a minute; `@Throttle({ default: … })` replaces
 * the ceiling for the routes it decorates and leaves the rest alone.
 *
 * `default` (in `app.module.ts`) is a generous ceiling meant to catch a
 * runaway script, not to shape normal use — a recruiter working a pipeline
 * fires a lot of requests, and a limit that interrupts that is worse than no
 * limit at all, because it teaches people the app is broken.
 */
export const THROTTLE_DEFAULT = { ttl: 60_000, limit: 300 };

/**
 * Credential endpoints. Five attempts a minute is far above what a person
 * mistyping a password needs and far below what makes guessing worthwhile.
 * Keyed by IP, which is the only identifier available before authentication
 * — and the reason this is a speed bump rather than a defence: it slows a
 * single source, not a distributed one.
 */
export const ThrottleAuth = () => Throttle({ default: { ttl: 60_000, limit: 5 } });

/**
 * Endpoints that send mail to an address the caller chose: password reset,
 * verification resend, demo requests. The limit is about not becoming a
 * relay for mailbombing someone else, so it is stricter than a login and
 * counted over a longer window — three in five minutes.
 */
export const ThrottleMail = () => Throttle({ default: { ttl: 300_000, limit: 3 } });

/**
 * Self-registration. Loose enough for a family sharing a connection or an
 * office behind one NAT, tight enough that scripted signups need real
 * infrastructure.
 */
export const ThrottleSignup = () => Throttle({ default: { ttl: 3_600_000, limit: 10 } });
