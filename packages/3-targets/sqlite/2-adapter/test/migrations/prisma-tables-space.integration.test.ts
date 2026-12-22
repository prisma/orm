import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import { timeouts } from '@repo/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestSqliteControlAdapter } from '../helpers/test-control-adapter';
import { releaseCandidatePrismaTables } from './fixtures/release-candidate-prisma-tables';
import {
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  sqliteTargetDescriptor,
  type TestDatabase,
} from './fixtures/runner-fixtures';

const contractSpace = sqliteTargetDescriptor.contractSpace!;
const headHash = contractSpace.headRef.hash;
const firstMigration = contractSpace.migrations[0]!;
const releaseCandidateContractHash =
  '9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507';

const migrateOnly = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-with-consent',
  },
};

const RC_15_DEFAULT = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const RC_14_DEFAULT = "datetime('now')";

describe("applying the SQLite target's _prisma contract space", {
  timeout: timeouts.databaseOperation,
}, () => {
  let testDb: TestDatabase;

  afterEach(() => {
    testDb?.cleanup();
  });

  async function emptyDatabase(): Promise<TestDatabase['driver']> {
    testDb = await createTestDatabase({ prismaTables: false });
    return testDb.driver;
  }

  function apply(driver: TestDatabase['driver']) {
    return applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace,
      driver,
      familyInstance,
      migrations: sqliteTargetDescriptor.migrations,
      frameworkComponents,
    });
  }

  function tables(driver: TestDatabase['driver']): readonly unknown[] {
    return driver.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => row['name']);
  }

  function rows(driver: TestDatabase['driver'], sql: string): readonly unknown[] {
    return driver.db.prepare(sql).all();
  }

  function contents(driver: TestDatabase['driver']) {
    return {
      tables: tables(driver),
      signatures: rows(
        driver,
        'SELECT space, core_hash, profile_hash, invariants, signed_at FROM prisma_signatures ORDER BY space',
      ),
      config: rows(driver, 'SELECT id, policies FROM prisma_config'),
      ledger: rows(
        driver,
        'SELECT id, created_at, space, migration_name, migration_hash, origin_core_hash, origin_profile_hash, destination_core_hash, destination_profile_hash, operations FROM prisma_ledger ORDER BY id',
      ),
    };
  }

  /** The release candidates' tables, as a database they signed and migrated: the application's row with its policies, an extension's row, and a ledger row for each. */
  function createReleaseCandidateTables(
    driver: TestDatabase['driver'],
    updatedAtDefault: typeof RC_14_DEFAULT | typeof RC_15_DEFAULT,
    appMeta: string = JSON.stringify({ policies: migrateOnly }),
  ): void {
    for (const statement of releaseCandidatePrismaTables(updatedAtDefault)) {
      driver.db.exec(statement);
    }
    driver.db
      .prepare(
        'INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash", "meta", "invariants") VALUES (?, ?, ?, ?, ?)',
      )
      .run('app', 'app-core', 'app-profile', appMeta, '["app-inv"]');
    driver.db
      .prepare(
        'INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash") VALUES (?, ?, ?)',
      )
      .run('ext', 'ext-core', 'ext-profile');
    const ledger = driver.db.prepare(
      'INSERT INTO "_prisma_ledger" ("space", "migration_name", "migration_hash", "origin_core_hash", "destination_core_hash", "operations") VALUES (?, ?, ?, ?, ?, ?)',
    );
    ledger.run('ext', '001_ext', 'ext-mig', null, 'ext-core', '[]');
    ledger.run('app', '001_app', 'app-mig', null, 'app-core', '[{"id":"op"}]');
  }

  it('creates prisma_signatures, prisma_config and prisma_ledger and its own rows on a fresh database', async () => {
    const driver = await emptyDatabase();

    const result = await apply(driver);

    expect(result.ok && result.value.outcome).toBe('applied');
    expect({
      tables: tables(driver),
      signatures: rows(driver, 'SELECT space, core_hash, invariants FROM prisma_signatures'),
      config: rows(driver, 'SELECT policies FROM prisma_config'),
      ledger: rows(driver, 'SELECT space, migration_name FROM prisma_ledger'),
    }).toEqual({
      tables: ['prisma_config', 'prisma_ledger', 'prisma_signatures'],
      signatures: [{ space: '_prisma', core_hash: headHash, invariants: '[]' }],
      config: [],
      ledger: [{ space: '_prisma', migration_name: firstMigration.dirName }],
    });
  });

  it('brings a database at the contract 8.0.0-rc.26 to rc.28 left it at to its head, without running the first migration again', async () => {
    const driver = await emptyDatabase();
    (await apply(driver)).assertOk();
    driver.db
      .prepare("UPDATE prisma_signatures SET core_hash = ? WHERE space = '_prisma'")
      .run(releaseCandidateContractHash);
    driver.db
      .prepare("UPDATE prisma_ledger SET destination_core_hash = ? WHERE space = '_prisma'")
      .run(releaseCandidateContractHash);

    const result = await apply(driver);

    expect({
      outcome: result.ok && result.value.outcome,
      signatures: rows(driver, "SELECT core_hash FROM prisma_signatures WHERE space = '_prisma'"),
      ledger: rows(
        driver,
        "SELECT migration_name, origin_core_hash, destination_core_hash FROM prisma_ledger WHERE space = '_prisma' ORDER BY id",
      ),
    }).toEqual({
      outcome: 'applied',
      signatures: [{ core_hash: headHash }],
      ledger: [
        {
          migration_name: firstMigration.dirName,
          origin_core_hash: 'empty',
          destination_core_hash: releaseCandidateContractHash,
        },
        {
          migration_name: '20261214T1419_rename_unbound_namespace',
          origin_core_hash: releaseCandidateContractHash,
          destination_core_hash: headHash,
        },
      ],
    });
  });

  it('changes nothing when it runs again', async () => {
    const driver = await emptyDatabase();
    (await apply(driver)).assertOk();
    const before = contents(driver);

    const again = await apply(driver);

    expect({ outcome: again.ok && again.value.outcome, contents: contents(driver) }).toEqual({
      outcome: 'atHead',
      contents: before,
    });
  });

  it.each([
    ['8.0.0-rc.15 and later', RC_15_DEFAULT],
    ['8.0.0-rc.14 and earlier', RC_14_DEFAULT],
  ] as const)(
    'moves the rows of a database a release candidate set up (%s) into the new tables and drops the old ones',
    async (_release, updatedAtDefault) => {
      const driver = await emptyDatabase();
      createReleaseCandidateTables(driver, updatedAtDefault);
      const ledgerBefore = rows(
        driver,
        'SELECT id, created_at, space, migration_name, migration_hash, origin_core_hash, origin_profile_hash, destination_core_hash, destination_profile_hash, operations FROM "_prisma_ledger" ORDER BY id',
      );

      const result = await apply(driver);

      expect(result.ok && result.value.outcome).toBe('applied');
      const after = contents(driver);
      expect({
        tables: after.tables,
        signatures: after.signatures.map((row) => ({
          ...(row as Record<string, unknown>),
          signed_at: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(
            String((row as Record<string, unknown>)['signed_at']),
          ),
        })),
        config: after.config,
        ledger: after.ledger.slice(0, -1),
        ownLedger: after.ledger
          .slice(-1)
          .map((row) => [
            (row as Record<string, unknown>)['space'],
            (row as Record<string, unknown>)['migration_name'],
          ]),
      }).toEqual({
        tables: ['prisma_config', 'prisma_ledger', 'prisma_signatures'],
        signatures: [
          {
            space: '_prisma',
            core_hash: headHash,
            profile_hash: expect.any(String),
            invariants: '[]',
            signed_at: true,
          },
          {
            space: 'app',
            core_hash: 'app-core',
            profile_hash: 'app-profile',
            invariants: '["app-inv"]',
            signed_at: true,
          },
          {
            space: 'ext',
            core_hash: 'ext-core',
            profile_hash: 'ext-profile',
            invariants: '[]',
            signed_at: true,
          },
        ],
        config: [{ id: 1, policies: JSON.stringify(migrateOnly) }],
        ledger: ledgerBefore,
        ownLedger: [['_prisma', firstMigration.dirName]],
      });
      await expect(familyInstance.readDatabaseConfig({ driver })).resolves.toEqual({
        policies: migrateOnly,
      });
    },
  );

  it('changes nothing when it runs again on a database it brought up to date', async () => {
    const driver = await emptyDatabase();
    createReleaseCandidateTables(driver, RC_15_DEFAULT);
    (await apply(driver)).assertOk();
    const before = contents(driver);

    const again = await apply(driver);

    expect({ outcome: again.ok && again.value.outcome, contents: contents(driver) }).toEqual({
      outcome: 'atHead',
      contents: before,
    });
  });

  /** Every record but the `_prisma` space's own, which a run of the first migration writes. */
  function recordsOtherThanPrismaContractSpace(driver: TestDatabase['driver']) {
    return {
      tables: tables(driver),
      signatures: rows(
        driver,
        "SELECT space, core_hash, profile_hash, invariants, signed_at FROM prisma_signatures WHERE space <> '_prisma' ORDER BY space",
      ),
      config: rows(driver, 'SELECT id, policies FROM prisma_config'),
      ledger: rows(
        driver,
        "SELECT id, created_at, space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations FROM prisma_ledger WHERE space <> '_prisma' ORDER BY id",
      ),
    };
  }

  it('changes no record when the first migration itself runs again on a database it brought up to date', async () => {
    const driver = await emptyDatabase();
    createReleaseCandidateTables(driver, RC_15_DEFAULT);
    (await apply(driver)).assertOk();
    const before = recordsOtherThanPrismaContractSpace(driver);
    driver.db.exec("DELETE FROM prisma_signatures WHERE space = '_prisma'");

    const again = await apply(driver);

    expect({
      outcome: again.ok && again.value.outcome,
      records: recordsOtherThanPrismaContractSpace(driver),
      prismaContractSpace: rows(
        driver,
        "SELECT core_hash FROM prisma_signatures WHERE space = '_prisma'",
      ),
    }).toEqual({
      outcome: 'applied',
      records: before,
      prismaContractSpace: [{ core_hash: headHash }],
    });
  });

  it("runs on tables a later release of Prisma 8 widened, taking them as Prisma's", async () => {
    const driver = await emptyDatabase();
    (await apply(driver)).assertOk();
    driver.db.exec('ALTER TABLE "prisma_signatures" ADD COLUMN "later" TEXT');
    driver.db.exec('ALTER TABLE "prisma_config" ADD COLUMN "later" TEXT');
    driver.db.exec("DELETE FROM prisma_signatures WHERE space = '_prisma'");

    const again = await apply(driver);

    expect(again.ok && again.value.outcome).toBe('applied');
  });

  it("records no policies when the application's row records none", async () => {
    const driver = await emptyDatabase();
    createReleaseCandidateTables(driver, RC_15_DEFAULT, '{}');

    (await apply(driver)).assertOk();

    expect(rows(driver, 'SELECT policies FROM prisma_config')).toEqual([]);
  });

  it('copies a meta that is not JSON as the policies, so they read as unreadable instead of as the defaults', async () => {
    const driver = await emptyDatabase();
    createReleaseCandidateTables(driver, RC_15_DEFAULT, 'not json');

    (await apply(driver)).assertOk();

    expect(rows(driver, 'SELECT policies FROM prisma_config')).toEqual([{ policies: 'not json' }]);
  });

  it('copies policies stored as JSON null as they are', async () => {
    const driver = await emptyDatabase();
    createReleaseCandidateTables(driver, RC_15_DEFAULT, '{"policies":null}');

    (await apply(driver)).assertOk();

    expect(rows(driver, 'SELECT policies FROM prisma_config')).toEqual([{ policies: 'null' }]);
  });

  it.each([
    [
      'a view whose name contains the name of a release candidate table',
      'CREATE VIEW "my_prisma_marker_view" AS SELECT 1 AS "x"',
    ],
    [
      'a view that names _prisma_marker, which does not exist',
      'CREATE VIEW "v" AS SELECT 1 AS "x" WHERE \'_prisma_marker\' IS NOT NULL',
    ],
  ])('runs on a database with %s', async (_case, view) => {
    const driver = await emptyDatabase();
    driver.db.exec(view);

    expect((await apply(driver)).ok).toBe(true);
  });

  it('runs on a release candidate database whose views only contain the name of its tables inside a longer one', async () => {
    const driver = await emptyDatabase();
    createReleaseCandidateTables(driver, RC_15_DEFAULT);
    driver.db.exec('CREATE TABLE "my_prisma_marker_notes" ("id" INTEGER PRIMARY KEY)');
    driver.db.exec('CREATE VIEW "notes" AS SELECT "id" FROM "my_prisma_marker_notes"');

    expect((await apply(driver)).ok).toBe(true);
  });

  it("adopts a table PRISMA_LEDGER of Prisma's columns, whose name SQLite takes as prisma_ledger", async () => {
    const driver = await emptyDatabase();
    driver.db.exec(
      `CREATE TABLE "PRISMA_LEDGER" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), "space" TEXT NOT NULL, "migration_name" TEXT NOT NULL, "migration_hash" TEXT NOT NULL, "origin_core_hash" TEXT, "origin_profile_hash" TEXT, "destination_core_hash" TEXT NOT NULL, "destination_profile_hash" TEXT, "operations" TEXT NOT NULL)`,
    );

    expect((await apply(driver)).ok).toBe(true);
    expect(Object.keys((await createTestSqliteControlAdapter().introspect(driver)).tables)).toEqual(
      [],
    );
  });

  it('runs on a database with a trigger named prisma_config, since SQLite keeps trigger names apart from table names', async () => {
    const driver = await emptyDatabase();
    driver.db.exec(
      'CREATE TABLE "notes" ("x" TEXT); CREATE TRIGGER "prisma_config" AFTER INSERT ON "notes" BEGIN SELECT 1; END',
    );

    expect((await apply(driver)).ok).toBe(true);
  });

  it("leaves Prisma 7's _prisma_migrations alone", async () => {
    const driver = await emptyDatabase();
    driver.db.exec('CREATE TABLE "_prisma_migrations" ("id" TEXT PRIMARY KEY, "checksum" TEXT)');
    driver.db.exec(`INSERT INTO "_prisma_migrations" VALUES ('m1', 'abc')`);

    (await apply(driver)).assertOk();

    expect(rows(driver, 'SELECT * FROM "_prisma_migrations"')).toEqual([
      { id: 'm1', checksum: 'abc' },
    ]);
  });

  describe('stops, changing nothing', () => {
    async function expectStopped(
      driver: TestDatabase['driver'],
      description: string,
    ): Promise<void> {
      const before = {
        tables: tables(driver),
        schema: rows(driver, 'SELECT sql FROM sqlite_master'),
      };

      const result = await apply(driver);

      expect({
        failure: result.ok ? undefined : result.failure,
        tables: tables(driver),
        schema: rows(driver, 'SELECT sql FROM sqlite_master'),
      }).toEqual({
        failure: expect.objectContaining({
          code: 'MIGRATION.PRECHECK_FAILED',
          message: expect.stringContaining(description),
        }),
        ...before,
      });
    }

    /** A stop that names, as PostgreSQL's do, each object in the database that keeps the first migration from running. */
    async function expectStoppedNaming(
      driver: TestDatabase['driver'],
      expected: {
        readonly message: string;
        readonly why: string;
        readonly blockingObjects: readonly { readonly kind: string; readonly name: string }[];
      },
    ): Promise<void> {
      const before = rows(driver, 'SELECT sql FROM sqlite_master');

      const result = await apply(driver);

      expect({
        failure: result.ok ? undefined : result.failure,
        schema: rows(driver, 'SELECT sql FROM sqlite_master'),
      }).toEqual({
        failure: expect.objectContaining({
          code: 'MIGRATION.PRECHECK_FAILED',
          message: expected.message,
          why: expect.stringContaining(expected.why),
          meta: expect.objectContaining({ blockingObjects: expected.blockingObjects }),
        }),
        schema: before,
      });
    }

    it("on a project's own table named prisma_config", async () => {
      const driver = await emptyDatabase();
      driver.db.exec('CREATE TABLE "prisma_config" ("id" INTEGER PRIMARY KEY, "theme" TEXT)');

      await expectStoppedNaming(driver, {
        message:
          'Table "prisma_config" has column theme, which Prisma did not create and does not keep.',
        why: 'Table "prisma_config" must have no columns but Prisma\'s, "id", "policies", because Prisma keeps its own records in a table of this name',
        blockingObjects: [{ kind: 'table column', name: 'prisma_config.theme' }],
      });
    });

    it("on a project's own table named prisma_ledger whose columns have Prisma's names but other types", async () => {
      const driver = await emptyDatabase();
      driver.db.exec(
        'CREATE TABLE "prisma_ledger" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "created_at" INTEGER NOT NULL, "space" TEXT NOT NULL, "migration_name" TEXT NOT NULL, "migration_hash" TEXT NOT NULL, "origin_core_hash" TEXT, "origin_profile_hash" TEXT, "destination_core_hash" TEXT NOT NULL, "destination_profile_hash" TEXT, "operations" TEXT NOT NULL)',
      );

      await expectStopped(
        driver,
        'Table "prisma_ledger" must have column "created_at" of type TEXT, NOT NULL',
      );
    });

    it("on a release candidate's _prisma_marker that a project added a column to", async () => {
      const driver = await emptyDatabase();
      createReleaseCandidateTables(driver, RC_15_DEFAULT);
      driver.db.exec('ALTER TABLE "_prisma_marker" ADD COLUMN "note" TEXT');

      await expectStoppedNaming(driver, {
        message:
          'Table "_prisma_marker" has column note, which Prisma did not create and does not keep.',
        why: 'Table "_prisma_marker", which the release candidates of Prisma 8 created, must have no columns but theirs',
        blockingObjects: [{ kind: 'table column', name: '_prisma_marker.note' }],
      });
    });

    it('on a _prisma_marker in another form', async () => {
      const driver = await emptyDatabase();
      driver.db.exec(
        'CREATE TABLE "_prisma_marker" ("space" TEXT NOT NULL PRIMARY KEY, "hash" TEXT)',
      );

      await expectStopped(
        driver,
        'Table "_prisma_marker", which the release candidates of Prisma 8 created, must have column "core_hash"',
      );
    });

    it('on a view over _prisma_marker', async () => {
      const driver = await emptyDatabase();
      createReleaseCandidateTables(driver, RC_15_DEFAULT);
      driver.db.exec('CREATE VIEW "signed" AS SELECT "space" FROM "_prisma_marker"');
      driver.db.exec('CREATE TRIGGER "audit" AFTER UPDATE ON "_prisma_marker" BEGIN SELECT 1; END');

      await expectStoppedNaming(driver, {
        message:
          'Table "_prisma_marker" cannot be dropped while trigger audit and view signed depend on it.',
        why: 'No view, trigger or foreign key of another table may name table "_prisma_marker"',
        blockingObjects: [
          { kind: 'trigger', name: 'audit' },
          { kind: 'view', name: 'signed' },
        ],
      });
    });

    it("on a release candidate's _prisma_ledger that a project added a column to", async () => {
      const driver = await emptyDatabase();
      createReleaseCandidateTables(driver, RC_15_DEFAULT);
      driver.db.exec('ALTER TABLE "_prisma_ledger" ADD COLUMN "note" TEXT');

      await expectStoppedNaming(driver, {
        message:
          'Table "_prisma_ledger" has column note, which Prisma did not create and does not keep.',
        why: 'Table "_prisma_ledger", which the release candidates of Prisma 8 created, must have no columns but theirs',
        blockingObjects: [{ kind: 'table column', name: '_prisma_ledger.note' }],
      });
    });

    it("on a project's own table named prisma_signatures", async () => {
      const driver = await emptyDatabase();
      driver.db.exec('CREATE TABLE "prisma_signatures" ("id" INTEGER PRIMARY KEY, "name" TEXT)');

      await expectStoppedNaming(driver, {
        message:
          'Table "prisma_signatures" has columns id and name, which Prisma did not create and does not keep.',
        why: 'If no model maps to the table, rename it with ALTER TABLE "prisma_signatures" RENAME TO <other name>, change the code that names it, then run the command again. If a model maps to it, do not rename it by hand',
        blockingObjects: [
          { kind: 'table column', name: 'prisma_signatures.id' },
          { kind: 'table column', name: 'prisma_signatures.name' },
        ],
      });
    });

    it("on a project's own table PRISMA_CONFIG, whose name SQLite takes as prisma_config", async () => {
      const driver = await emptyDatabase();
      driver.db.exec('CREATE TABLE "PRISMA_CONFIG" ("id" INTEGER PRIMARY KEY, "theme" TEXT)');

      await expectStoppedNaming(driver, {
        message:
          'Table "PRISMA_CONFIG" has column theme, which Prisma did not create and does not keep.',
        why: 'Table "prisma_config" must have no columns but Prisma\'s',
        blockingObjects: [{ kind: 'table column', name: 'PRISMA_CONFIG.theme' }],
      });
    });

    it.each([
      [
        'an index named prisma_config',
        'CREATE TABLE "notes" ("x" TEXT); CREATE INDEX "prisma_config" ON "notes" ("x")',
        'Table "prisma_config" cannot be created while index prisma_config has its name.',
        { kind: 'index', name: 'prisma_config' },
      ],
      [
        'a view named PRISMA_LEDGER',
        'CREATE VIEW "PRISMA_LEDGER" AS SELECT 1 AS "x"',
        'Table "prisma_ledger" cannot be created while view PRISMA_LEDGER has its name.',
        { kind: 'view', name: 'PRISMA_LEDGER' },
      ],
    ])('on %s', async (_case, statements, message, blockingObject) => {
      const driver = await emptyDatabase();
      driver.db.exec(statements);

      await expectStoppedNaming(driver, {
        message,
        why: 'must not be the name of an index or a view',
        blockingObjects: [blockingObject],
      });
    });

    it("on a release candidate's _prisma_marker that a project added a generated column to", async () => {
      const driver = await emptyDatabase();
      createReleaseCandidateTables(driver, RC_15_DEFAULT);
      driver.db.exec(
        `ALTER TABLE "_prisma_marker" ADD COLUMN "label" TEXT GENERATED ALWAYS AS ("space" || '-label') VIRTUAL`,
      );

      await expectStoppedNaming(driver, {
        message:
          'Table "_prisma_marker" has column label, which Prisma did not create and does not keep.',
        why: 'Table "_prisma_marker", which the release candidates of Prisma 8 created, must have no columns but theirs',
        blockingObjects: [{ kind: 'table column', name: '_prisma_marker.label' }],
      });
    });

    it('on a _prisma_ledger whose id is INTEGER PRIMARY KEY DESC, which is not the rowid and may hold NULL', async () => {
      const driver = await emptyDatabase();
      driver.db.exec(
        `CREATE TABLE "_prisma_ledger" ("id" INTEGER PRIMARY KEY DESC, "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), "space" TEXT NOT NULL, "migration_name" TEXT NOT NULL, "migration_hash" TEXT NOT NULL, "origin_core_hash" TEXT, "origin_profile_hash" TEXT, "destination_core_hash" TEXT NOT NULL, "destination_profile_hash" TEXT, "contract_json_before" TEXT, "contract_json_after" TEXT, "operations" TEXT NOT NULL)`,
      );

      await expectStopped(
        driver,
        'Table "_prisma_ledger", which the release candidates of Prisma 8 created, must have column "id" as its primary key',
      );
    });

    it('on a project table whose foreign key references _prisma_ledger', async () => {
      const driver = await emptyDatabase();
      createReleaseCandidateTables(driver, RC_15_DEFAULT);
      driver.db.exec(
        'CREATE TABLE "deploys" ("id" INTEGER PRIMARY KEY, "ledger_id" INTEGER REFERENCES "_prisma_ledger" ("id"))',
      );

      await expectStoppedNaming(driver, {
        message: 'Table "_prisma_ledger" cannot be dropped while table deploys depends on it.',
        why: 'No view, trigger or foreign key of another table may name table "_prisma_ledger"',
        blockingObjects: [{ kind: 'table', name: 'deploys' }],
      });
    });

    it('on a _prisma_ledger whose primary key is id with another column', async () => {
      const driver = await emptyDatabase();
      driver.db.exec(
        `CREATE TABLE "_prisma_ledger" ("id" INTEGER, "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), "space" TEXT NOT NULL, "migration_name" TEXT NOT NULL, "migration_hash" TEXT NOT NULL, "origin_core_hash" TEXT, "origin_profile_hash" TEXT, "destination_core_hash" TEXT NOT NULL, "destination_profile_hash" TEXT, "contract_json_before" TEXT, "contract_json_after" TEXT, "operations" TEXT NOT NULL, PRIMARY KEY ("id", "space"))`,
      );

      await expectStopped(
        driver,
        'Table "_prisma_ledger", which the release candidates of Prisma 8 created, must have column "id" as its primary key',
      );
    });

    it('on a _prisma_ledger whose id is not its primary key, whose ids the copy would not keep', async () => {
      const driver = await emptyDatabase();
      driver.db.exec(
        `CREATE TABLE "_prisma_ledger" ("id" INTEGER, "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), "space" TEXT NOT NULL, "migration_name" TEXT NOT NULL, "migration_hash" TEXT NOT NULL, "origin_core_hash" TEXT, "origin_profile_hash" TEXT, "destination_core_hash" TEXT NOT NULL, "destination_profile_hash" TEXT, "contract_json_before" TEXT, "contract_json_after" TEXT, "operations" TEXT NOT NULL)`,
      );

      await expectStopped(
        driver,
        'Table "_prisma_ledger", which the release candidates of Prisma 8 created, must have column "id" as its primary key',
      );
    });
  });
});
