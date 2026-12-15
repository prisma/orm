import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Contract } from '@internal/contract/types';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { emitContractSpaceArtifacts } from '@internal/migration-tools/spaces';
import { materialiseMigrationPackage } from '@internal/migration-tools/test';
import type { SqlStorage } from '@internal/sql-contract/types';
import { seedTestSignature } from '@internal/sql-runtime/test/utils';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import testContractSpaceExtension from './contract-space-fixture/control';
import { bootstrapPostgresSignTables } from './postgres-bootstrap';
import {
  loadContractFromDisk,
  runOnEngine,
  setupTestDirectoryFromFixtures,
  withTempDir,
} from './utils/cli-test-helpers';

/**
 * F23 lock — `db verify` against a multi-member aggregate (app +
 * extension, both claiming live tables) returns zero schema issues.
 *
 * The aggregate verifier pre-projects the live schema per contract-space
 * member before running the family's schema-verify, so each member only
 * sees the elements it owns — extension-claimed tables never surface as
 * `extras` in the app contract's diff.
 *
 * Setup mirrors the spec's intent (sub-spec § "Commit 6"):
 * - app contract claims `user`
 * - extension `test-contract-space` claims `test_box`
 * - both tables exist in the live DB and both signatures match the
 *   pinned contracts
 *
 * Expected: `db verify` exits 0 with `outcome: 'match'` and zero schema issues in either space.
 */

const EXT = testContractSpaceExtension;
const extContractJson = EXT.contractSpace!.contractJson;
const extHeadRef = EXT.contractSpace!.headRef;
const extMigrations = EXT.contractSpace!.migrations;
const EXT_SPACE_ID = EXT.id;

async function writePinnedExtensionDir(testDir: string): Promise<string> {
  const migrationsDir = join(testDir, 'migrations');
  await mkdir(migrationsDir, { recursive: true });

  // The on-disk head ref's `invariants` and the migration package's
  // `providedInvariants` must both round-trip through
  // `deriveProvidedInvariants` (M2.5b loader integrity check, error
  // MIGRATION.CONTRACT_SPACE_VIOLATION). The test extension's baseline op carries an
  // `invariantId`, so the derivation produces `[TEST_BASELINE_INVARIANT_ID]`
  // — match that on disk for both the head ref and migration metadata.
  await emitContractSpaceArtifacts(migrationsDir, EXT_SPACE_ID, {
    contract: extContractJson,
    contractDts: '// placeholder for test\nexport {};\n',
    headRef: { hash: extHeadRef.hash, invariants: [...extHeadRef.invariants] },
  });

  const spaceDir = join(migrationsDir, EXT_SPACE_ID);
  for (const pkg of extMigrations) {
    const ops = [...pkg.ops];
    // Recompute the hash because the synthetic placeholder hash on the
    // in-memory fixture's metadata won't satisfy the loader's hash check.
    const migrationHash = computeMigrationHash(pkg.metadata, ops);
    await materialiseMigrationPackage(spaceDir, {
      dirName: pkg.dirName,
      metadata: { ...pkg.metadata, migrationHash },
      ops,
    });
  }

  return migrationsDir;
}

withTempDir(({ createTempDir }) => {
  describe('db verify command - aggregate schema verification (F23)', () => {
    it(
      'returns zero schema issues when app and extension both claim live tables',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const testSetup = setupTestDirectoryFromFixtures(
            createTempDir,
            'db-init-with-contract-space',
            'prisma.config.with-db.ts',
            { '{{DB_URL}}': connectionString },
          );
          const { testDir } = testSetup;

          // Pre-emit pinned migrations for the test extension so the
          // aggregate loader's layout / integrity checks pass.
          await writePinnedExtensionDir(testDir);

          // Emit the app contract so `db verify` has a contract.json to
          // compare against. The fixture's `contract.output` points at
          // `src/prisma/contract.json`.
          const emit = await runOnEngine(testSetup, ['contract', 'emit']);
          expect(emit.exitCode).toBe(0);

          const appContractPath = join(testDir, 'src/prisma/contract.json');
          const appContract = loadContractFromDisk<Contract<SqlStorage>>(appContractPath);

          // Live DB: create both tables and both signatures.
          await withClient(connectionString, async (client) => {
            await client.query(`
              CREATE TABLE IF NOT EXISTS "user" (
                id integer NOT NULL,
                email text NOT NULL,
                PRIMARY KEY (id)
              )
            `);
            await client.query(`
              CREATE TABLE IF NOT EXISTS test_box (
                x integer NOT NULL,
                y integer NOT NULL
              )
            `);

            await bootstrapPostgresSignTables(client);

            await seedTestSignature(client, {
              space: APP_SPACE_ID,
              storageHash: appContract.storage.storageHash,
              profileHash: appContract.profileHash ?? appContract.storage.storageHash,
            });

            await seedTestSignature(client, {
              space: EXT_SPACE_ID,
              storageHash: extContractJson.storage.storageHash,
              profileHash: extContractJson.profileHash ?? extContractJson.storage.storageHash,
              invariants: [...extHeadRef.invariants],
            });
          });

          const run = await runOnEngine(testSetup, ['db', 'verify', '--json']);
          expect(run.exitCode).toBe(0);

          const data = run.presented?.data as {
            readonly spaces?: readonly { readonly spaceId: string; readonly issues: unknown[] }[];
          };
          expect(data).toMatchObject({
            mode: 'full',
            outcome: 'match',
            schemaVerification: 'performed',
          });
          expect(
            (data.spaces ?? [])
              .map(({ spaceId, issues }) => ({ spaceId, issues }))
              .sort((a, b) => a.spaceId.localeCompare(b.spaceId)),
          ).toEqual(
            [APP_SPACE_ID, EXT_SPACE_ID].sort().map((spaceId) => ({ spaceId, issues: [] })),
          );
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
