import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { RELEASE_CANDIDATE_TABLES } from '../fixtures/release-candidate-prisma-tables';
import type { LiveServer } from '../live-server';
import {
  applicationRecords,
  CREATE_TABLES,
  contents,
  createReleaseCandidateTables,
  MIGRATE_ONLY,
  runFirstMigrationUntil,
  withDatabase,
} from './prisma-tables-space-helpers';

/**
 * The Prisma contract space's migration from its earlier contract, the release candidates', which MySQL and MariaDB commit statement by statement, after a run that stopped part way: every read outside the `_prisma` space says the space is behind until a later run finishes the migration.
 */
export function describePrismaTablesStoppedMove(server: LiveServer): void {
  describe(`the _prisma contract space's first migration after a run that stopped part way on ${server.displayName}`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    describe('on a release candidate database whose first run stopped part way', () => {
      it.each([
        ['after creating the new tables', CREATE_TABLES, ['_prisma_marker', '_prisma_ledger']],
        [
          'after copying the ledger',
          [...CREATE_TABLES, ['_prisma.move-ledger', 1]],
          ['_prisma_marker', '_prisma_ledger'],
        ],
        [
          'after dropping _prisma_ledger',
          [...CREATE_TABLES, ['_prisma.move-ledger', 3]],
          ['_prisma_marker'],
        ],
        [
          'after copying the signatures and the policies',
          [...CREATE_TABLES, ['_prisma.move-ledger', 3], ['_prisma.move-marker', 2]],
          ['_prisma_marker'],
        ],
        [
          'with _prisma_ledger left after _prisma_marker is gone',
          [...CREATE_TABLES, ['_prisma.move-marker', 3]],
          ['_prisma_ledger'],
        ],
      ] as const)(
        "%s, says the space is behind on every read but those of the _prisma space, naming the release candidates' tables still there, and the next run finishes the migration, copying no row twice",
        async (_name, stops, left) => {
          await withDatabase(server, async (driver) => {
            await createReleaseCandidateTables(driver);
            await runFirstMigrationUntil(server, driver, stops);
            const adapter = server.controlAdapter();
            const behind = async (read: () => Promise<unknown>) =>
              read().then(
                () => 'read',
                (error: { code?: string }) => error.code,
              );

            const behindError = await adapter.readSignature(driver, 'app').then(
              () => ({ why: '', meta: undefined }),
              (error: { why?: string; meta?: unknown }) => ({
                why: error.why ?? '',
                meta: error.meta,
              }),
            );
            const reads = {
              named: ['_prisma_marker', '_prisma_ledger'].filter((table) =>
                behindError.why.includes(`\`${table}\``),
              ),
              meta: behindError.meta,
              signature: await behind(() => adapter.readSignature(driver, 'app')),
              signatures: await behind(() => adapter.readAllSignatures(driver)),
              ledger: await behind(() => adapter.readLedger(driver, 'app')),
              config: await behind(() => adapter.readDatabaseConfig(driver)),
              prismaSignature: await adapter.readSignature(driver, '_prisma'),
              prismaLedger: await adapter.readLedger(driver, '_prisma'),
            };
            const result = await server.applyPrismaContractSpace(driver);
            const after = await contents(driver);

            expect({
              reads,
              outcome: result.ok && result.value.outcome,
              tables: after.tables,
              spaces: after.signatures?.map((row) => row['space']),
              policies: after.config?.map((row) => JSON.parse(String(row['policies']))),
              ledger: after.ledger?.map((row) => [row['id'], row['space']]),
            }).toEqual({
              reads: {
                named: left,
                meta: { spaceId: '_prisma' },
                signature: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
                signatures: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
                ledger: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
                config: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
                prismaSignature: null,
                prismaLedger: [],
              },
              outcome: 'applied',
              tables: ['prisma_config', 'prisma_ledger', 'prisma_signatures'],
              spaces: ['_prisma', 'app', 'ext'],
              policies: [MIGRATE_ONLY],
              ledger: [
                ['3', 'ext'],
                ['7', 'app'],
                ['8', '_prisma'],
              ],
            });
          });
        },
      );
    });

    it.each([
      ['in one run', []],
      [
        'when a run stops after copying the ledger rows under new ids',
        [['_prisma.move-ledger', 2]],
      ],
    ] as const)(
      "finishes a migration of the space whose earlier contract's tables a release candidate's tool wrote to after it stopped, replacing the stale copies and copying its new ledger row once, after the earlier ones, %s",
      async (_name, secondStops) => {
        await withDatabase(server, async (driver) => {
          await createReleaseCandidateTables(driver);
          await runFirstMigrationUntil(server, driver, [
            ...CREATE_TABLES,
            ['_prisma.move-ledger', 3],
            ['_prisma.move-marker', 2],
          ]);
          await driver.query(RELEASE_CANDIDATE_TABLES[1]);
          await driver.query(
            "INSERT INTO `_prisma_ledger` (created_at, space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations) VALUES ('2026-11-02 10:00:00.000', 'app', '002_app', 'app-mig-2', 'app-core', 'app-core-2', '[]')",
          );
          await driver.query(
            "UPDATE `_prisma_marker` SET core_hash = 'app-core-2', profile_hash = 'app-profile-2', meta = ? WHERE space = 'app'",
            [JSON.stringify({ policies: { ...MIGRATE_ONLY, change: ['migrate', 'reconcile'] } })],
          );
          await runFirstMigrationUntil(server, driver, secondStops);

          const result = await server.applyPrismaContractSpace(driver);
          const after = await contents(driver);

          expect({
            outcome: result.ok && result.value.outcome,
            app: after.signatures
              ?.filter((row) => row['space'] === 'app')
              .map((row) => [row['core_hash'], row['profile_hash']]),
            policies: after.config?.map((row) => JSON.parse(String(row['policies']))),
            ledger: after.ledger?.map((row) => [row['id'], row['space'], row['migration_name']]),
          }).toEqual({
            outcome: 'applied',
            app: [['app-core-2', 'app-profile-2']],
            policies: [{ ...MIGRATE_ONLY, change: ['migrate', 'reconcile'] }],
            ledger: [
              ['3', 'ext', '001_ext'],
              ['7', 'app', '001_app'],
              ['8', 'app', '002_app'],
              ['9', '_prisma', expect.any(String)],
            ],
          });
        });
      },
    );

    it("says where a release candidate's records are while the space's migration has not run", async () => {
      await withDatabase(server, async (driver) => {
        await createReleaseCandidateTables(driver);

        const why = await server
          .controlAdapter()
          .readSignature(driver, 'app')
          .then(
            () => '',
            (error: { why?: string }) => error.why ?? '',
          );

        expect(why).toBe(
          'The database still has the tables `_prisma_marker` and `_prisma_ledger`, where the release candidates of Prisma 8 kept them, and the Prisma contract space has not been brought up to the contract of this release, which keeps them in `prisma_signatures`, `prisma_config` and `prisma_ledger`. Until it has, this release cannot read which contract the database matches.',
        );
      });
    });

    it('never copies a _prisma row of _prisma_marker, so a move that stopped after copying the signatures still reads as behind', async () => {
      await withDatabase(server, async (driver) => {
        await createReleaseCandidateTables(driver);
        await driver.query(
          "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash) VALUES ('_prisma', 'stray-core', 'stray-profile')",
        );
        await runFirstMigrationUntil(server, driver, [
          ...CREATE_TABLES,
          ['_prisma.move-ledger', 3],
          ['_prisma.move-marker', 1],
        ]);

        const read = await server
          .controlAdapter()
          .readSignature(driver, 'app')
          .then(
            () => 'read',
            (error: { code?: string }) => error.code,
          );
        const result = await server.applyPrismaContractSpace(driver);
        const after = await contents(driver);

        expect({
          read,
          outcome: result.ok && result.value.outcome,
          prismaRow: after.signatures
            ?.filter((row) => row['space'] === '_prisma')
            .map((row) => row['core_hash']),
        }).toEqual({
          read: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
          outcome: 'applied',
          prismaRow: [server.prismaContractSpace.headRef.hash],
        });
      });
    });

    it('after dropping _prisma_marker and before writing its own row, reads the copied records, and the next run writes its row', async () => {
      await withDatabase(server, async (driver) => {
        await createReleaseCandidateTables(driver);
        await runFirstMigrationUntil(server, driver, [
          ...CREATE_TABLES,
          ['_prisma.move-ledger', 3],
          ['_prisma.move-marker', 3],
        ]);

        const records = await applicationRecords(server, driver);
        const result = await server.applyPrismaContractSpace(driver);
        const after = await contents(driver);

        expect({
          records,
          outcome: result.ok && result.value.outcome,
          spaces: after.signatures?.map((row) => row['space']),
          ledger: after.ledger?.map((row) => [row['id'], row['space']]),
        }).toEqual({
          records: {
            signature: 'app-core',
            spaces: ['app', 'ext'],
            ledger: ['001_app'],
            policies: MIGRATE_ONLY,
          },
          outcome: 'applied',
          spaces: ['_prisma', 'app', 'ext'],
          ledger: [
            ['3', 'ext'],
            ['7', 'app'],
            ['8', '_prisma'],
          ],
        });
      });
    });
  });
}
