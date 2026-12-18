import { rmSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { bootstrapPostgresSignTables } from './postgres-bootstrap';
import { runOnEngine, setupTestDirectoryFromFixtures, withTempDir } from './utils/cli-test-helpers';
import { runDbUpdateAllowFailure, setupDbUpdateFixture } from './utils/db-update-test-helpers';

/**
 * Integration coverage for the signature-aware contract-space verifier wired
 * into `db update`. Locks two `db update`-level rejection cases:
 *
 * - `db update` rejects a signature row of a space that is not declared in
 *   `extensions` when the repository holds no snapshot of the contract it
 *   records; another version of the project may still use it.
 * - `db update` rejects when an extension is declared in `extensions`
 *   but no pinned `migrations/<space-id>/` directory exists on disk yet
 *   (`declaredButUnmigrated`).
 *
 * Pre-amendment, `db update` ran neither verifier — both kinds of
 * violation slipped through. Post-amendment, both checks fire as
 * preconditions before any apply work.
 */
withTempDir(({ createTempDir }) => {
  describe('db update command - contract-space verifier wiring', () => {
    it(
      'rejects, in a dry run too, a signature row of a space not in extensions whose contract the repository does not hold',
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

          const { testSetup, configPath } = await setupDbUpdateFixture(
            connectionString,
            createTempDir,
            'db-init',
          );

          const run = await runDbUpdateAllowFailure(testSetup, ['--config', configPath, '--json']);
          const dryRun = await runDbUpdateAllowFailure(testSetup, [
            '--config',
            configPath,
            '--json',
            '--dry-run',
          ]);
          const refusal = {
            code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
            meta: { violations: [{ kind: 'orphanSignature', spaceId: 'retired-extension' }] },
          };

          expect({
            run: { exitCode: run.exitCode, document: run.document },
            dryRun: { exitCode: dryRun.exitCode, document: dryRun.document },
          }).toMatchObject({
            run: { exitCode: 2, document: refusal },
            dryRun: { exitCode: 2, document: refusal },
          });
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

          const run = await runDbUpdateAllowFailure(testSetup, ['--config', configPath, '--json']);
          expect(run.exitCode).not.toBe(0);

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
