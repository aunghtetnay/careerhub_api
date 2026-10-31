/**
 * Environment for the e2e suite, applied before any spec imports
 * `AppModule`.
 *
 * This used to live in `vitest.config.e2e.ts`'s `test.env`, where it was
 * silently ignored — the variables never reached `process.env`. That is why
 * `portal-preferences.e2e-spec` kept asserting `matchedBy: 'rules'` and
 * getting `'ai'`: the real `GEMINI_API_KEY` from `.env` was in force and the
 * suite was calling the live Gemini API on every run. A `setupFiles` entry
 * runs before the spec body, which is early enough, and is not conditional
 * on anything.
 *
 * `ConfigModule` loads `.env` through dotenv, which never overwrites a
 * variable that is already present — so setting a key here wins, including
 * when the value is an empty string.
 */

/** Blank, so recommendations run on `RoleMatcher`'s local fallback. Calling
 * the real API here would be slow, billed and non-deterministic. */
process.env.GEMINI_API_KEY = '';

/** Off, because the suite registers and logs in constantly and would trip
 * the 5-per-minute login limit within seconds, failing dozens of specs for a
 * reason none of them are about. `rate-limiting.e2e-spec.ts` switches it on
 * for itself. */
process.env.RATE_LIMIT_DISABLED = 'true';
