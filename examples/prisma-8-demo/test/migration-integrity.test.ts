/**
 * Regression guard: the shipped demo migrations must pass `prisma migration check`, which reads
 * migrations/ and the contract from disk and checks the migration graph's integrity offline. It
 * would have caught the no-op bookend bug (commit bd31bc3be~1), where `from === to` collapsed two
 * migrations into self-edges.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';

const DEMO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PRISMA_BIN = createRequire(import.meta.url).resolve('@repo/prisma-bin/bin/prisma.mjs');

describe('demo migration integrity (offline)', () => {
  it(
    'shipped migrations pass `prisma migration check`',
    () => {
      const result = spawnSync(process.execPath, [PRISMA_BIN, 'migration', 'check'], {
        cwd: DEMO_ROOT,
        encoding: 'utf8',
      });

      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
      expect(`${result.stdout}${result.stderr}`).toContain('All checks passed');
    },
    timeouts.databaseOperation,
  );
});
