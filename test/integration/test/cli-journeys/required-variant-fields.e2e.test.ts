/**
 * A required field of a variant that shares its base's table (Postgres).
 *
 * `Task` is stored in table `task` and discriminated by `type`. `Bug` and `Chore` share the table, and both map their field `severity` to the column `task.severity`, which is nullable because a row of either variant may be stored there. When `Bug.severity` is required, the build derives a check on `task` that requires the column in bug rows only.
 *
 * - U1: a database built by `8.0.0-rc.29`, from the contract that release emitted for this schema (`required-variant-field-rc29-stored`), holds a bug with no severity. The schema does not change. After `contract emit`, applying the new contract stops before changing anything, names `Bug.severity` and `--backfill`, and counts only the bug row; the `--backfill Bug.severity` route the advice prints fills the bug and leaves the chores' nulls. Open: the route fails today, because the CLI refuses `--backfill` of a field the origin contract already requires, and in the rc.29 contract `Bug.severity` is required though nothing enforced it.
 * - U2: `Bug.severity` changes from optional to required while a bug holds NULL, and stops in the same way; then a new required field `Bug.rank` is added while bugs exist, and stops naming `Bug.rank`. Each is resolved through the route the advice prints.
 *
 * Every journey runs twice: through `migration plan` and `db migrate`, and through `db update`. Each ends with the check refusing a bug with no severity, accepting a chore with none, and `db verify --schema-only` clean.
 */

import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineError,
  injectMigrationSqlDbSetup,
  type JourneyContext,
  latestMigrationDirName,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
  setupJourney,
  sql,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

type Via = 'migrate' | 'db update';
const VIAS: readonly Via[] = ['migrate', 'db update'];

const RC29_STORED = join(
  __dirname,
  '../fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys/required-variant-field-rc29-stored',
);

function taskContract(bugFields: string): string {
  return `// use prisma-8

model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("task")
}

model Bug {
${bugFields}  @@base(Task, "bug")
}

model Chore {
  severity String?
  @@base(Task, "chore")
}
`;
}

const OPTIONAL_SEVERITY = taskContract('  severity String?\n');
const REQUIRED_SEVERITY = taskContract('  severity String\n');
const WITH_RANK = taskContract('  severity String\n  rank     Int\n');

const ROWS = `INSERT INTO task (id, title, type, severity) VALUES (1, 'crash', 'bug', NULL), (2, 'typo', 'bug', 'low'), (3, 'sweep', 'chore', NULL)`;

function journey(db: { readonly connectionString: string }, createTempDir: () => string) {
  return setupJourney({
    connectionString: db.connectionString,
    createTempDir,
    contractMode: 'psl',
  });
}

async function emit(ctx: JourneyContext, psl: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), psl, 'utf-8');
  const emitted = await runContractEmit(ctx);
  expect(emitted.exitCode, `emit: ${emitted.stderr}`).toBe(0);
}

/** Brings the database to the emitted contract with no question: the first migration, or `db init`. */
async function start(ctx: JourneyContext, via: Via): Promise<void> {
  if (via === 'migrate') {
    const planned = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
    expect(planned.exitCode, `plan initial: ${planned.stderr}`).toBe(0);
    const applied = await runMigrate(ctx);
    expect(applied.exitCode, `migrate initial: ${applied.stderr}`).toBe(0);
    return;
  }
  const initialized = await runDbInit(ctx);
  expect(initialized.exitCode, `db init: ${initialized.stderr}`).toBe(0);
}

function adviceOf(result: Parameters<typeof engineError>[0]): string {
  return (engineError(result)?.nextActions ?? []).map(({ label }) => label).join('\n');
}

/** The `migration plan` arguments an advice prints, as a shell would split them. */
function printedPlan(advice: string): readonly string[] {
  const command = /`\S+ migration plan ([^`]+)`/.exec(advice)?.[1];
  expect(command, advice).toBeDefined();
  return (command ?? '').split(' ');
}

/**
 * Applies the emitted contract, which fails because bug rows have no value for a field: through
 * `migration plan` and `db migrate`, planned as `name`, or through `db update`. Returns the failure.
 */
async function applyAndFail(ctx: JourneyContext, via: Via, name: string) {
  if (via === 'db update') {
    const failed = await runDbUpdate(ctx, ['--json']);
    expect(failed.exitCode, 'db update fails').not.toBe(0);
    return failed;
  }
  const planned = await planMigrationAndSelfEmit(ctx, [
    '--name',
    name,
    '--from',
    latestMigrationDirName(ctx),
  ]);
  expect(planned.exitCode, `plan: ${planned.stderr}`).toBe(0);
  const failed = await runMigrate(ctx, ['--json']);
  expect(failed.exitCode, 'db migrate fails').not.toBe(0);
  return failed;
}

/**
 * Follows the advice of a failure to the `migration plan` it prints, named after the fields when it
 * names none, fills the backfill of each field in bug rows only, and applies it.
 */
async function backfillBugs(
  ctx: JourneyContext,
  via: Via,
  advice: string,
  values: Readonly<Record<string, string>>,
): Promise<void> {
  if (via === 'migrate') {
    const directory = /delete `([^`]+)`/.exec(advice)?.[1];
    expect(directory, advice).toBeDefined();
    rmSync(resolve(ctx.testDir, directory ?? ''), { recursive: true });
  }
  const printed = printedPlan(advice);
  const replanned = await runMigrationPlan(
    ctx,
    printed.includes('--name')
      ? printed
      : [...printed, '--name', `backfill-${Object.keys(values).join('-')}`],
  );
  expect(replanned.exitCode, `plan as printed: ${replanned.stderr}`).toBe(0);
  const migrationDir = join(ctx.testDir, 'migrations', 'app', latestMigrationDirName(ctx));
  const migrationTs = join(migrationDir, 'migration.ts');
  let filled = injectMigrationSqlDbSetup(readFileSync(migrationTs, 'utf-8'));
  for (const [field, value] of Object.entries(values)) {
    const bugsWithout = `.where((f, fns) => fns.and(fns.eq(f.type, 'bug'), fns.eq(f.${field}, null)))`;
    filled = filled
      .replace(
        `() => placeholder('Bug.${field}:check')`,
        `() => db.public.task.select('id')${bugsWithout}.limit(1)`,
      )
      .replace(
        `() => placeholder('Bug.${field}:run')`,
        `() => db.public.task.update({ ${field}: ${value} })${bugsWithout}`,
      );
  }
  expect(filled).not.toContain('placeholder(');
  writeFileSync(migrationTs, filled);
  const emitted = await selfEmitMigration(ctx, ['--dir', migrationDir, '--config', ctx.configPath]);
  expect(emitted.exitCode, `self-emit: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
  const applied = await runMigrate(ctx);
  expect(applied.exitCode, `apply: ${applied.stdout}\n${applied.stderr}`).toBe(0);
}

async function rows(connectionString: string, columns: string): Promise<unknown[]> {
  return (await sql(connectionString, `SELECT ${columns} FROM task ORDER BY id`)).rows;
}

async function expectEnforced(ctx: JourneyContext, connectionString: string): Promise<void> {
  await expect(
    sql(connectionString, `INSERT INTO task (id, title, type) VALUES (10, 'flaky', 'bug')`),
  ).rejects.toThrow(/task_\w+_required_[0-9a-f]{8}/);
  await sql(connectionString, `INSERT INTO task (id, title, type) VALUES (11, 'dust', 'chore')`);
  const verify = await runDbVerify(ctx, ['--schema-only']);
  expect(verify.exitCode, `db verify --schema-only: ${verify.stderr}`).toBe(0);
}

withTempDir(({ createTempDir }) => {
  for (const via of VIAS) {
    describe(`U1 (${via}): a database built by 8.0.0-rc.29 holds a bug with no severity`, () => {
      const db = useDevDatabase();

      it.fails(
        'stops naming Bug.severity, and its --backfill route fills only the bug',
        async () => {
          const ctx = journey(db, createTempDir);
          copyFileSync(join(RC29_STORED, 'contract.prisma'), join(ctx.testDir, 'contract.prisma'));
          copyFileSync(join(RC29_STORED, 'contract.json'), join(ctx.testDir, 'contract.json'));
          copyFileSync(join(RC29_STORED, 'contract.d.ts'), join(ctx.testDir, 'contract.d.ts'));
          await start(ctx, via);
          await sql(db.connectionString, ROWS);

          await emit(ctx, readFileSync(join(RC29_STORED, 'contract.prisma'), 'utf-8'));
          const failed = await applyAndFail(ctx, via, 'derive-check');
          expect(engineError(failed)?.summary).toBe(
            `1 row of "task" whose "type" is 'bug' holds NULL in "severity", so it cannot become required.`,
          );
          const advice = adviceOf(failed);
          expect(printedPlan(advice)).toEqual(
            expect.arrayContaining(['--backfill', 'Bug.severity']),
          );
          expect(advice).not.toContain('Chore.severity');
          expect(await rows(db.connectionString, 'id, severity')).toEqual([
            { id: 1, severity: null },
            { id: 2, severity: 'low' },
            { id: 3, severity: null },
          ]);

          await backfillBugs(ctx, via, advice, { severity: `'medium'` });
          expect(await rows(db.connectionString, 'id, type, severity')).toEqual([
            { id: 1, type: 'bug', severity: 'medium' },
            { id: 2, type: 'bug', severity: 'low' },
            { id: 3, type: 'chore', severity: null },
          ]);
          await expectEnforced(ctx, db.connectionString);
        },
        timeouts.spinUpPpgDev * 2,
      );
    });

    describe(`U2 (${via}): Bug.severity becomes required, then Bug gains a required field`, () => {
      const db = useDevDatabase();

      it(
        'stops naming the bug field each time, and each --backfill route applies',
        async () => {
          const ctx = journey(db, createTempDir);
          await emit(ctx, OPTIONAL_SEVERITY);
          await start(ctx, via);
          await sql(db.connectionString, ROWS);

          await emit(ctx, REQUIRED_SEVERITY);
          const severity = await applyAndFail(ctx, via, 'require-severity');
          expect(engineError(severity)?.summary).toBe(
            `1 row of "task" whose "type" is 'bug' holds NULL in "severity", so it cannot become required.`,
          );
          await backfillBugs(ctx, via, adviceOf(severity), { severity: `'medium'` });

          await emit(ctx, WITH_RANK);
          const rank = await applyAndFail(ctx, via, 'add-rank');
          const rankAdvice = adviceOf(rank);
          expect(engineError(rank)?.summary).toContain('"rank"');
          expect(printedPlan(rankAdvice)).toEqual(
            expect.arrayContaining(['--backfill', 'Bug.rank']),
          );
          await backfillBugs(ctx, via, rankAdvice, { rank: '1' });

          expect(await rows(db.connectionString, 'id, type, severity, rank')).toEqual([
            { id: 1, type: 'bug', severity: 'medium', rank: 1 },
            { id: 2, type: 'bug', severity: 'low', rank: 1 },
            { id: 3, type: 'chore', severity: null, rank: null },
          ]);
          await expectEnforced(ctx, db.connectionString);
        },
        timeouts.spinUpPpgDev * 2,
      );
    });
  }
});
