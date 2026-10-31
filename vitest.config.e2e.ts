import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Each spec spins up a full Nest app + real Postgres connections and does
    // CPU-heavy argon2 hashing; running spec files concurrently causes
    // resource contention that manifests as flaky, unrelated-looking
    // failures (e.g. a correct-password login getting a 401) once there are
    // enough specs for vitest to actually schedule them in parallel.
    // Confirmed by reproducing and then eliminating the flake with this flag
    // while adding `jobs.e2e-spec.ts` — these suites share one real DB, not
    // an isolated instance per run, so they were never meant to race anyway.
    fileParallelism: false,
    // Set in a setup file, not here: `test.env` was silently ignored by
    // this Vitest version — the variables never reached `process.env`, which
    // is why the suite was calling the live Gemini API and asserting against
    // the local fallback. See `test/setup-env.ts`.
    setupFiles: ['./test/setup-env.ts'],
  },
});
