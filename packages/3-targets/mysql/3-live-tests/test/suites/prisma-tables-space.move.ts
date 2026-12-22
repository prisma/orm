import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { RELEASE_CANDIDATE_TABLES } from '../fixtures/release-candidate-prisma-tables';
import type { LiveServer } from '../live-server';
import {
  applicationRecords,
  contents,
  createReleaseCandidateTables,
  MIGRATE_ONLY,
  rows,
  tables,
  withDatabase,
} from './prisma-tables-space-helpers';

/**
 * The `_prisma` contract space of MySQL's target, which MariaDB's carries too, applied to a fresh database and to one the release candidates set up: Prisma's own tables `prisma_signatures`, `prisma_config` and `prisma_ledger` are created, and the release candidates' `_prisma_marker` and `_prisma_ledger` moved into them.
 */
export function describePrismaTablesMove(server: LiveServer): void {
  const headHash = server.prismaContractSpace.headRef.hash;
  const firstMigration = server.prismaContractSpace.migrations[0]?.dirName;

  describe(`the _prisma contract space's first migration on a fresh or a release candidate's database on ${server.displayName}`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    it('creates prisma_signatures, prisma_config and prisma_ledger and its own rows on a fresh database', async () => {
      await withDatabase(server, async (driver) => {
        const result = await server.applyPrismaContractSpace(driver);

        expect({
          outcome: result.ok && result.value.outcome,
          tables: await tables(driver),
          signatures: await rows(
            driver,
            'SELECT space, core_hash, invariants FROM prisma_signatures',
          ),
          config: await rows(driver, 'SELECT policies FROM prisma_config'),
          ledger: await rows(driver, 'SELECT space, migration_name FROM prisma_ledger'),
        }).toEqual({
          outcome: 'applied',
          tables: ['prisma_config', 'prisma_ledger', 'prisma_signatures'],
          signatures: [{ space: '_prisma', core_hash: headHash, invariants: '[]' }],
          config: [],
          ledger: [{ space: '_prisma', migration_name: firstMigration }],
        });
      });
    });

    it('changes nothing when it runs again', async () => {
      await withDatabase(server, async (driver) => {
        (await server.applyPrismaContractSpace(driver)).assertOk();
        const before = await contents(driver);

        const again = await server.applyPrismaContractSpace(driver);

        expect({
          outcome: again.ok && again.value.outcome,
          contents: await contents(driver),
        }).toEqual({ outcome: 'atHead', contents: before });
      });
    });

    it("moves a release candidate's rows into Prisma's tables, keeping each ledger row's id, and drops the release candidate's tables", async () => {
      await withDatabase(server, async (driver) => {
        await createReleaseCandidateTables(driver);

        const result = await server.applyPrismaContractSpace(driver);
        const after = await contents(driver);

        expect({
          outcome: result.ok && result.value.outcome,
          tables: after.tables,
          signatures: after.signatures,
          policies: after.config?.map((row) => JSON.parse(String(row['policies']))),
          ledger: after.ledger?.map(({ id, space, migration_name, operations }) => ({
            id,
            space,
            migration_name,
            operations: JSON.parse(String(operations)),
          })),
        }).toEqual({
          outcome: 'applied',
          tables: ['prisma_config', 'prisma_ledger', 'prisma_signatures'],
          signatures: [
            {
              space: '_prisma',
              core_hash: headHash,
              profile_hash: expect.any(String),
              invariants: '[]',
              signed_at: expect.any(String),
            },
            {
              space: 'app',
              core_hash: 'app-core',
              profile_hash: 'app-profile',
              invariants: '["app-inv"]',
              signed_at: '2026-11-01 10:00:00.123',
            },
            {
              space: 'ext',
              core_hash: 'ext-core',
              profile_hash: 'ext-profile',
              invariants: '[]',
              signed_at: '2026-11-01 09:00:00.000',
            },
          ],
          policies: [MIGRATE_ONLY],
          ledger: [
            { id: '3', space: 'ext', migration_name: '001_ext', operations: [] },
            { id: '7', space: 'app', migration_name: '001_app', operations: [{ id: 'op' }] },
            {
              id: '8',
              space: '_prisma',
              migration_name: firstMigration,
              operations: expect.any(Array),
            },
          ],
        });
      });
    });

    it('changes nothing when it runs again on a database it brought up to date', async () => {
      await withDatabase(server, async (driver) => {
        await createReleaseCandidateTables(driver);
        (await server.applyPrismaContractSpace(driver)).assertOk();
        const before = await contents(driver);

        const again = await server.applyPrismaContractSpace(driver);

        expect({
          outcome: again.ok && again.value.outcome,
          contents: await contents(driver),
        }).toEqual({ outcome: 'atHead', contents: before });
      });
    });

    it.each([
      ['empty', []],
      [
        'with a row it wrote',
        [
          "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash) VALUES ('app', 'rc-core', 'rc-profile')",
        ],
      ],
    ] as const)(
      "reads Prisma's tables on an upgraded database where a release candidate's tool created its tables again, %s, and the _prisma space stays at its head",
      async (_name, statements) => {
        await withDatabase(server, async (driver) => {
          await createReleaseCandidateTables(driver);
          (await server.applyPrismaContractSpace(driver)).assertOk();
          for (const statement of [...RELEASE_CANDIDATE_TABLES, ...statements]) {
            await driver.query(statement);
          }

          const records = await applicationRecords(server, driver);
          const again = await server.applyPrismaContractSpace(driver);

          expect({ records, outcome: again.ok && again.value.outcome }).toEqual({
            records: {
              signature: 'app-core',
              spaces: ['_prisma', 'app', 'ext'],
              ledger: ['001_app'],
              policies: MIGRATE_ONLY,
            },
            outcome: 'atHead',
          });
        });
      },
    );

    it.each([
      ['records none', JSON.stringify({ note: 'kept nowhere' }), []],
      ['are stored as JSON null', JSON.stringify({ policies: null }), ['null']],
      [
        'are in a meta that is not JSON, copied as it is so they read as unreadable',
        'not json',
        ['not json'],
      ],
    ])(
      "moves policies as they are when the application's row %s",
      async (_name, appMeta, policies) => {
        await withDatabase(server, async (driver) => {
          await createReleaseCandidateTables(driver, appMeta);

          (await server.applyPrismaContractSpace(driver)).assertOk();

          expect(
            (await rows(driver, 'SELECT policies FROM prisma_config')).map(
              (row) => row['policies'],
            ),
          ).toEqual(policies);
        });
      },
    );

    it("runs on a prisma_signatures a later release of Prisma 8 widened, taking it as Prisma's by the columns every release reads", async () => {
      await withDatabase(server, async (driver) => {
        (await server.applyPrismaContractSpace(driver)).assertOk();
        await driver.query('ALTER TABLE prisma_signatures ADD COLUMN later text');
        await driver.query("DELETE FROM prisma_signatures WHERE space = '_prisma'");

        const result = await server.applyPrismaContractSpace(driver);

        expect(result.ok && result.value.outcome).toBe('applied');
      });
    });

    it("runs on a release candidate's database whose view only names a longer name containing the table's", async () => {
      await withDatabase(server, async (driver) => {
        await createReleaseCandidateTables(driver);
        await driver.query('CREATE TABLE my_prisma_marker_log (id int)');
        await driver.query(
          'CREATE VIEW my_prisma_marker_view AS SELECT id FROM my_prisma_marker_log',
        );

        const result = await server.applyPrismaContractSpace(driver);

        expect(result.ok && result.value.outcome).toBe('applied');
      });
    });

    it("leaves Prisma 7's _prisma_migrations and a project's own table of another letter case alone", async () => {
      await withDatabase(server, async (driver) => {
        await driver.query('CREATE TABLE _prisma_migrations (id varchar(36) PRIMARY KEY)');
        await driver.query("INSERT INTO _prisma_migrations VALUES ('prisma-7')");
        const caseSensitive =
          (await rows(driver, 'SELECT @@lower_case_table_names AS value'))[0]?.['value'] === '0';
        if (caseSensitive) await driver.query('CREATE TABLE PRISMA_CONFIG (owner text)');

        const result = await server.applyPrismaContractSpace(driver);

        expect({
          outcome: result.ok && result.value.outcome,
          prisma7: await rows(driver, 'SELECT id FROM _prisma_migrations'),
          tables: (await tables(driver)).filter((table) => table !== 'PRISMA_CONFIG'),
        }).toEqual({
          outcome: 'applied',
          prisma7: [{ id: 'prisma-7' }],
          tables: ['_prisma_migrations', 'prisma_config', 'prisma_ledger', 'prisma_signatures'],
        });
      });
    });
  });
}
