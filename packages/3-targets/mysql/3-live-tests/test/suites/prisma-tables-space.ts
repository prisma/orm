import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import type { LiveTargetId } from '#live-types';
import { RELEASE_CANDIDATE_TABLES } from '../fixtures/release-candidate-prisma-tables';
import type { LiveServer } from '../live-server';

type Driver = SqlControlDriverInstance<LiveTargetId>;

const MIGRATE_ONLY = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-with-consent',
  },
};

async function rows(driver: Driver, sql: string): Promise<readonly Record<string, unknown>[]> {
  return (await driver.query<Record<string, unknown>>(sql)).rows;
}

/** Text in code point order, as the tests expect it, whatever order the server's collation gives. */
function sorted<T>(items: readonly T[], key: (item: T) => string): readonly T[] {
  return [...items].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) return Number(x) - Number(y);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

async function tables(driver: Driver): Promise<readonly string[]> {
  const names = (
    await rows(
      driver,
      'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
    )
  ).map((row) => String(row['name']));
  return sorted(names, (name) => name);
}

/** What the database holds, every row of every table read through raw SQL, so a test can tell whether a run changed anything. */
async function contents(driver: Driver) {
  const names = await tables(driver);
  const read = async (table: string) =>
    names.includes(table)
      ? sorted(await rows(driver, `SELECT * FROM \`${table}\``), (row) =>
          String(Object.values(row)[0]),
        )
      : undefined;
  return {
    tables: names,
    signatures: await read('prisma_signatures'),
    config: await read('prisma_config'),
    ledger: await read('prisma_ledger'),
    all: await Promise.all(names.map(read)),
  };
}

/** The release candidates' tables, as a database they signed and migrated: the application's row with its policies, an extension's row, and a ledger row for each. */
async function createReleaseCandidateTables(
  driver: Driver,
  appMeta: string = JSON.stringify({ policies: MIGRATE_ONLY }),
): Promise<void> {
  for (const statement of RELEASE_CANDIDATE_TABLES) await driver.query(statement);
  await driver.query(
    "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash, updated_at, meta, invariants) VALUES ('app', 'app-core', 'app-profile', '2026-11-01 10:00:00.123', ?, '[\"app-inv\"]')",
    [appMeta],
  );
  await driver.query(
    "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash, updated_at) VALUES ('ext', 'ext-core', 'ext-profile', '2026-11-01 09:00:00.000')",
  );
  await driver.query(
    "INSERT INTO `_prisma_ledger` (id, created_at, space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations) VALUES (3, '2026-11-01 09:00:00.000', 'ext', '001_ext', 'ext-mig', NULL, 'ext-core', '[]'), (7, '2026-11-01 10:00:00.123', 'app', '001_app', 'app-mig', NULL, 'app-core', '[{\"id\":\"op\"}]')",
  );
}

/**
 * The `_prisma` contract space of MySQL's target, which MariaDB's carries too, applied to a database of each server: Prisma's own tables `prisma_signatures`, `prisma_config` and `prisma_ledger`, created on a fresh database and moved from the release candidates' `_prisma_marker` and `_prisma_ledger` on one they set up.
 */
export function describePrismaTablesSpace(server: LiveServer): void {
  const headHash = server.prismaSpace.headRef.hash;
  const firstMigration = server.prismaSpace.migrations[0]?.dirName;

  async function withDatabase(fn: (driver: Driver) => Promise<void>): Promise<void> {
    await withMysqlDatabase(async ({ url }) => {
      const driver = await server.controlDriver.create(url);
      try {
        await fn(driver);
      } finally {
        await driver.close();
      }
    }, server.urlVariable);
  }

  async function stopsChangingNothing(driver: Driver) {
    const before = await contents(driver);
    const result = await server.applyPrismaSpace(driver);
    return {
      failure: result.ok ? undefined : result.failure,
      unchanged: JSON.stringify(await contents(driver)) === JSON.stringify(before),
    };
  }

  describe(`the _prisma contract space on ${server.displayName}`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    /** What each of the adapter's reads of Prisma's tables gives a role granted `SELECT` on `granted` alone, in a database `prepare` set up with the application's table `app_items`: `read`, or the code it fails with. */
    async function readsByRoleGranted(
      granted: readonly string[],
      prepare: (admin: Driver) => Promise<void>,
    ) {
      let result: Record<string, unknown> = {};
      await withMysqlDatabase(async ({ url, name }) => {
        const admin = await server.controlDriver.create(url);
        const user = `${name.slice(-12)}_g`;
        try {
          await prepare(admin);
          await admin.query('CREATE TABLE app_items (id int PRIMARY KEY)');
          await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'pw-1'`);
          for (const table of ['app_items', ...granted]) {
            await admin.query(`GRANT SELECT ON \`${name}\`.\`${table}\` TO '${user}'@'%'`);
          }
          const asUser = new URL(url);
          asUser.username = user;
          asUser.password = 'pw-1';
          const driver = await server.controlDriver.create(asUser.toString());
          try {
            const adapter = server.controlAdapter();
            const codeOf = (read: () => Promise<unknown>) =>
              read().then(
                () => 'read',
                (error: unknown) => Object(error).code,
              );
            result = {
              config: await codeOf(() => adapter.readDatabaseConfig(driver)),
              signature: await codeOf(() => adapter.readSignature(driver, 'app')),
              signatures: await codeOf(() => adapter.readAllSignatures(driver)),
              ledger: await codeOf(() => adapter.readLedger(driver, 'app')),
            };
          } finally {
            await driver.close();
          }
        } finally {
          await admin.query(`DROP USER IF EXISTS '${user}'@'%'`).catch(() => undefined);
          await admin.close();
        }
      }, server.urlVariable);
      return result;
    }

    async function applyPrismaSpace(admin: Driver): Promise<void> {
      expect((await server.applyPrismaSpace(admin)).ok).toBe(true);
    }

    it("fails every read of Prisma's tables, rather than reading the defaults or an unsigned database, for a role granted only an application table", async () => {
      expect(await readsByRoleGranted([], applyPrismaSpace)).toEqual({
        config: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
        signature: 'CONTRACT.SIGNATURE_READ_FAILED',
        signatures: 'CONTRACT.SIGNATURE_READ_FAILED',
        ledger: 'CONTRACT.SIGNATURE_READ_FAILED',
      });
    });

    it('fails only the read of the policies for a role granted prisma_signatures and prisma_ledger but not prisma_config', async () => {
      expect(
        await readsByRoleGranted(['prisma_signatures', 'prisma_ledger'], applyPrismaSpace),
      ).toEqual({
        config: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
        signature: 'read',
        signatures: 'read',
        ledger: 'read',
      });
    });

    it("says a release candidate's database is behind to a role granted its _prisma_marker alone of Prisma's tables, as an application's role is before its first upgrade", async () => {
      expect(
        await readsByRoleGranted(['_prisma_marker'], (admin) =>
          createReleaseCandidateTables(admin),
        ),
      ).toEqual({
        config: 'CONTRACT.PRISMA_SPACE_BEHIND',
        signature: 'CONTRACT.PRISMA_SPACE_BEHIND',
        signatures: 'CONTRACT.PRISMA_SPACE_BEHIND',
        ledger: 'CONTRACT.PRISMA_SPACE_BEHIND',
      });
    });

    it('creates prisma_signatures, prisma_config and prisma_ledger and its own rows on a fresh database', async () => {
      await withDatabase(async (driver) => {
        const result = await server.applyPrismaSpace(driver);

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
      await withDatabase(async (driver) => {
        (await server.applyPrismaSpace(driver)).assertOk();
        const before = await contents(driver);

        const again = await server.applyPrismaSpace(driver);

        expect({
          outcome: again.ok && again.value.outcome,
          contents: await contents(driver),
        }).toEqual({ outcome: 'atHead', contents: before });
      });
    });

    it("moves a release candidate's rows into Prisma's tables, keeping each ledger row's id, and drops the release candidate's tables", async () => {
      await withDatabase(async (driver) => {
        await createReleaseCandidateTables(driver);

        const result = await server.applyPrismaSpace(driver);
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
      await withDatabase(async (driver) => {
        await createReleaseCandidateTables(driver);
        (await server.applyPrismaSpace(driver)).assertOk();
        const before = await contents(driver);

        const again = await server.applyPrismaSpace(driver);

        expect({
          outcome: again.ok && again.value.outcome,
          contents: await contents(driver),
        }).toEqual({ outcome: 'atHead', contents: before });
      });
    });

    /** Runs the first migration's statements in its order, as a run that stops after `steps` statements of operation `stopAt` leaves the database, checks included, which run nothing. */
    async function runFirstMigrationUntil(
      driver: Driver,
      stops: readonly (readonly [operationId: string, steps: number])[],
    ): Promise<void> {
      const [migration] = server.prismaSpace.migrations;
      const operations = (migration?.ops ?? []) as readonly SqlMigrationPlanOperation<unknown>[];
      for (const [operationId, steps] of stops) {
        const operation = operations.find((op) => op.id === operationId);
        if (operation === undefined) throw new Error(`No operation ${operationId}`);
        for (const step of operation.execute.slice(0, steps)) await driver.query(step.sql);
      }
    }

    const CREATE_TABLES = [
      ['_prisma.create-table.prisma_signatures', 1],
      ['_prisma.create-table.prisma_config', 1],
      ['_prisma.create-table.prisma_ledger', 1],
    ] as const;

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
          [...CREATE_TABLES, ['_prisma.move-ledger', 2]],
          ['_prisma_marker'],
        ],
        [
          'after copying the signatures and the policies',
          [...CREATE_TABLES, ['_prisma.move-ledger', 2], ['_prisma.move-marker', 2]],
          ['_prisma_marker'],
        ],
        [
          'with _prisma_ledger left after _prisma_marker is gone',
          [...CREATE_TABLES, ['_prisma.move-marker', 3]],
          ['_prisma_ledger'],
        ],
      ] as const)(
        '%s, says the records are behind on every read but those of the _prisma space, naming the tables left, and the next run finishes the move, copying no row twice',
        async (_name, stops, left) => {
          await withDatabase(async (driver) => {
            await createReleaseCandidateTables(driver);
            await runFirstMigrationUntil(driver, stops);
            const adapter = server.controlAdapter();
            const behind = async (read: () => Promise<unknown>) =>
              read().then(
                () => 'read',
                (error: { code?: string }) => error.code,
              );

            const why = await adapter.readSignature(driver, 'app').then(
              () => '',
              (error: { why?: string }) => error.why ?? '',
            );
            const reads = {
              named: ['_prisma_marker', '_prisma_ledger'].filter((table) =>
                why.includes(`\`${table}\``),
              ),
              stoppedPartWay: why.includes('the move stopped part way'),
              signature: await behind(() => adapter.readSignature(driver, 'app')),
              signatures: await behind(() => adapter.readAllSignatures(driver)),
              ledger: await behind(() => adapter.readLedger(driver, 'app')),
              config: await behind(() => adapter.readDatabaseConfig(driver)),
              prismaSignature: await adapter.readSignature(driver, '_prisma'),
              prismaLedger: await adapter.readLedger(driver, '_prisma'),
            };
            const result = await server.applyPrismaSpace(driver);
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
                stoppedPartWay: true,
                signature: 'CONTRACT.PRISMA_SPACE_BEHIND',
                signatures: 'CONTRACT.PRISMA_SPACE_BEHIND',
                ledger: 'CONTRACT.PRISMA_SPACE_BEHIND',
                config: 'CONTRACT.PRISMA_SPACE_BEHIND',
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

    it("says a release candidate's records are in its tables, not that a move stopped, while nothing has moved them", async () => {
      await withDatabase(async (driver) => {
        await createReleaseCandidateTables(driver);

        const why = await server
          .controlAdapter()
          .readSignature(driver, 'app')
          .then(
            () => '',
            (error: { why?: string }) => error.why ?? '',
          );

        expect(why).toBe(
          'They are in the tables `_prisma_marker` and `_prisma_ledger`, where the release candidates of Prisma 8 kept them. This release keeps them in `prisma_signatures`, `prisma_config` and `prisma_ledger`, so it cannot read which contract the database matches until they are brought up to date.',
        );
      });
    });

    it('never copies a _prisma row of _prisma_marker, so a move that stopped after copying the signatures still reads as behind', async () => {
      await withDatabase(async (driver) => {
        await createReleaseCandidateTables(driver);
        await driver.query(
          "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash) VALUES ('_prisma', 'stray-core', 'stray-profile')",
        );
        await runFirstMigrationUntil(driver, [
          ...CREATE_TABLES,
          ['_prisma.move-ledger', 2],
          ['_prisma.move-marker', 1],
        ]);

        const read = await server
          .controlAdapter()
          .readSignature(driver, 'app')
          .then(
            () => 'read',
            (error: { code?: string }) => error.code,
          );
        const result = await server.applyPrismaSpace(driver);
        const after = await contents(driver);

        expect({
          read,
          outcome: result.ok && result.value.outcome,
          prismaRow: after.signatures
            ?.filter((row) => row['space'] === '_prisma')
            .map((row) => row['core_hash']),
        }).toEqual({
          read: 'CONTRACT.PRISMA_SPACE_BEHIND',
          outcome: 'applied',
          prismaRow: [server.prismaSpace.headRef.hash],
        });
      });
    });

    /** The application's records as the adapter reads them, whatever else the database holds. */
    async function applicationRecords(driver: Driver) {
      const adapter = server.controlAdapter();
      return {
        signature: (await adapter.readSignature(driver, 'app'))?.storageHash,
        spaces: [...(await adapter.readAllSignatures(driver)).keys()].sort(),
        ledger: (await adapter.readLedger(driver, 'app')).map((entry) => entry.migrationName),
        policies: (await adapter.readDatabaseConfig(driver)).policies,
      };
    }

    it('after dropping _prisma_marker and before writing its own row, reads the moved records, and the next run writes its row', async () => {
      await withDatabase(async (driver) => {
        await createReleaseCandidateTables(driver);
        await runFirstMigrationUntil(driver, [
          ...CREATE_TABLES,
          ['_prisma.move-ledger', 2],
          ['_prisma.move-marker', 3],
        ]);

        const records = await applicationRecords(driver);
        const result = await server.applyPrismaSpace(driver);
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
        await withDatabase(async (driver) => {
          await createReleaseCandidateTables(driver);
          (await server.applyPrismaSpace(driver)).assertOk();
          for (const statement of [...RELEASE_CANDIDATE_TABLES, ...statements]) {
            await driver.query(statement);
          }

          const records = await applicationRecords(driver);
          const again = await server.applyPrismaSpace(driver);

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
        await withDatabase(async (driver) => {
          await createReleaseCandidateTables(driver, appMeta);

          (await server.applyPrismaSpace(driver)).assertOk();

          expect(
            (await rows(driver, 'SELECT policies FROM prisma_config')).map(
              (row) => row['policies'],
            ),
          ).toEqual(policies);
        });
      },
    );

    it("runs on a prisma_signatures a later release of Prisma 8 widened, taking it as Prisma's by the columns every release reads", async () => {
      await withDatabase(async (driver) => {
        (await server.applyPrismaSpace(driver)).assertOk();
        await driver.query('ALTER TABLE prisma_signatures ADD COLUMN later text');
        await driver.query("DELETE FROM prisma_signatures WHERE space = '_prisma'");

        const result = await server.applyPrismaSpace(driver);

        expect(result.ok && result.value.outcome).toBe('applied');
      });
    });

    it("runs on a release candidate's database whose view only names a longer name containing the table's", async () => {
      await withDatabase(async (driver) => {
        await createReleaseCandidateTables(driver);
        await driver.query('CREATE TABLE my_prisma_marker_log (id int)');
        await driver.query(
          'CREATE VIEW my_prisma_marker_view AS SELECT id FROM my_prisma_marker_log',
        );

        const result = await server.applyPrismaSpace(driver);

        expect(result.ok && result.value.outcome).toBe('applied');
      });
    });

    it("leaves Prisma 7's _prisma_migrations and a project's own table of another letter case alone", async () => {
      await withDatabase(async (driver) => {
        await driver.query('CREATE TABLE _prisma_migrations (id varchar(36) PRIMARY KEY)');
        await driver.query("INSERT INTO _prisma_migrations VALUES ('prisma-7')");
        const caseSensitive =
          (await rows(driver, 'SELECT @@lower_case_table_names AS value'))[0]?.['value'] === '0';
        if (caseSensitive) await driver.query('CREATE TABLE PRISMA_CONFIG (owner text)');

        const result = await server.applyPrismaSpace(driver);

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

    describe('stops, changing nothing,', () => {
      it.each([
        [
          "on a project's own table named prisma_config",
          ['CREATE TABLE prisma_config (owner text)'],
          'Table "prisma_config" has column `owner`, which Prisma did not create and does not keep.',
          [{ kind: 'table column', name: '`prisma_config`.`owner`' }],
        ],
        [
          'on a view named prisma_ledger',
          ['CREATE TABLE source (id int)', 'CREATE VIEW prisma_ledger AS SELECT id FROM source'],
          'Table "prisma_ledger" cannot be created while view `prisma_ledger` has its name.',
          [{ kind: 'view', name: '`prisma_ledger`' }],
        ],
      ] as const)('%s, naming it', async (_name, statements, message, blockingObjects) => {
        await withDatabase(async (driver) => {
          for (const statement of statements) await driver.query(statement);

          const { failure, unchanged } = await stopsChangingNothing(driver);

          expect({
            code: failure?.code,
            message: failure?.message,
            blockingObjects: failure?.meta['blockingObjects'],
            unchanged,
          }).toEqual({
            code: 'MIGRATION.PRECHECK_FAILED',
            message,
            blockingObjects,
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'foreign key',
          'CREATE TABLE parent (id int PRIMARY KEY)',
          'CREATE TABLE child (parent_id int, CONSTRAINT prisma_config_single_row FOREIGN KEY (parent_id) REFERENCES parent (id))',
        ],
        [
          'unique key',
          'CREATE TABLE parent (id int PRIMARY KEY)',
          'CREATE TABLE child (code int, CONSTRAINT prisma_config_single_row UNIQUE (code))',
        ],
      ])(
        "does not stop on another table's %s named prisma_config_single_row, whose name a check constraint may share",
        async (_kind, ...statements) => {
          await withDatabase(async (driver) => {
            for (const statement of statements) await driver.query(statement);

            const result = await server.applyPrismaSpace(driver);

            expect(result.ok && result.value.outcome).toBe('applied');
          });
        },
      );

      it("on another table's check constraint named prisma_config_single_row on MySQL, which keeps constraint names for the whole database, naming the table, and runs on MariaDB, which keeps them per table", async () => {
        await withDatabase(async (driver) => {
          await driver.query(
            'CREATE TABLE settings (id int, CONSTRAINT prisma_config_single_row CHECK (id = 1))',
          );
          const mariadb = /mariadb/i.test(
            String((await rows(driver, 'SELECT VERSION() AS version'))[0]?.['version']),
          );

          const { failure, unchanged } = await stopsChangingNothing(driver);

          expect({
            code: failure?.code,
            message: failure?.message,
            blockingObjects: failure?.meta['blockingObjects'],
            unchanged,
          }).toEqual(
            mariadb
              ? {
                  code: undefined,
                  message: undefined,
                  blockingObjects: undefined,
                  unchanged: false,
                }
              : {
                  code: 'MIGRATION.PRECHECK_FAILED',
                  message:
                    'Table "prisma_config" cannot be created while table `settings` has a check constraint named `prisma_config_single_row`.',
                  blockingObjects: [{ kind: 'table', name: '`settings`' }],
                  unchanged: true,
                },
          );
        });
      });

      it("on a project's own prisma_config with another column after a first run that stopped once it created prisma_signatures, which vouches for no other table", async () => {
        await withDatabase(async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query(
            'CREATE TABLE prisma_config (id int NOT NULL PRIMARY KEY, policies text NOT NULL, note text)',
          );
          await runFirstMigrationUntil(driver, [['_prisma.create-table.prisma_signatures', 1]]);

          const { failure, unchanged } = await stopsChangingNothing(driver);

          expect({ code: failure?.code, message: failure?.message, unchanged }).toEqual({
            code: 'MIGRATION.PRECHECK_FAILED',
            message:
              'Table "prisma_config" has column `note`, which Prisma did not create and does not keep.',
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'without id as its primary key',
          'CREATE TABLE prisma_config (id int NOT NULL, policies text NOT NULL, CONSTRAINT prisma_config_single_row CHECK (id = 1))',
        ],
        [
          'without its check constraint',
          'CREATE TABLE prisma_config (id int NOT NULL PRIMARY KEY, policies text NOT NULL)',
        ],
      ])(
        "on a project's own prisma_config of Prisma's columns %s, which keep it to one row",
        async (_name, statement) => {
          await withDatabase(async (driver) => {
            await driver.query(statement);

            const { failure, unchanged } = await stopsChangingNothing(driver);

            expect({
              code: failure?.code,
              operationId: (failure?.meta['failedCheck'] as { operationId?: string } | undefined)
                ?.operationId,
              unchanged,
            }).toEqual({
              code: 'MIGRATION.PRECHECK_FAILED',
              operationId: '_prisma.check-tables-are-prisma-tables',
              unchanged: true,
            });
          });
        },
      );

      it("on a view in another database over a release candidate's table, naming it", async () => {
        await withMysqlDatabase(async ({ url, name }) => {
          const driver = await server.controlDriver.create(url);
          const other = `${name}_other`;
          try {
            await createReleaseCandidateTables(driver);
            await driver.query(`CREATE DATABASE \`${other}\``);
            await driver.query(
              `CREATE VIEW \`${other}\`.marker_view AS SELECT space FROM \`${name}\`._prisma_marker`,
            );

            const { failure, unchanged } = await stopsChangingNothing(driver);

            expect({ message: failure?.message, unchanged }).toEqual({
              message: `Table "_prisma_marker" cannot be dropped while view \`${other}.marker_view\` depends on it.`,
              unchanged: true,
            });
          } finally {
            try {
              await driver.query(`DROP DATABASE IF EXISTS \`${other}\``);
            } finally {
              await driver.close();
            }
          }
        }, server.urlVariable);
      });

      it('on a prisma_config a later release of Prisma 8 widened, while nothing records that the move finished', async () => {
        await withDatabase(async (driver) => {
          (await server.applyPrismaSpace(driver)).assertOk();
          await driver.query('ALTER TABLE prisma_config ADD COLUMN later text');
          await driver.query("DELETE FROM prisma_signatures WHERE space = '_prisma'");

          const { failure } = await stopsChangingNothing(driver);

          expect(failure?.message).toBe(
            'Table "prisma_config" has column `later`, which Prisma did not create and does not keep.',
          );
        });
      });

      it("on a project's own table named prisma_ledger whose columns have Prisma's names but other types", async () => {
        await withDatabase(async (driver) => {
          await driver.query(
            'CREATE TABLE prisma_ledger (id int PRIMARY KEY, created_at datetime(3) NOT NULL, space varchar(191) NOT NULL, migration_name text NOT NULL, migration_hash varchar(191) NOT NULL, origin_core_hash varchar(191), origin_profile_hash varchar(191), destination_core_hash varchar(191) NOT NULL, destination_profile_hash varchar(191), operations longtext NOT NULL)',
          );

          const { failure, unchanged } = await stopsChangingNothing(driver);

          expect({
            code: failure?.code,
            check: failure?.meta['failedCheck'],
            unchanged,
          }).toMatchObject({
            code: 'MIGRATION.PRECHECK_FAILED',
            check: {
              operationId: '_prisma.check-columns.prisma_ledger',
              description: expect.stringContaining(
                'must have column "id" of type bigint, NOT NULL',
              ),
            },
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'a column a project added',
          'ALTER TABLE _prisma_marker ADD COLUMN note text',
          'Table "_prisma_marker" has column `note`, which Prisma did not create and does not keep.',
        ],
        [
          'a generated column a project added',
          'ALTER TABLE _prisma_ledger ADD COLUMN size int AS (LENGTH(operations)) VIRTUAL',
          'Table "_prisma_ledger" has column `size`, which Prisma did not create and does not keep.',
        ],
        [
          'a view over it',
          'CREATE VIEW marker_view AS SELECT space FROM _prisma_marker',
          'Table "_prisma_marker" cannot be dropped while view `marker_view` depends on it.',
        ],
        [
          'a check constraint on it',
          "ALTER TABLE _prisma_marker ADD CONSTRAINT marker_space_check CHECK (space <> '')",
          'Table "_prisma_marker" cannot be dropped while it has check constraint `marker_space_check`, which would be lost with it.',
        ],
        [
          'a trigger on it',
          'CREATE TRIGGER ledger_audit BEFORE INSERT ON _prisma_ledger FOR EACH ROW SET NEW.space = NEW.space',
          'Table "_prisma_ledger" cannot be dropped while trigger `ledger_audit` depends on it.',
        ],
        [
          'a scheduled event that names it',
          'CREATE EVENT marker_touch ON SCHEDULE EVERY 1 DAY DO UPDATE _prisma_marker SET meta = meta',
          'Table "_prisma_marker" cannot be dropped while event `marker_touch` depends on it.',
        ],
        [
          "another table's foreign key to it",
          'CREATE TABLE ledger_note (ledger_id bigint, CONSTRAINT ledger_note_fk FOREIGN KEY (ledger_id) REFERENCES _prisma_ledger (id))',
          'Table "_prisma_ledger" cannot be dropped while table `ledger_note` depends on it.',
        ],
      ])("on a release candidate's table with %s, naming it", async (_name, statement, message) => {
        await withDatabase(async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query(statement);

          const { failure, unchanged } = await stopsChangingNothing(driver);

          expect({ code: failure?.code, message: failure?.message, unchanged }).toEqual({
            code: 'MIGRATION.PRECHECK_FAILED',
            message,
            unchanged: true,
          });
        });
      });

      it("names what depends on each of the release candidates' tables in one run", async () => {
        await withDatabase(async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query('CREATE VIEW marker_view AS SELECT space FROM _prisma_marker');
          await driver.query(
            'CREATE TRIGGER ledger_audit BEFORE INSERT ON _prisma_ledger FOR EACH ROW SET NEW.space = NEW.space',
          );

          const { failure, unchanged } = await stopsChangingNothing(driver);

          expect({
            message: failure?.message,
            blockingObjects: failure?.meta['blockingObjects'],
            unchanged,
          }).toEqual({
            message:
              'Table "_prisma_marker" cannot be dropped while view `marker_view` depends on it, and table "_prisma_ledger" cannot be dropped while trigger `ledger_audit` depends on it.',
            blockingObjects: [
              { kind: 'view', name: '`marker_view`' },
              { kind: 'trigger', name: '`ledger_audit`' },
            ],
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'a _prisma_marker in another form',
          'ALTER TABLE _prisma_marker MODIFY COLUMN meta varchar(191) NOT NULL',
          '_prisma.check-release-candidate-columns._prisma_marker',
        ],
        [
          'a _prisma_ledger whose primary key is id with another column',
          'ALTER TABLE _prisma_ledger DROP PRIMARY KEY, ADD PRIMARY KEY (id, space)',
          '_prisma.check-release-candidate-tables',
        ],
      ])('on %s', async (_name, statement, operationId) => {
        await withDatabase(async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query(statement);

          const { failure, unchanged } = await stopsChangingNothing(driver);

          expect({
            code: failure?.code,
            operationId: (failure?.meta['failedCheck'] as { operationId?: string } | undefined)
              ?.operationId,
            unchanged,
          }).toEqual({ code: 'MIGRATION.PRECHECK_FAILED', operationId, unchanged: true });
        });
      });
    });
  });
}
