import { rmSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { bootstrapPostgresSignTables } from './postgres-bootstrap';
import { runOnEngine, setupTestDirectoryFromFixtures, withTempDir } from './utils/cli-test-helpers';
import { runDbInit, setupDbInitFixture } from './utils/db-init-test-helpers';

/**
 * Integration coverage for the signature-aware contract-space verifier wired
 * into `db init`. Locks two `db init`-level rejection cases:
 *
 * - `db init` rejects a signature row of a space that is not declared in
 *   `extensions` when the repository holds no snapshot of the contract it
 *   records; another version of the project may still use it.
 * - `db init` rejects when an extension is declared in `extensions`
 *   but no pinned `migrations/<space-id>/` directory exists on disk yet
 *   (`declaredButUnmigrated`).
 *
 * Mirrors the signature / pinned-dir setup patterns from
 * `packages/1-framework/3-tooling/cli/test/utils/contract-space-verifier-signature-check.test.ts`
 * but at the integration layer — driving a real `db init` against a
 * real Postgres database — so a regression in the wiring (e.g. the
 * verifier silently dropped from `db init`) cannot pass tests.
 */
withTempDir(({ createTempDir }) => {
  describe('db init command - contract-space verifier wiring', () => {
    it(
      'rejects a signature row of a space not in extensions whose contract the repository does not hold',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          await withClient(connectionString, async (client) => {
            await bootstrapPostgresSignTables(client);
            await client.query(`
              INSERT INTO prisma.signatures (space, core_hash, profile_hash)
              VALUES ('retired-extension', 'retired', 'retired-profile')
              ON CONFLICT (space) DO NOTHING
            `);
          });

          const { testSetup, configPath } = await setupDbInitFixture(
            connectionString,
            createTempDir,
            'db-init',
          );

          const run = await runDbInit(testSetup, ['--config', configPath, '--json', '--no-color']);
          expect(run.exitCode).toBe(2);
          const errorJson = run.document as Record<string, unknown>;

          expect(errorJson).toMatchObject({
            code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
            why: expect.stringContaining('`prisma.signatures` holds signatures of spaces'),
          });
          const meta = errorJson['meta'] as
            | { violations?: Array<{ kind: string; spaceId: string }> }
            | undefined;
          const kinds = (meta?.violations ?? []).map((v) => v.kind);
          const spaces = (meta?.violations ?? []).map((v) => v.spaceId);
          expect(kinds).toContain('orphanSignature');
          expect(spaces).toContain('retired-extension');
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'rejects when an extension declares a contractSpace but no pinned migrations dir exists (AC-16)',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const testSetup = setupTestDirectoryFromFixtures(
            createTempDir,
            'db-init-with-contract-space',
            'prisma.config.with-db.ts',
            { '{{DB_URL}}': connectionString },
          );
          const { configPath } = testSetup;

          const emit = await runOnEngine(testSetup, ['contract', 'emit']);
          expect(emit.exitCode).toBe(0);
          rmSync(join(testSetup.testDir, 'migrations', 'test-contract-space'), {
            recursive: true,
          });

          const run = await runDbInit(testSetup, ['--config', configPath, '--json', '--no-color']);
          expect(run.exitCode).toBe(2);
          const errorJson = run.document as Record<string, unknown>;

          expect(String(errorJson['code'])).toMatch(/^MIGRATION\.CONTRACT_SPACE/);
          const meta = errorJson['meta'] as
            | { violations?: Array<{ kind: string; spaceId: string }> }
            | undefined;
          const kinds = (meta?.violations ?? []).map((v) => v.kind);
          const spaces = (meta?.violations ?? []).map((v) => v.spaceId);
          expect(kinds).toContain('declaredButUnmigrated');
          expect(spaces).toContain('test-contract-space');
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
