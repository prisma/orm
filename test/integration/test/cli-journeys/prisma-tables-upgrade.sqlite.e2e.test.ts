/**
 * Prisma's own tables on SQLite, through the commands.
 *
 * A database a release candidate of Prisma 8 set up keeps Prisma's records in `_prisma_marker` and `_prisma_ledger`. Every command that changes a database moves them into `prisma_signatures`, `prisma_config` and `prisma_ledger` before it reads anything; a command that only reads says an earlier release wrote the tables and changes nothing. The release candidate's tables are built from the statements it ran, copied as text, and its rows as it would have written them after applying one migration.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { PRISMA_CONTRACT_SPACE_ID } from '@prisma/orm-framework/components/control';
import sqliteTargetDescriptor from '@prisma/orm-target-sqlite/target/control';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { releaseCandidatePrismaTables } from '../../../../packages/3-targets/sqlite/2-adapter/test/migrations/fixtures/release-candidate-prisma-tables';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  appMigrationsDir,
  EMPTY_CONTRACT_HASH,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationLog,
  runMigrationStatus,
  sqlitePslConfigFixture,
  timeouts,
} from '../utils/journey-test-helpers';

const PRISMA_TABLES_HEAD = sqliteTargetDescriptor.contractSpace!.headRef.hash;
const PRISMA_TABLES_MIGRATIONS = sqliteTargetDescriptor.contractSpace!.migrations;
const BROUGHT_UP_TO_DATE =
  'The records Prisma keeps for itself in this database were brought up to date.';

const BASE_PSL = `// use prisma-8

model User {
  id    Int    @id
  email String
}
`;

const ADDITIVE_PSL = BASE_PSL.replace('  email String\n', '  email String\n  name  String?\n');

const MIGRATE_ONLY = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-with-consent',
    accessWidening: 'access-widening-with-consent',
  },
};

type SqliteJourney = JourneyContext & { readonly dbPath: string };

interface WrittenMigration {
  readonly dirName: string;
  readonly from: string | null;
  readonly to: string;
  readonly migrationHash: string;
  readonly ops: readonly {
    readonly execute?: readonly { readonly sql: string; readonly params?: readonly unknown[] }[];
  }[];
}

function setupSqliteJourney(createTempDir: () => string): SqliteJourney {
  const testDir = createTempDir();
  const dbPath = join(testDir, 'journey.db');
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(sqlitePslConfigFixture, 'utf-8').replace('{{DB_PATH}}', () => dbPath);
  writeFileSync(configPath, config, 'utf-8');
  writeProjectManifest(testDir);
  return { testDir, configPath, outputDir: testDir, dbPath };
}

async function emitContract(ctx: JourneyContext, psl: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), psl, 'utf-8');
  const emit = await runContractEmit(ctx);
  expect(emit.exitCode, `emit: ${emit.stderr}`).toBe(0);
}

function readMigration(ctx: JourneyContext, dirName: string): WrittenMigration {
  const dir = join(appMigrationsDir(ctx), dirName);
  const metadata = JSON.parse(readFileSync(join(dir, 'migration.json'), 'utf-8'));
  return {
    dirName,
    from: metadata.from,
    to: metadata.to,
    migrationHash: metadata.migrationHash,
    ops: JSON.parse(readFileSync(join(dir, 'ops.json'), 'utf-8')),
  };
}

function withDatabase<T>(dbPath: string, read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath);
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/** The database a release candidate left after `db migrate` applied `migration`, with the policies it recorded. */
function buildReleaseCandidateDatabase(ctx: SqliteJourney, migration: WrittenMigration): void {
  const profileHash = JSON.parse(readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8'))
    .profileHash as string;
  withDatabase(ctx.dbPath, (db) => {
    for (const statement of releaseCandidatePrismaTables("strftime('%Y-%m-%dT%H:%M:%fZ','now')")) {
      db.exec(statement);
    }
    for (const operation of migration.ops) {
      for (const step of operation.execute ?? []) {
        db.prepare(step.sql).run(...((step.params ?? []) as (string | number | null)[]));
      }
    }
    db.prepare(
      `INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash", "meta") VALUES ('app', ?, ?, ?)`,
    ).run(migration.to, profileHash, JSON.stringify({ policies: MIGRATE_ONLY }));
    db.prepare(
      `INSERT INTO "_prisma_ledger" ("space", "migration_name", "migration_hash", "origin_core_hash", "destination_core_hash", "operations")
       VALUES ('app', ?, ?, ?, ?, ?)`,
    ).run(
      migration.dirName,
      migration.migrationHash,
      migration.from ?? EMPTY_CONTRACT_HASH,
      migration.to,
      JSON.stringify(migration.ops),
    );
  });
}

async function releaseCandidateProject(
  createTempDir: () => string,
): Promise<{ readonly ctx: SqliteJourney; readonly first: WrittenMigration }> {
  const ctx = setupSqliteJourney(createTempDir);
  await emitContract(ctx, BASE_PSL);
  expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode, 'plan').toBe(0);
  const first = readMigration(ctx, latestMigrationDirName(ctx));
  buildReleaseCandidateDatabase(ctx, first);
  return { ctx, first };
}

function state(dbPath: string) {
  return withDatabase(dbPath, (db) => ({
    tables: db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%prisma%' ORDER BY name",
      )
      .all()
      .map((row) => row['name']),
    policies: db
      .prepare('SELECT policies FROM prisma_config')
      .all()
      .map((row) => JSON.parse(String(row['policies']))),
    signatures: db.prepare('SELECT space, core_hash FROM prisma_signatures ORDER BY space').all(),
    ledger: db
      .prepare(
        'SELECT space, migration_name, origin_core_hash, destination_core_hash FROM prisma_ledger ORDER BY id',
      )
      .all(),
    userColumns: db
      .prepare(`SELECT name FROM pragma_table_info('User') ORDER BY name`)
      .all()
      .map((row) => row['name']),
  }));
}

const NEW_TABLES = ['prisma_config', 'prisma_ledger', 'prisma_signatures'];

withTempDir(({ createTempDir }) => {
  describe('db migrate on a SQLite database a release candidate set up', () => {
    it(
      'moves every row and the policies, applies the pending migration from where the database is, and changes nothing on a second run',
      async () => {
        const { ctx, first } = await releaseCandidateProject(createTempDir);
        await emitContract(ctx, ADDITIVE_PSL);
        const planned = await planMigrationAndSelfEmit(ctx, [
          '--name',
          'add-name',
          '--from',
          first.dirName,
        ]);
        expect(planned.exitCode, 'plan second').toBe(0);
        const second = readMigration(ctx, latestMigrationDirName(ctx));

        const migrate = await runMigrate(ctx);
        expect(migrate.exitCode, `db migrate: ${migrate.stderr}`).toBe(0);
        expect(migrate.stderr).toContain(BROUGHT_UP_TO_DATE);

        const expected = {
          tables: NEW_TABLES,
          policies: [MIGRATE_ONLY],
          signatures: [
            { space: PRISMA_CONTRACT_SPACE_ID, core_hash: PRISMA_TABLES_HEAD },
            { space: 'app', core_hash: second.to },
          ],
          ledger: [
            {
              space: 'app',
              migration_name: first.dirName,
              origin_core_hash: EMPTY_CONTRACT_HASH,
              destination_core_hash: first.to,
            },
            ...PRISMA_TABLES_MIGRATIONS.map(({ dirName, metadata }) => ({
              space: PRISMA_CONTRACT_SPACE_ID,
              migration_name: dirName,
              origin_core_hash: metadata.from ?? EMPTY_CONTRACT_HASH,
              destination_core_hash: metadata.to,
            })),
            {
              space: 'app',
              migration_name: second.dirName,
              origin_core_hash: first.to,
              destination_core_hash: second.to,
            },
          ],
          userColumns: ['email', 'id', 'name'],
        };
        expect(state(ctx.dbPath)).toEqual(expected);

        const again = await runMigrate(ctx);
        expect(again.exitCode, `second db migrate: ${again.stderr}`).toBe(0);
        expect(again.stderr).not.toContain(BROUGHT_UP_TO_DATE);
        expect(state(ctx.dbPath)).toEqual(expected);

        const verify = await runDbVerify(ctx);
        expect(verify.exitCode, `db verify: ${verify.stderr}`).toBe(0);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('commands that only read, on a SQLite database a release candidate set up', () => {
    it(
      'say the records are not up to date and change nothing',
      async () => {
        const { ctx } = await releaseCandidateProject(createTempDir);

        const runs = {
          verify: await runDbVerify(ctx, ['--json']),
          status: await runMigrationStatus(ctx, ['--json']),
          log: await runMigrationLog(ctx, ['--json']),
        };

        for (const [name, run] of Object.entries(runs)) {
          expect(engineError(run), name).toMatchObject({
            code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
            why: expect.stringContaining('`_prisma_marker`'),
            meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
          });
        }
        expect(
          withDatabase(ctx.dbPath, (db) =>
            db
              .prepare(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%prisma%' ORDER BY name",
              )
              .all()
              .map((row) => row['name']),
          ),
        ).toEqual(['_prisma_ledger', '_prisma_marker']);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db update on a SQLite database a release candidate set up, whose change policy permits only migrations', () => {
    it(
      'moves the policy into prisma_config and is refused by it',
      async () => {
        const { ctx } = await releaseCandidateProject(createTempDir);
        await emitContract(ctx, ADDITIVE_PSL);

        const update = await runDbUpdate(ctx, ['--json']);

        expect(update.exitCode, 'db update').not.toBe(0);
        expect(engineError(update)).toMatchObject({ code: 'MIGRATION.CHANGE_POLICY_FORBIDS' });
        const after = state(ctx.dbPath);
        expect({
          tables: after.tables,
          policies: after.policies,
          userColumns: after.userColumns,
        }).toEqual({ tables: NEW_TABLES, policies: [MIGRATE_ONLY], userColumns: ['email', 'id'] });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
