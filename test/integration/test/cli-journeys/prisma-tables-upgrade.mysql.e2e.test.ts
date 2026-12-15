/**
 * Prisma's own tables on MySQL, through the commands. Fails when `MYSQL_URL` is not set; `docker compose up -d --wait mysql` starts the server.
 *
 * A database a release candidate of Prisma 8 set up keeps Prisma's records in `_prisma_marker` and `_prisma_ledger`. Every command that changes a database moves them into `prisma_signatures`, `prisma_config` and `prisma_ledger` before it reads anything; a command that only reads says an earlier release wrote the tables and changes nothing. The release candidate's tables are built from the statements it ran, copied as text, and its rows as it would have written them after applying one migration.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { PRISMA_CONTRACT_SPACE_ID } from '@prisma/orm-framework/components/control';
import mysqlTargetDescriptor from '@prisma/orm-target-mysql/target/control';
import { queryMysqlDatabase, withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { RELEASE_CANDIDATE_TABLES } from '../../../../packages/3-targets/mysql/3-live-tests/test/fixtures/release-candidate-prisma-tables';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  appMigrationsDir,
  EMPTY_CONTRACT_HASH,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  mysqlPslConfigFixture,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationLog,
  runMigrationStatus,
  timeouts,
} from '../utils/journey-test-helpers';

const PRISMA_TABLES_HEAD = mysqlTargetDescriptor.contractSpace!.headRef.hash;
const FIRST_PRISMA_TABLES_MIGRATION = mysqlTargetDescriptor.contractSpace!.migrations[0]!.dirName;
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

type MysqlJourney = JourneyContext & { readonly url: string };

interface WrittenMigration {
  readonly dirName: string;
  readonly from: string | null;
  readonly to: string;
  readonly migrationHash: string;
  readonly ops: readonly {
    readonly execute?: readonly { readonly sql: string; readonly params?: readonly unknown[] }[];
  }[];
}

function setupMysqlJourney(createTempDir: () => string, url: string): MysqlJourney {
  const testDir = createTempDir();
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(mysqlPslConfigFixture, 'utf-8').replace('{{DB_URL}}', () => url);
  writeFileSync(configPath, config, 'utf-8');
  writeProjectManifest(testDir);
  return { testDir, configPath, outputDir: testDir, url };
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

/** The database a release candidate left after `db migrate` applied `migration`, with the policies it recorded. */
async function buildReleaseCandidateDatabase(
  ctx: MysqlJourney,
  migration: WrittenMigration,
): Promise<void> {
  const profileHash = JSON.parse(readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8'))
    .profileHash as string;
  for (const statement of RELEASE_CANDIDATE_TABLES) await queryMysqlDatabase(ctx.url, statement);
  for (const operation of migration.ops) {
    for (const step of operation.execute ?? []) {
      await queryMysqlDatabase(ctx.url, step.sql, step.params ?? []);
    }
  }
  await queryMysqlDatabase(
    ctx.url,
    "INSERT INTO `_prisma_marker` (space, core_hash, profile_hash, meta) VALUES ('app', ?, ?, ?)",
    [migration.to, profileHash, JSON.stringify({ policies: MIGRATE_ONLY })],
  );
  await queryMysqlDatabase(
    ctx.url,
    "INSERT INTO `_prisma_ledger` (space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations) VALUES ('app', ?, ?, ?, ?, ?)",
    [
      migration.dirName,
      migration.migrationHash,
      migration.from ?? EMPTY_CONTRACT_HASH,
      migration.to,
      JSON.stringify(migration.ops),
    ],
  );
}

async function releaseCandidateProject(
  createTempDir: () => string,
  url: string,
): Promise<{ readonly ctx: MysqlJourney; readonly first: WrittenMigration }> {
  const ctx = setupMysqlJourney(createTempDir, url);
  await emitContract(ctx, BASE_PSL);
  expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode, 'plan').toBe(0);
  const first = readMigration(ctx, latestMigrationDirName(ctx));
  await buildReleaseCandidateDatabase(ctx, first);
  return { ctx, first };
}

async function prismaTables(url: string): Promise<readonly unknown[]> {
  return (
    await queryMysqlDatabase(
      url,
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE '%prisma%'",
    )
  )
    .map((row) => String(row['name']))
    .sort();
}

async function state(url: string) {
  return {
    tables: await prismaTables(url),
    policies: (await queryMysqlDatabase(url, 'SELECT policies FROM prisma_config')).map((row) =>
      JSON.parse(String(row['policies'])),
    ),
    signatures: [
      ...(await queryMysqlDatabase(url, 'SELECT space, core_hash FROM prisma_signatures')),
    ].sort((a, b) => (String(a['space']) < String(b['space']) ? -1 : 1)),
    ledger: await queryMysqlDatabase(
      url,
      'SELECT space, migration_name, origin_core_hash, destination_core_hash FROM prisma_ledger ORDER BY id',
    ),
    userColumns: (
      await queryMysqlDatabase(
        url,
        "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'User'",
      )
    )
      .map((row) => String(row['name']))
      .sort(),
  };
}

const NEW_TABLES = ['prisma_config', 'prisma_ledger', 'prisma_signatures'];

withTempDir(({ createTempDir }) => {
  describe('db migrate on a MySQL database a release candidate set up', () => {
    it(
      'moves every row and the policies, applies the pending migration from where the database is, and changes nothing on a second run',
      async () => {
        await withMysqlDatabase(async ({ url }) => {
          const { ctx, first } = await releaseCandidateProject(createTempDir, url);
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
              {
                space: PRISMA_CONTRACT_SPACE_ID,
                migration_name: FIRST_PRISMA_TABLES_MIGRATION,
                origin_core_hash: EMPTY_CONTRACT_HASH,
                destination_core_hash: PRISMA_TABLES_HEAD,
              },
              {
                space: 'app',
                migration_name: second.dirName,
                origin_core_hash: first.to,
                destination_core_hash: second.to,
              },
            ],
            userColumns: ['email', 'id', 'name'],
          };
          expect(await state(url)).toEqual(expected);

          const again = await runMigrate(ctx);
          expect(again.exitCode, `second db migrate: ${again.stderr}`).toBe(0);
          expect(again.stderr).not.toContain(BROUGHT_UP_TO_DATE);
          expect(await state(url)).toEqual(expected);

          const verify = await runDbVerify(ctx);
          expect(verify.exitCode, `db verify: ${verify.stderr}`).toBe(0);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('commands that only read, on a MySQL database a release candidate set up', () => {
    it(
      'say the records are not up to date and change nothing',
      async () => {
        await withMysqlDatabase(async ({ url }) => {
          const { ctx } = await releaseCandidateProject(createTempDir, url);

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
          expect(await prismaTables(url)).toEqual(['_prisma_ledger', '_prisma_marker']);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db update on a MySQL database a release candidate set up, whose change policy permits only migrations', () => {
    it(
      'moves the policy into prisma_config and is refused by it',
      async () => {
        await withMysqlDatabase(async ({ url }) => {
          const { ctx } = await releaseCandidateProject(createTempDir, url);
          await emitContract(ctx, ADDITIVE_PSL);

          const update = await runDbUpdate(ctx, ['--json']);

          expect(update.exitCode, 'db update').not.toBe(0);
          expect(engineError(update)).toMatchObject({ code: 'MIGRATION.CHANGE_POLICY_FORBIDS' });
          const after = await state(url);
          expect({
            tables: after.tables,
            policies: after.policies,
            userColumns: after.userColumns,
          }).toEqual({
            tables: NEW_TABLES,
            policies: [MIGRATE_ONLY],
            userColumns: ['email', 'id'],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
