/**
 * Journey test helpers for CLI e2e scenario tests.
 *
 * Each journey is a single `it()` block that runs multiple CLI commands sequentially
 * against a shared database. These helpers encapsulate the command execution pattern
 * so journey tests stay concise and readable.
 */

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { issueOutcome, type SchemaDiffIssue } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { EngineEvent, Envelope, PresentedResult } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { isAbsolute, join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterAll, beforeAll, expect } from 'vitest';

import {
  runOnEngine as runCommandOnEngine,
  runMigrationFile,
  writeProjectManifest,
} from './cli-test-helpers';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Result of a single CLI command execution within a journey step. */
export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Options for setting up a journey test directory. */
export interface JourneySetupOptions {
  /** Database connection string (from createDevDatabase). */
  connectionString?: string;
  /** Function to create a temp directory (from withTempDir). */
  createTempDir: () => string;
  /** Which contract source mode the config should use. */
  contractMode?: 'ts' | 'psl';
}

/** Context object returned by setupJourney and used by all run* helpers. */
export interface JourneyContext {
  testDir: string;
  configPath: string;
  outputDir: string;
  /** The config's `migrations.dir`, relative to `testDir`, when it is not `migrations`. */
  migrationsDir?: string;
}

// Re-export timeouts so journey tests can import from a single module.
export { timeouts };

// ---------------------------------------------------------------------------
// Database lifecycle
// ---------------------------------------------------------------------------

/**
 * Registers `beforeAll` / `afterAll` hooks that create and tear down a dev database.
 * Returns a getter for the connection string (available after `beforeAll` runs).
 *
 * Optionally accepts an `onReady` callback that runs inside `beforeAll` with the
 * connection string — useful for seeding the database with tables / data.
 *
 * @example
 * ```ts
 * const db = useDevDatabase();
 * it('works', async () => {
 *   const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });
 * });
 * ```
 *
 * @example
 * ```ts
 * const db = useDevDatabase({ onReady: (cs) => withClient(cs, c => c.query(SQL)) });
 * ```
 */
export function useDevDatabase(options?: {
  onReady?: (connectionString: string) => Promise<unknown>;
}): { readonly connectionString: string } {
  let connectionString = '';
  let close: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const db = await createDevDatabase();
    connectionString = db.connectionString;
    close = db.close;
    await options?.onReady?.(connectionString);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await close();
  }, timeouts.spinUpPpgDev);

  return {
    get connectionString() {
      return connectionString;
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture paths
// ---------------------------------------------------------------------------

const JOURNEY_FIXTURES_DIR = join(
  __dirname,
  '../fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys',
);

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/**
 * Sets up a journey test directory with the base contract and config.
 * The config's `{{DB_URL}}` placeholder is replaced with the connection string.
 */
export function setupJourney(options: JourneySetupOptions): JourneyContext {
  const { connectionString, createTempDir, contractMode = 'ts' } = options;

  const testDir = createTempDir();
  const outputDir = join(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(join(testDir, 'migrations'), { recursive: true });

  if (contractMode === 'psl') {
    copyFileSync(
      join(JOURNEY_FIXTURES_DIR, 'contract-base.prisma'),
      join(testDir, 'contract.prisma'),
    );
  } else {
    copyFileSync(join(JOURNEY_FIXTURES_DIR, 'contract-base.ts'), join(testDir, 'contract.ts'));
  }

  // Copy and process config
  const configFileName = connectionString
    ? contractMode === 'psl'
      ? 'prisma.config.with-db.psl.ts'
      : 'prisma.config.with-db.ts'
    : 'prisma.config.ts';
  let configContent = readFileSync(join(JOURNEY_FIXTURES_DIR, configFileName), 'utf-8');
  if (connectionString) {
    configContent = configContent.replace(/\{\{DB_URL\}\}/g, () => connectionString);
  }
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(configPath, configContent, 'utf-8');

  // The journey's project says which import root it is on, rather than
  // inheriting the fixture app's. These journeys drive the CLI against the
  // workspace packages and assert the workspace names in what it writes, so
  // the manifest names no published package — which is what tells emission to
  // leave every specifier as authored. A journey that is specifically about
  // facade behaviour overwrites this with a manifest of its own.
  writeProjectManifest(testDir);

  return { testDir, configPath, outputDir };
}

// ---------------------------------------------------------------------------
// Contract fixtures
// ---------------------------------------------------------------------------

/**
 * All available contract fixture files, keyed by variant name.
 * Add new fixtures here — `ContractVariant` and `swapContract` derive from this automatically.
 */
export const contractFixtures = {
  'contract-base': join(JOURNEY_FIXTURES_DIR, 'contract-base.ts'),
  'contract-additive': join(JOURNEY_FIXTURES_DIR, 'contract-additive.ts'),
  'contract-additive-required': join(JOURNEY_FIXTURES_DIR, 'contract-additive-required.ts'),
  'contract-additive-required-name': join(
    JOURNEY_FIXTURES_DIR,
    'contract-additive-required-name.ts',
  ),
  'contract-destructive': join(JOURNEY_FIXTURES_DIR, 'contract-destructive.ts'),
  'contract-add-table': join(JOURNEY_FIXTURES_DIR, 'contract-add-table.ts'),
  'contract-v3': join(JOURNEY_FIXTURES_DIR, 'contract-v3.ts'),
  'contract-phone': join(JOURNEY_FIXTURES_DIR, 'contract-phone.ts'),
  'contract-bio': join(JOURNEY_FIXTURES_DIR, 'contract-bio.ts'),
  'contract-phone-bio': join(JOURNEY_FIXTURES_DIR, 'contract-phone-bio.ts'),
  'contract-avatar': join(JOURNEY_FIXTURES_DIR, 'contract-avatar.ts'),
  'contract-all': join(JOURNEY_FIXTURES_DIR, 'contract-all.ts'),
  'contract-unique-email': join(JOURNEY_FIXTURES_DIR, 'contract-unique-email.ts'),
  'contract-typechange-text': join(JOURNEY_FIXTURES_DIR, 'contract-typechange-text.ts'),
  'contract-typechange-int': join(JOURNEY_FIXTURES_DIR, 'contract-typechange-int.ts'),
  'contract-nullable-name': join(JOURNEY_FIXTURES_DIR, 'contract-nullable-name.ts'),
  'contract-nullable-name-required': join(
    JOURNEY_FIXTURES_DIR,
    'contract-nullable-name-required.ts',
  ),
  'contract-expression-authored': join(JOURNEY_FIXTURES_DIR, 'contract-expression-authored.ts'),
  'contract-date-time-defaults': join(JOURNEY_FIXTURES_DIR, 'contract-date-time-defaults.ts'),
} as const;

export type ContractVariant = keyof typeof contractFixtures;

export const pslContractFixtures = {
  'contract-base': join(JOURNEY_FIXTURES_DIR, 'contract-base.prisma'),
  'contract-additive': join(JOURNEY_FIXTURES_DIR, 'contract-additive.prisma'),
  'contract-composite-pk': join(JOURNEY_FIXTURES_DIR, 'contract-composite-pk.prisma'),
  'contract-extensions': join(JOURNEY_FIXTURES_DIR, 'contract-extensions.prisma'),
  'contract-extensions-name': join(JOURNEY_FIXTURES_DIR, 'contract-extensions-name.prisma'),
  'contract-index-upgrade': join(JOURNEY_FIXTURES_DIR, 'contract-index-upgrade.prisma'),
  'contract-expression-authored': join(JOURNEY_FIXTURES_DIR, 'contract-expression-authored.prisma'),
  'contract-expression-authored-renamed': join(
    JOURNEY_FIXTURES_DIR,
    'contract-expression-authored-renamed.prisma',
  ),
  'contract-expression-authored-editedbody': join(
    JOURNEY_FIXTURES_DIR,
    'contract-expression-authored-editedbody.prisma',
  ),
  'contract-rls-adopted': join(JOURNEY_FIXTURES_DIR, 'contract-rls-adopted.prisma'),
  'contract-rls-wire': join(JOURNEY_FIXTURES_DIR, 'contract-rls-wire.prisma'),
  'contract-rename-table-objects-from': join(
    JOURNEY_FIXTURES_DIR,
    'contract-rename-table-objects-from.prisma',
  ),
  'contract-rename-table-objects-to': join(
    JOURNEY_FIXTURES_DIR,
    'contract-rename-table-objects-to.prisma',
  ),
  'contract-rename-table-objects-dropped': join(
    JOURNEY_FIXTURES_DIR,
    'contract-rename-table-objects-dropped.prisma',
  ),
  'contract-rename-statements-from': join(
    JOURNEY_FIXTURES_DIR,
    'contract-rename-statements-from.prisma',
  ),
  'contract-rename-statements-to': join(
    JOURNEY_FIXTURES_DIR,
    'contract-rename-statements-to.prisma',
  ),
  'contract-move-statements-from': join(
    JOURNEY_FIXTURES_DIR,
    'contract-move-statements-from.prisma',
  ),
  'contract-move-statements-to': join(JOURNEY_FIXTURES_DIR, 'contract-move-statements-to.prisma'),
  'contract-namespace-statements-from': join(
    JOURNEY_FIXTURES_DIR,
    'contract-namespace-statements-from.prisma',
  ),
  'contract-namespace-statements-renamed': join(
    JOURNEY_FIXTURES_DIR,
    'contract-namespace-statements-renamed.prisma',
  ),
  'contract-namespace-statements-removed': join(
    JOURNEY_FIXTURES_DIR,
    'contract-namespace-statements-removed.prisma',
  ),
  'contract-namespace-statements-kept': join(
    JOURNEY_FIXTURES_DIR,
    'contract-namespace-statements-kept.prisma',
  ),
  'contract-namespace-statements-public-renamed': join(
    JOURNEY_FIXTURES_DIR,
    'contract-namespace-statements-public-renamed.prisma',
  ),
} as const;

export type PslContractVariant = keyof typeof pslContractFixtures;

export const sqlitePslConfigFixture = join(JOURNEY_FIXTURES_DIR, 'prisma.config.sqlite.psl.ts');
export const mysqlPslConfigFixture = join(JOURNEY_FIXTURES_DIR, 'prisma.config.mysql.psl.ts');
export const pgvectorPslConfigFixture = join(
  JOURNEY_FIXTURES_DIR,
  'prisma.config.with-db.pgvector.psl.ts',
);

/**
 * Swaps the active contract in the test directory to a different variant.
 * Copies the variant file over `contract.ts` so the config picks it up on next emit.
 */
export function swapContract(ctx: JourneyContext, variant: ContractVariant): void {
  const src = contractFixtures[variant];
  const dest = join(ctx.testDir, 'contract.ts');
  copyFileSync(src, dest);
}

/**
 * Swaps the active PSL contract in the test directory to a different variant.
 * Copies the variant file over `contract.prisma` so the PSL-backed config picks it up.
 */
export function swapPslContract(ctx: JourneyContext, variant: PslContractVariant): void {
  const src = pslContractFixtures[variant];
  const dest = join(ctx.testDir, 'contract.prisma');
  copyFileSync(src, dest);
}

// ---------------------------------------------------------------------------
// Command execution
// ---------------------------------------------------------------------------

/** Options for controlling the test environment when running a CLI command. */
export interface RunCommandOptions {
  /** Simulate piped stdout (isTTY=false), which receives the command's data lines. Default: true (interactive). */
  readonly isTTY?: boolean;
}

/**
 * What a step run through the engine reports. A superset of
 * {@link CommandResult}, so a wrapper can move onto the engine without every
 * journey that calls it changing at once.
 */
export interface EngineCommandResult extends CommandResult {
  readonly events: readonly EngineEvent[];
  readonly envelope: Envelope | undefined;
  readonly presented: PresentedResult<unknown> | undefined;
}

/** Runs one journey step through the engine's own harness. */
export async function runOnEngine(
  ctx: JourneyContext,
  argv: readonly string[],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runCommandOnEngine(ctx, argv, options);
}

// ---------------------------------------------------------------------------
// Command runners (one per CLI command)
// ---------------------------------------------------------------------------

export async function runContractEmit(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['contract', 'emit', ...extraArgs], options);
}

/** Consents to replacing the `contract.prisma` a PSL journey starts with, which infer writes over. */
export async function runContractInfer(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(
    ctx,
    ['contract', 'infer', '--confirm', 'contract.prisma', ...extraArgs],
    options,
  );
}

export async function runContractPrint(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['contract', 'print', ...extraArgs], options);
}

export async function runDbInit(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['db', 'init', ...extraArgs], options);
}

export async function runDbUpdate(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['db', 'update', ...extraArgs], options);
}

export async function runDbVerify(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['db', 'verify', ...extraArgs], options);
}

export async function runDbSign(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['db', 'sign', ...extraArgs], options);
}

export async function runDbSchema(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['db', 'schema', ...extraArgs], options);
}

export async function runMigrationPlan(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'plan', ...extraArgs], options);
}

export async function runMigrationNew(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'new', ...extraArgs], options);
}

/**
 * Authors a migration by hand: `migration new` scaffolds `migration.ts`, the given source replaces the body of its `operations` array, and `migration.ts` is run to write `ops.json` and `migration.json`. `origin` is the target hash of the migration the new one chains from, which `migration new` needs whenever migrations exist and no `db` ref names the origin. Returns the directory name and the self-emit result, which carries the error when building the operations fails.
 */
export async function authorMigration(
  ctx: JourneyContext,
  name: string,
  operationsSource: string,
  origin: string,
): Promise<{ readonly dirName: string; readonly emit: CommandResult }> {
  const scaffold = await runMigrationNew(ctx, ['--name', name, '--from', origin]);
  if (scaffold.exitCode !== 0) {
    throw new Error(`authorMigration: migration new failed: ${scaffold.stderr}`);
  }
  const dirName = latestMigrationDirName(ctx);
  const migrationTsPath = join(appMigrationsDir(ctx), dirName, 'migration.ts');
  const scaffolded = readFileSync(migrationTsPath, 'utf-8');
  const authored = scaffolded.replace(
    /return \[[\s\S]*?\];/,
    () => `return [\n      ${operationsSource},\n    ];`,
  );
  if (authored === scaffolded) {
    throw new Error('authorMigration: the scaffold has no operations array to fill');
  }
  writeFileSync(migrationTsPath, authored, 'utf-8');
  const emit = await selfEmitMigration(ctx, ['--dir', join(appMigrationsDir(ctx), dirName)]);
  return { dirName, emit };
}

export async function runMigrate(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['db', 'migrate', ...extraArgs], options);
}

export async function runMigrationStatus(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'status', ...extraArgs], options);
}

export async function runMigrationShow(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'show', ...extraArgs], options);
}

export async function runMigrationLog(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'log', ...extraArgs], options);
}

export async function runMigrationList(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'list', ...extraArgs], options);
}

export async function runMigrationGraph(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'graph', ...extraArgs], options);
}

export async function runMigrationCheck(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'check', ...extraArgs], options);
}

// The generator emits `import endContract from '<specifier>' with { type: "json" };`
// (double-quoted attribute value via JSON.stringify), where `<specifier>` is
// the contract snapshot store path (e.g. `../../snapshots/<hex>/contract.json`).
// Capture the specifier so the injected block re-imports the same store entry
// regardless of the migration package's depth. Match either quote style so
// the helper is robust to formatting.
const END_CONTRACT_JSON_IMPORT_RE =
  /import endContract from '([^']+)' with \{ type: ["']json["'] \};\r?\n/;

// The generator's class header carries the `<Start, End>` / `<never, End>`
// generics (post TML-2892). Match the header up to the opening brace.
const MIGRATION_CLASS_HEADER_RE = /export default class M extends Migration(?:<[^>]*>)? \{/;

/**
 * Planner scaffolds import the end contract from its `migrations/snapshots/<hex>/contract.json`
 * store entry as `endContract` and derive their from/to from it via the
 * `Migration` base. This helper rewrites the scaffold for the journey test's
 * runtime apply: it drops the raw-JSON import, deserializes the contract
 * (runtime SQL qualification needs a hydrated Postgres schema namespace with
 * `qualifyTable`), and wires a `db = sqlBuilder(...)` the filled-in dataTransform
 * closures use. The deserialized contract is bound back to `endContract`, so
 * the scaffold's `endContractJson = endContract` field still resolves (and
 * the base still derives `describe()` from its `storage.storageHash`).
 */
export function injectMigrationSqlDbSetup(scaffold: string): string {
  const match = END_CONTRACT_JSON_IMPORT_RE.exec(scaffold);
  const endContractSpecifier = match?.[1];
  if (endContractSpecifier === undefined) {
    throw new Error(
      'injectMigrationSqlDbSetup: scaffold does not contain the expected ' +
        '`import endContract from \'<specifier>\' with { type: "json" };` line — ' +
        'the CLI-emitted scaffold shape changed.',
    );
  }
  const block = [
    `import endContractJson from '${endContractSpecifier}' with { type: 'json' };`,
    `import { PostgresContractSerializer } from '@internal/target-postgres/runtime';`,
    `import postgresAdapter from '@internal/adapter-postgres/runtime';`,
    `import { sql as sqlBuilder } from '@internal/sql-builder/runtime';`,
    `import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';`,
    `import postgresTarget from '@internal/target-postgres/runtime';`,
    '',
    'const endContract = new PostgresContractSerializer().deserializeContract(endContractJson);',
    '',
    'const db = sqlBuilder({',
    '  context: createExecutionContext({',
    '    contract: endContract,',
    '    stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),',
    '  }),',
    '});',
    '',
  ].join('\n');
  return scaffold
    .replace(END_CONTRACT_JSON_IMPORT_RE, '')
    .replace(MIGRATION_CLASS_HEADER_RE, (header) => `${block}${header}`);
}

/**
 * Runs a migration package's `migration.ts` in-process so it writes its own
 * `ops.json` and attested `migration.json` into the package directory
 * (self-emission; see {@link runMigrationFile}).
 *
 * Accepts a trailing `--dir <path>` pair (relative to `ctx.testDir`) naming
 * the migration package whose `migration.ts` to run. Any other arguments are
 * forwarded to the migration-file CLI so tests can pass flags like
 * `--dry-run`.
 */
export async function selfEmitMigration(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
): Promise<CommandResult> {
  const args = [...extraArgs];
  const dirIdx = args.indexOf('--dir');
  if (dirIdx < 0 || dirIdx === args.length - 1) {
    throw new Error(
      'selfEmitMigration requires `--dir <migration-dir>` so we know which migration.ts to execute',
    );
  }
  const dirArg = args[dirIdx + 1]!;
  args.splice(dirIdx, 2);

  const migrationTs = isAbsolute(dirArg)
    ? join(dirArg, 'migration.ts')
    : join(ctx.testDir, dirArg, 'migration.ts');
  return runMigrationFile(migrationTs, args, ctx.testDir);
}

/** Runs the `migration.ts` of `migrationDir` again, and expects it to write the same `ops.json`. */
export async function expectMigrationTsReproducesOps(
  ctx: JourneyContext,
  migrationDir: string,
  label: string,
): Promise<void> {
  const opsPath = join(migrationDir, 'ops.json');
  const written = readFileSync(opsPath, 'utf-8');
  const emitted = await selfEmitMigration(ctx, ['--dir', migrationDir, '--config', ctx.configPath]);
  expect(
    emitted.exitCode,
    `${label}: node migration.ts: ${emitted.stdout}\n${emitted.stderr}`,
  ).toBe(0);
  expect(
    readFileSync(opsPath, 'utf-8'),
    `${label}: a re-run of migration.ts reproduces ops.json`,
  ).toBe(written);
}

/**
 * Follows a message that says to run a migration's `migration.ts` with node: runs `node migration.ts` inside `packageDir`, the migration package directory, as a user would.
 */
export function runPrintedSelfEmit(message: string, packageDir: string): CommandResult {
  if (!/\bnode on that migration\.ts\b/.test(message)) {
    return {
      exitCode: -1,
      stdout: '',
      stderr: `the message does not say to run node on that migration.ts: ${message}`,
    };
  }
  const run = spawnSync(process.execPath, ['migration.ts'], { cwd: packageDir, encoding: 'utf-8' });
  return { exitCode: run.status ?? -1, stdout: run.stdout, stderr: run.stderr };
}

/**
 * Runs `migration plan` (which scaffolds a draft migration.ts), then runs
 * that migration.ts in-process so it writes its own ops.json and
 * migration.json (self-emission; see {@link runMigrationFile}).
 *
 * Returns the plan result (so JSON callers still see the plan's stdout). If
 * plan fails, the self-emit is skipped. If the self-emit fails, the returned
 * result carries that failure via `exitCode`/`stderr`.
 */
export async function planMigrationAndSelfEmit(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
): Promise<EngineCommandResult> {
  const planResult = await runMigrationPlan(ctx, extraArgs);
  if (planResult.exitCode !== 0) return planResult;
  const latest = getLatestMigrationDir(ctx);
  if (!latest) return planResult;
  const emitResult = await selfEmitMigration(ctx, ['--dir', join(appMigrationsDir(ctx), latest)]);
  if (emitResult.exitCode !== 0) {
    return {
      ...planResult,
      exitCode: emitResult.exitCode,
      stderr: `${planResult.stderr}\n[planMigrationAndSelfEmit] migration.ts self-emit failed (exit ${emitResult.exitCode}):\n${emitResult.stderr}`,
    };
  }
  return planResult;
}

export async function runRef(
  ctx: JourneyContext,
  subcommandArgs: readonly string[],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['migration', 'ref', ...subcommandArgs], options);
}

/**
 * Runs `contract emit` against a config file the test wrote itself — including
 * files that do not evaluate, which settle as the run's error rather than
 * failing the harness.
 */
export async function runContractEmitWithConfig(
  testDir: string,
  configPath: string,
  extraArgs: readonly string[] = [],
): Promise<EngineCommandResult> {
  return runCommandOnEngine({ testDir, configPath }, ['contract', 'emit', ...extraArgs]);
}

export async function runFormat(
  ctx: JourneyContext,
  extraArgs: readonly string[] = [],
  options?: RunCommandOptions,
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['contract', 'format', ...extraArgs], options);
}

/**
 * Runs a command with explicit --db flag (for connection error tests).
 */
export async function runDbVerifyWithDb(
  ctx: JourneyContext,
  dbUrl: string,
  extraArgs: readonly string[] = [],
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, ['db', 'verify', '--db', dbUrl, ...extraArgs]);
}

// ---------------------------------------------------------------------------
// JSON parsing helper
// ---------------------------------------------------------------------------

/**
 * The `--json` document a step produced. A step run through the engine
 * carries it as the presented result when the handler presented; a step that
 * settled without presenting (a config or orchestration error) carries the
 * document in its envelope — under `result` when the command completed and
 * under `error` when it did not.
 */
export function parseJsonOutput<T = Record<string, unknown>>(result: EngineCommandResult): T {
  if (result.presented !== undefined) {
    return (result.presented.presentation.json ?? result.presented.data) as T;
  }
  const envelope = result.envelope;
  if (envelope === undefined) {
    throw new Error(`Step produced no envelope (exit ${result.exitCode}):\n${result.stderr}`);
  }
  return (envelope.ok ? envelope.result : envelope.error) as T;
}

/**
 * The document an engine-run step presented — what `--json` would print as the
 * envelope's `result` — without parsing stdout.
 */
export function engineDocument<T = Record<string, unknown>>(run: EngineCommandResult): T {
  const presented = run.presented;
  if (presented === undefined) {
    throw new Error(`Step never presented a result (exit ${run.exitCode}):\n${run.stderr}`);
  }
  return presented.data as T;
}

/**
 * The dotted codes of the findings an engine-run step carried on its envelope.
 * Throws on a step that errored rather than reporting no findings — an empty
 * list has to mean "settled with none", or `toEqual([])` would pass against a
 * run that never presented at all.
 */
export function engineDiagnosticCodes(run: EngineCommandResult): readonly string[] {
  const presented = run.presented;
  if (presented === undefined) {
    throw new Error(`Step never presented a result (exit ${run.exitCode}):\n${run.stderr}`);
  }
  return presented.diagnostics.map((diagnostic) => diagnostic.code);
}

/** The findings an engine-run step carried on its envelope. Throws on a step that never presented a result. */
export function engineDiagnostics(run: EngineCommandResult): readonly Diagnostic[] {
  const presented = run.presented;
  if (presented === undefined) {
    throw new Error(`Step never presented a result (exit ${run.exitCode}):\n${run.stderr}`);
  }
  return presented.diagnostics;
}

/** A schema issue as the journeys assert it: where it is, what kind of node, and whether it is missing, extra or different. */
export interface ExpectedVerifyIssue {
  readonly path: readonly string[];
  readonly nodeKind: string;
  readonly outcome: ReturnType<typeof issueOutcome>;
}

/** A schema issue in a `db verify --json` result. */
export type DbVerifyIssueJson = Omit<SchemaDiffIssue, 'explanation'>;

/** The `--json` result of `db verify`. */
export interface DbVerifyJson {
  readonly mode: 'full' | 'signature-only' | 'schema-only';
  readonly outcome: 'match' | 'signature-mismatch' | 'schema-drift';
  readonly contract: { readonly storageHash: string; readonly profileHash?: string };
  readonly target: { readonly familyId: string; readonly id: string };
  readonly signature?: {
    readonly storageHash?: string;
    readonly profileHash?: string;
  };
  readonly schemaVerification: 'performed' | 'skipped';
  readonly strict?: boolean;
  readonly spaces?: readonly {
    readonly spaceId: string;
    readonly issues: readonly DbVerifyIssueJson[];
    readonly warnings: readonly DbVerifyIssueJson[];
  }[];
  readonly unclaimed?: readonly string[];
  readonly missingCodecs?: readonly string[];
  readonly codecCoverageSkipped?: boolean;
}

/** Every schema issue a `db verify --json` run reported, across its contract spaces. */
export function dbVerifyIssues(run: EngineCommandResult): readonly DbVerifyIssueJson[] {
  return (parseJsonOutput<DbVerifyJson>(run).spaces ?? []).flatMap((space) => space.issues);
}

/**
 * Asserts that `db verify --schema-only --strict` ran in strict mode and reported exactly `expectedIssues` and no warnings. Strict mode is what makes a live column or constraint the contract leaves out an issue.
 */
export async function expectStrictVerifyIssues(
  ctx: JourneyContext,
  subject: string,
  expectedIssues: readonly ExpectedVerifyIssue[] = [],
): Promise<void> {
  const result = await runDbVerify(ctx, ['--schema-only', '--strict', '--json']);
  const document = engineDocument<DbVerifyJson>(result);
  const spaces = document.spaces ?? [];
  expect(
    {
      outcome: document.outcome,
      strict: document.strict,
      issues: spaces.flatMap((space) =>
        space.issues.map((issue) => ({
          path: issue.path,
          nodeKind: (issue.expected ?? issue.actual)?.nodeKind,
          outcome: issueOutcome(issue),
        })),
      ),
      warnings: spaces.flatMap((space) => space.warnings),
    },
    `${subject}: db verify --schema-only --strict\n${stripAnsi(result.stderr)}`,
  ).toEqual({
    outcome: expectedIssues.length === 0 ? 'match' : 'schema-drift',
    strict: true,
    issues: expectedIssues,
    warnings: [],
  });
}

export { EMPTY_CONTRACT_HASH };

/** A migration in a `migration status --json` result. `from` is absent for a baseline; `status` when the migration is on neither side of the path. */
export interface MigrationStatusMigrationJson {
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from?: string;
  readonly to: string;
  readonly createdAt: string;
  readonly providedInvariants: readonly string[];
  readonly operationCount: number;
  readonly refs: readonly string[];
  readonly status?: 'applied' | 'pending';
}

export type MigrationStatusState = 'up-to-date' | 'pending' | 'no-path';

export type MigrationStatusOrigin =
  | 'signed'
  | 'unsigned'
  | 'signature-not-in-graph'
  | 'given'
  | 'unknown';

export interface MigrationStatusSpaceJson {
  readonly spaceId: string;
  readonly origin: MigrationStatusOrigin;
  readonly state?: MigrationStatusState;
  readonly currentContract?: string;
  readonly targetContract: string;
  readonly migrations: readonly MigrationStatusMigrationJson[];
}

/** The `--json` result of `migration status`. Its findings are the envelope's diagnostics: read them with {@link engineDiagnostics}. */
export interface MigrationStatusJson {
  readonly spaces: readonly MigrationStatusSpaceJson[];
  readonly policyDifferences?: readonly {
    readonly setting: string;
    readonly declared: string | readonly string[];
    readonly inForce: string | readonly string[];
  }[];
}

export function readEmittedContractStorageHash(ctx: JourneyContext): string {
  const contractJson = JSON.parse(readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8')) as {
    storage: { storageHash: string };
  };
  return contractJson.storage.storageHash;
}

/**
 * The primary error an errored engine run settled with. An errored run
 * presents nothing, so its error is read from the envelope rather than from
 * a presented document.
 */
export function engineError(result: EngineCommandResult): Diagnostic | undefined {
  const envelope = result.envelope;
  if (envelope === undefined || envelope.ok) {
    return undefined;
  }
  return envelope.error;
}

export function parseMigrationStatusJson(result: EngineCommandResult): MigrationStatusJson {
  return parseJsonOutput<MigrationStatusJson>(result);
}

export function migrationStatusAppSpace(
  json: MigrationStatusJson,
  spaceId = 'app',
): MigrationStatusSpaceJson {
  const space = json.spaces.find((entry) => entry.spaceId === spaceId);
  if (space === undefined) {
    throw new Error(`status JSON has no space ${spaceId}`);
  }
  return space;
}

// ---------------------------------------------------------------------------
// Migration directory helpers
// ---------------------------------------------------------------------------

/**
 * Path of the app subspace's migrations directory under the journey
 * test root (`migrations/app/`).
 */
export function appMigrationsDir(ctx: JourneyContext): string {
  return join(ctx.testDir, ctx.migrationsDir ?? 'migrations', 'app');
}

/**
 * Returns sorted list of migration directory names in the journey's
 * `migrations/app/` dir (the app subspace).
 */
export function getMigrationDirs(ctx: JourneyContext): string[] {
  const migrationsDir = appMigrationsDir(ctx);
  if (!existsSync(migrationsDir)) return [];
  return readdirSync(migrationsDir)
    .filter((d) => !d.startsWith('.') && d !== 'refs')
    .filter((d) => statSync(join(migrationsDir, d)).isDirectory())
    .sort();
}

/**
 * Returns the most recently created migration directory name (by mtime).
 *
 * Mtime-based selection is more robust than alphabetical sorting: two
 * migrations planned in the same minute share the `YYYYMMDDTHHMM_` prefix,
 * and alphabetical tie-break falls through to the slug. A newly-planned
 * migration whose slug sorts earlier than an existing sibling would be
 * mis-identified as "not the latest" if we just used `sort().at(-1)`. The
 * on-disk mtime always reflects the actual creation order.
 */
/**
 * The newest migration directory's name — what a user reads out of
 * `migrations/app/` to continue planning from the tip (`--from <dir>`
 * resolves to that migration's destination contract). Throws when the
 * journey has no migrations yet, so call sites can pass it straight into
 * argv.
 */
export function latestMigrationDirName(ctx: JourneyContext): string {
  const latest = getLatestMigrationDir(ctx);
  if (latest === undefined) {
    throw new Error('latestMigrationDirName: the journey has no migration directories yet');
  }
  return latest;
}

/**
 * The destination contract hash of the newest migration — what `migration new
 * --from` takes when a journey has no `db` ref (plain `migrate` never writes one).
 */
export function latestMigrationToHash(ctx: JourneyContext): string {
  const manifestPath = join(appMigrationsDir(ctx), latestMigrationDirName(ctx), 'migration.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as { to: string };
  return manifest.to;
}

export function getLatestMigrationDir(ctx: JourneyContext): string | undefined {
  const dirs = getMigrationDirs(ctx);
  if (dirs.length === 0) return undefined;
  const migrationsDir = appMigrationsDir(ctx);
  const createdAtOf = (dir: string): string => {
    const manifestPath = join(migrationsDir, dir, 'migration.json');
    if (!existsSync(manifestPath)) return '';
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as { createdAt?: string };
    return manifest.createdAt ?? '';
  };
  // Newest by the manifest's own createdAt (directory mtime ties on coarse
  // filesystems, and the minute-precision dir-name prefix cannot break a
  // same-minute tie); equal timestamps fall back to the lexicographically
  // last dir name so the choice is deterministic either way.
  let newest = dirs[0]!;
  let newestCreatedAt = createdAtOf(newest);
  for (let i = 1; i < dirs.length; i++) {
    const dir = dirs[i]!;
    const createdAt = createdAtOf(dir);
    if (createdAt > newestCreatedAt || (createdAt === newestCreatedAt && dir > newest)) {
      newestCreatedAt = createdAt;
      newest = dir;
    }
  }
  return newest;
}

// ---------------------------------------------------------------------------
// SQL helper
// ---------------------------------------------------------------------------

/**
 * Executes raw SQL against the journey's database using connect-execute-disconnect.
 * Respects PGlite's single-connection constraint.
 */
export async function sql(
  connectionString: string,
  query: string,
  params?: unknown[],
): Promise<{ rows: Record<string, unknown>[] }> {
  return withClient(connectionString, async (client) => {
    const result = await client.query(query, params);
    return { rows: result.rows as Record<string, unknown>[] };
  });
}

/**
 * Adds the pgvector package to a journey project's config, as a user who wants its types would.
 *
 * Lives here rather than in the test that uses it because it edits the config
 * this module wrote, by matching the import line the fixture template carries.
 * The two have to agree on that line's exact text, so they belong together.
 */
export function declarePgvectorExtension(ctx: JourneyContext): void {
  const familyImport = "import sql from '@internal/family-sql/control';";
  const config = readFileSync(ctx.configPath, 'utf-8');
  const next = config
    .replace(
      familyImport,
      `${familyImport}\nimport pgvector from '@internal/extension-pgvector/control';`,
    )
    .replace('extensions: []', 'extensions: [pgvector]');
  writeFileSync(ctx.configPath, next);
}
