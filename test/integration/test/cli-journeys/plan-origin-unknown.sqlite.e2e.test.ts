/**
 * The advice of `MIGRATION.PLAN_ORIGIN_UNKNOWN`, carried out (SQLite).
 *
 * A project has one migration, which its database has applied, but no `db` ref, and its contract has a new field. `migration plan` refuses, because nothing says where the plan starts. Each journey carries out one alternative of the refusal, with the command that it prints, and checks what the user then has.
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  getMigrationDirs,
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runMigrate,
  runMigrationPlan,
  runOnEngine,
  sqlitePslConfigFixture,
  timeouts,
} from '../utils/journey-test-helpers';

const contract = (fields: string) => `// use prisma-8

model User {
  id   Int    @id
  name String${fields}
}
`;

interface RefusedPlan {
  readonly ctx: JourneyContext;
  readonly dbPath: string;
  /** The directory of the project's one migration. */
  readonly initial: string;
  /** The arguments of a command that the refusal prints, by the start of its label. */
  readonly printed: (label: string) => readonly string[];
}

/** `connection` says whether the config has the database's connection, or each command gets `--db`. */
async function refusedPlan(testDir: string, connection: 'config' | '--db'): Promise<RefusedPlan> {
  const dbPath = join(testDir, 'journey.db');
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(sqlitePslConfigFixture, 'utf-8');
  writeFileSync(
    configPath,
    connection === 'config'
      ? config.replace('{{DB_PATH}}', () => dbPath)
      : config.replace("    db: { connection: '{{DB_PATH}}' },\n", ''),
  );
  writeProjectManifest(testDir);
  const ctx: JourneyContext = { testDir, configPath, outputDir: testDir };

  writeFileSync(join(testDir, 'contract.prisma'), contract(''));
  expect((await runContractEmit(ctx)).exitCode, 'emit the first contract').toBe(0);
  const first = await runMigrationPlan(ctx, ['--name', 'initial', '--from', '@empty']);
  expect(first.exitCode, `plan the first migration: ${first.stderr}`).toBe(0);
  const initial = latestMigrationDirName(ctx);
  const applied = await runMigrate(ctx, connection === 'config' ? [] : ['--db', dbPath]);
  expect(applied.exitCode, `apply it: ${applied.stderr}`).toBe(0);
  rmSync(join(testDir, 'migrations', 'app', 'refs', 'db.json'), { force: true });
  writeFileSync(join(testDir, 'contract.prisma'), contract('\n  nick String?'));
  expect((await runContractEmit(ctx)).exitCode, 'emit the changed contract').toBe(0);

  const refusal = engineError(await runMigrationPlan(ctx, ['--json']));
  expect(refusal?.code, 'the plan is refused').toBe('MIGRATION.PLAN_ORIGIN_UNKNOWN');
  const actions = refusal?.nextActions ?? [];
  return {
    ctx,
    dbPath,
    initial,
    printed: (label) => {
      const action = actions.find((each) => each.label.startsWith(label));
      const command = action?.command ?? /`(prisma-test [^`]*)`/.exec(action?.label ?? '')?.[1];
      expect(command, `a command for "${label}"`).toBeDefined();
      return (command ?? '')
        .replace('prisma-test ', '')
        .split(' ')
        .map((argument) => {
          if (argument === '<url>') return dbPath;
          if (argument !== '<contract>') return argument;
          return /replacing <contract> with `([^`]+)`/.exec(action?.label ?? '')?.[1] ?? argument;
        });
    },
  };
}

function columnsOf(dbPath: string): readonly unknown[] {
  const db = new DatabaseSync(dbPath);
  try {
    return db
      .prepare(`SELECT name FROM pragma_table_info('User')`)
      .all()
      .map(({ name }) => name);
  } finally {
    db.close();
  }
}

/** The operations of the newest migration, once the project has two. */
function operationsOfNewMigration(ctx: JourneyContext): readonly string[] {
  expect(getMigrationDirs(ctx), 'a migration was written').toHaveLength(2);
  const newest = join(ctx.testDir, 'migrations', 'app', latestMigrationDirName(ctx), 'ops.json');
  const operations: readonly { readonly label: string }[] = JSON.parse(
    readFileSync(newest, 'utf-8'),
  );
  return operations.map(({ label }) => label);
}

const ADDS_THE_FIELD = [expect.stringContaining('nick')];

describe('the alternatives of MIGRATION.PLAN_ORIGIN_UNKNOWN (SQLite)', () => {
  withTempDir(({ createTempDir }) => {
    it(
      'plans the change when the db ref is pointed at the contract the database is at',
      async () => {
        const { ctx, printed } = await refusedPlan(createTempDir(), 'config');
        const set = await runOnEngine(ctx, printed('Point the db ref'));
        expect(set.exitCode, set.stderr).toBe(0);

        const plan = await runMigrationPlan(ctx, []);
        expect(plan.exitCode, plan.stderr).toBe(0);
        expect(operationsOfNewMigration(ctx)).toEqual(ADDS_THE_FIELD);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'plans the change from the end of the migration graph',
      async () => {
        const { ctx, printed } = await refusedPlan(createTempDir(), 'config');
        const plan = await runOnEngine(ctx, printed('Or plan from an explicit origin'));
        expect(plan.exitCode, plan.stderr).toBe(0);
        expect(operationsOfNewMigration(ctx)).toEqual(ADDS_THE_FIELD);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'plans the change from a ref that names a contract of the migration graph',
      async () => {
        const { ctx, initial } = await refusedPlan(createTempDir(), 'config');
        const set = await runOnEngine(ctx, ['migration', 'ref', 'set', 'staging', initial]);
        expect(set.exitCode, set.stderr).toBe(0);
        const refusal = engineError(await runMigrationPlan(ctx, ['--json']));
        expect(refusal?.nextActions).toContainEqual({
          kind: 'run-command',
          label: 'Or plan from staging',
          command: expect.stringMatching(/^prisma-test migration plan --from staging/),
        });

        const plan = await runMigrationPlan(ctx, ['--from', 'staging']);
        expect(plan.exitCode, plan.stderr).toBe(0);
        expect(operationsOfNewMigration(ctx)).toEqual(ADDS_THE_FIELD);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'plans the whole schema from an empty database',
      async () => {
        const { ctx, printed } = await refusedPlan(createTempDir(), 'config');
        const plan = await runOnEngine(ctx, printed('Or plan from an empty database'));
        expect(plan.exitCode, plan.stderr).toBe(0);
        expect(operationsOfNewMigration(ctx)).toEqual([expect.stringContaining('User')]);
      },
      timeouts.spinUpPpgDev,
    );

    it.each(['config', '--db'] as const)(
      'brings the database and the db ref to the emitted contract with db update (connection from %s)',
      async (connection) => {
        const { ctx, dbPath, initial, printed } = await refusedPlan(createTempDir(), connection);
        const update = await runOnEngine(ctx, printed('Or, on a database whose'));
        expect(update.exitCode, update.stderr).toBe(0);
        expect(columnsOf(dbPath), 'the database has the new field').toContain('nick');
        const emitted: { readonly storage: { readonly storageHash: string } } = JSON.parse(
          readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8'),
        );
        expect(
          JSON.parse(readFileSync(join(ctx.testDir, 'migrations/app/refs/db.json'), 'utf-8')),
          'the db ref names the emitted contract',
        ).toMatchObject({ hash: emitted.storage.storageHash });
        expect(getMigrationDirs(ctx), 'no migration was written').toHaveLength(1);

        const again = engineError(await runMigrationPlan(ctx, ['--json']));
        expect(again?.code, 'planning again without --from writes none either').toBe(
          'MIGRATION.HASH_NOT_IN_GRAPH',
        );
        const plan = await runMigrationPlan(ctx, ['--from', initial]);
        expect(plan.exitCode, plan.stderr).toBe(0);
        expect(operationsOfNewMigration(ctx)).toEqual(ADDS_THE_FIELD);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
