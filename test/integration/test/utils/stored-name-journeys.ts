/**
 * Steps shared by the journeys of a model, field or enum member that keeps its name while its stored name or stored value changes, on PostgreSQL and SQLite.
 *
 * A journey starts at a contract through `migration plan` and `db migrate`, or through `db update`, and then plans the change with the same command. The database is reached the same way on both targets, so the journeys compare rows with the same queries.
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { RESERVED_TABLE_NAMES } from '@internal/target-sqlite/contract-free';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import { expect } from 'vitest';
import { writeProjectManifest } from './cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  expectMigrationTsReproducesOps,
  getMigrationDirs,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationNew,
  runMigrationPlan,
  selfEmitMigration,
  setupJourney,
  sql,
  sqlitePslConfigFixture,
} from './journey-test-helpers';

export type Command = 'migration plan' | 'db update';

export const COMMANDS: readonly Command[] = ['migration plan', 'db update'];

export type JourneyDatabase =
  | { readonly kind: 'postgres'; readonly connectionString: string }
  | { readonly kind: 'sqlite'; readonly path: string };

export interface StoredNameJourney extends JourneyContext {
  readonly database: JourneyDatabase;
  readonly command: Command;
}

export interface PlannedOperation {
  readonly label: string;
  readonly operationClass: string;
}

export function postgresJourney(
  connectionString: string,
  createTempDir: () => string,
  command: Command,
): StoredNameJourney {
  const ctx = setupJourney({ connectionString, createTempDir, contractMode: 'psl' });
  return { ...ctx, database: { kind: 'postgres', connectionString }, command };
}

export function sqliteJourney(createTempDir: () => string, command: Command): StoredNameJourney {
  const testDir = createTempDir();
  const path = join(testDir, 'journey.db');
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(sqlitePslConfigFixture, 'utf-8').replace('{{DB_PATH}}', () => path);
  writeFileSync(configPath, config, 'utf-8');
  writeProjectManifest(testDir);
  return { testDir, configPath, outputDir: testDir, database: { kind: 'sqlite', path }, command };
}

function withSqlite<T>(path: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
}

export async function rows(
  journey: StoredNameJourney,
  query: string,
): Promise<readonly Record<string, unknown>[]> {
  const database = journey.database;
  if (database.kind === 'postgres') return (await sql(database.connectionString, query)).rows;
  return withSqlite(database.path, (db) =>
    db
      .prepare(query)
      .all()
      .map((row) => ({ ...row })),
  );
}

export async function execute(journey: StoredNameJourney, statements: string): Promise<void> {
  const database = journey.database;
  if (database.kind === 'postgres') {
    await sql(database.connectionString, statements);
    return;
  }
  withSqlite(database.path, (db) => db.exec(statements));
}

/** The tables of the application, without the tables Prisma keeps its records in. */
export async function tableNames(journey: StoredNameJourney): Promise<readonly string[]> {
  const query =
    journey.database.kind === 'postgres'
      ? "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE '\\_prisma%' ORDER BY tablename"
      : "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name";
  return (await rows(journey, query))
    .map((row) => String(row['name']))
    .filter((name) => !RESERVED_TABLE_NAMES.has(name));
}

export async function columnNames(
  journey: StoredNameJourney,
  table: string,
): Promise<readonly string[]> {
  const query =
    journey.database.kind === 'postgres'
      ? `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' ORDER BY column_name`
      : `SELECT name FROM pragma_table_info('${table}') ORDER BY name`;
  return (await rows(journey, query)).map((row) => String(row['name']));
}

export async function emit(journey: StoredNameJourney, psl: string, label: string): Promise<void> {
  writeFileSync(join(journey.testDir, 'contract.prisma'), psl, 'utf-8');
  const emitted = await runContractEmit(journey);
  expect(emitted.exitCode, `${label}: emit: ${emitted.stderr}`).toBe(0);
}

/** Brings the database to `psl` with the journey's command, then runs `seed`. */
export async function start(
  journey: StoredNameJourney,
  psl: string,
  seed: string,
  label: string,
): Promise<void> {
  await emit(journey, psl, label);
  if (journey.command === 'migration plan') {
    const initial = await planMigrationAndSelfEmit(journey, ['--name', 'initial']);
    expect(initial.exitCode, `${label}: plan initial: ${initial.stderr}`).toBe(0);
    const migrate = await runMigrate(journey);
    expect(migrate.exitCode, `${label}: migrate initial: ${migrate.stderr}`).toBe(0);
  } else {
    const create = await runDbUpdate(journey, ['--json']);
    expect(create.exitCode, `${label}: db update: ${create.stderr}`).toBe(0);
  }
  if (seed !== '') await execute(journey, seed);
}

/** Rewrites each migration snapshot as an earlier release wrote it when `variant` declared `field` on `column`, which a field of its base, `baseField`, also maps. This release refuses that schema at emit. The storage hash covers only storage, which already has the column, so the snapshot still matches its hash. */
export function recordFieldOnBaseColumn(
  journey: StoredNameJourney,
  recorded: {
    readonly base: string;
    readonly baseField: string;
    readonly variant: string;
    readonly field: string;
    readonly column: string;
  },
): void {
  const snapshots = join(journey.testDir, 'migrations', 'snapshots');
  for (const entry of readdirSync(snapshots)) {
    const path = join(snapshots, entry, 'contract.json');
    const contract = JSON.parse(readFileSync(path, 'utf-8'));
    for (const { models } of Object.values<{ models: Record<string, SnapshotModel> }>(
      contract.domain.namespaces,
    )) {
      const variant = models[recorded.variant];
      const inherited = models[recorded.base]?.fields[recorded.baseField];
      if (variant === undefined || inherited === undefined) continue;
      variant.fields[recorded.field] = inherited;
      variant.storage.fields[recorded.field] = { column: recorded.column };
    }
    writeFileSync(path, JSON.stringify(contract, null, 2), 'utf-8');
  }
}

interface SnapshotModel {
  readonly fields: Record<string, unknown>;
  readonly storage: { readonly fields: Record<string, { readonly column: string }> };
}

/** Runs the journey's command for the emitted contract, from the database's migration when planning. */
export async function run(
  journey: StoredNameJourney,
  args: readonly string[],
): Promise<EngineCommandResult> {
  if (journey.command === 'migration plan') {
    return runMigrationPlan(journey, [
      '--name',
      `step-${getMigrationDirs(journey).length}`,
      '--from',
      latestMigrationDirName(journey),
      ...args,
      '--json',
    ]);
  }
  return runDbUpdate(journey, ['--no-interactive', ...args, '--json']);
}

/**
 * Plans and applies the emitted contract with the journey's command: `migration plan`, a re-run of the `migration.ts` it writes, and `db migrate`; or `db update`. Returns the operations planned.
 */
export async function planAndApply(
  journey: StoredNameJourney,
  args: readonly string[],
  label: string,
): Promise<readonly PlannedOperation[]> {
  const result = await run(journey, args);
  expect(
    result.exitCode,
    `${label}: ${journey.command}: ${result.stderr} ${JSON.stringify(engineError(result))}`,
  ).toBe(0);
  if (journey.command === 'db update') {
    return operationsOf(parseJsonOutput<{ operations: PlannedOperation[] }>(result));
  }
  const planned = operationsOf(parseJsonOutput<{ operations: PlannedOperation[] }>(result));
  const dir = join(journey.testDir, 'migrations', 'app', latestMigrationDirName(journey));
  await expectMigrationTsReproducesOps(journey, dir, label);
  const migrate = await runMigrate(journey);
  expect(migrate.exitCode, `${label}: migrate: ${migrate.stderr}`).toBe(0);
  return planned;
}

function operationsOf(plan: { operations: readonly PlannedOperation[] }): PlannedOperation[] {
  return plan.operations.map(({ label, operationClass }) => ({ label, operationClass }));
}

/** Runs the journey's command, expects it to fail, and returns the error with what does not depend on the run left out. */
export async function refusal(
  journey: StoredNameJourney,
  args: readonly string[],
  label: string,
): Promise<Omit<Diagnostic, 'summary'> & { readonly summary?: string }> {
  const count = getMigrationDirs(journey).length;
  const result = await run(journey, args);
  expect(result.exitCode, `${label}: ${journey.command} is refused`).not.toBe(0);
  expect(getMigrationDirs(journey), `${label}: nothing written`).toHaveLength(count);
  const error = engineError(result);
  if (error === undefined) throw new Error(`${label}: no error: ${result.stderr}`);
  return withoutEngineLine(error);
}

/**
 * A consent error without its first line, which the CLI engine writes and tests; the ORM supplies
 * the rest. Other errors are returned whole.
 */
export function withoutEngineLine(
  error: Diagnostic,
): Omit<Diagnostic, 'summary'> & { readonly summary?: string } {
  if (error.code !== 'CLI.CONSENT_REQUIRED') return error;
  const { summary: _engineLine, ...ours } = error;
  return ours;
}

/** The database matches the contract, and `db update` finds nothing left to plan against it. */
export async function expectSettled(journey: StoredNameJourney, label: string): Promise<void> {
  const verify = await runDbVerify(journey, ['--schema-only']);
  expect(verify.exitCode, `${label}: db verify --schema-only: ${verify.stderr}`).toBe(0);
  const dryRun = await runDbUpdate(journey, ['--dry-run', '--json']);
  expect(dryRun.exitCode, `${label}: db update --dry-run: ${dryRun.stderr}`).toBe(0);
  expect(
    parseJsonOutput<{ operations: readonly PlannedOperation[] }>(dryRun).operations,
    `${label}: nothing left to plan`,
  ).toEqual([]);
}

/**
 * Writes a migration by hand, as a user does: `migration new` from the latest migration, the operations written into the `migration.ts` it scaffolds with `imports` added to its import from the target, a run of that `migration.ts`, and `db migrate`.
 */
export async function migrateByHand(
  journey: StoredNameJourney,
  imports: readonly string[],
  operations: string,
  label: string,
): Promise<void> {
  const scaffold = await runMigrationNew(journey, [
    '--name',
    'by-hand',
    '--from',
    latestMigrationToHash(journey),
  ]);
  expect(scaffold.exitCode, `${label}: migration new: ${scaffold.stderr}`).toBe(0);
  const dir = join(journey.testDir, 'migrations', 'app', latestMigrationDirName(journey));
  const file = join(dir, 'migration.ts');
  const scaffolded = readFileSync(file, 'utf-8');
  const written = scaffolded
    .replace(
      'import { Migration, MigrationCLI }',
      () => `import { ${['Migration', 'MigrationCLI', ...imports].join(', ')} }`,
    )
    .replace('return [];', () => `return [\n${operations}\n    ];`);
  expect(written, `${label}: the scaffold has an import and an empty operations list`).not.toBe(
    scaffolded,
  );
  writeFileSync(file, written, 'utf-8');
  const emitted = await selfEmitMigration(journey, ['--dir', dir]);
  expect(emitted.exitCode, `${label}: run migration.ts: ${emitted.stderr}`).toBe(0);
  const migrate = await runMigrate(journey);
  expect(migrate.exitCode, `${label}: migrate: ${migrate.stderr}`).toBe(0);
}

/** The source of the `migration.ts` the last `migration plan` wrote. */
export function latestMigrationSource(journey: StoredNameJourney): string {
  return readFileSync(
    join(journey.testDir, 'migrations', 'app', latestMigrationDirName(journey), 'migration.ts'),
    'utf-8',
  );
}

export interface ExpectedConflict {
  readonly summary: string;
  readonly why: string;
  readonly location?: Readonly<Record<string, string>>;
}

/** The whole error of a plan refused for a conflict of kind `MIGRATION.CHANGE_CANNOT_BE_PLANNED`, which carries no statement. */
export function planningFailure(conflict: ExpectedConflict): Diagnostic {
  return {
    code: 'MIGRATION.PLANNING_FAILED',
    severity: 'error',
    summary: 'Migration planning failed',
    why: conflict.summary,
    nextActions: [{ kind: 'user-choice', label: conflict.why }],
    meta: { conflicts: [{ kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED', ...conflict }] },
    docsUrl: 'https://www.prisma.io/docs/orm/reference/error-reference#MIGRATION.PLANNING_FAILED',
  };
}
