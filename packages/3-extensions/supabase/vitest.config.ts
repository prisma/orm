import { timeouts } from '@repo/test-utils';
import { isCI } from 'ci-info';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Disable V8 WASM code GC, background tier-up, and PKU write-protection in
    // parallel worker forks: PGlite (WASM) teardown can otherwise trigger V8
    // ThreadIsolation aborts on Linux CI (see test/integration/vitest.config.ts).
    execArgv: ['--no-wasm-code-gc', '--no-wasm-tier-up', '--no-memory-protection-keys'],
    // Per-file isolation stays on: supabase-facade mocks the pg module, and a
    // shared module registry would leak the real pg into it (or the mock into
    // the integration files). Integration tests now boot from a cached PGDATA
    // snapshot (`loadDataDir`) rather than replaying the 5,800-line schema.sql
    // concurrently, so parallel worker forks are deterministic and fast.
    pool: 'forks',
    testTimeout: timeouts.vitestPackageDefault,
    hookTimeout: timeouts.vitestPackageDefault,
    // Residual PGlite (WASM) abort on slower CI runners that
    // --no-memory-protection-keys only partially suppresses; a re-run with
    // a fresh dev database clears it. Does not reproduce locally.
    retry: isCI ? 2 : 0,
  },
});
