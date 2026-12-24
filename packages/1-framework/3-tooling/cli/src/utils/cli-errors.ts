/**
 * Re-export all domain error factories from @internal/errors for convenience.
 * CLI-specific errors (e.g., Commander argument validation in the main CLI, or
 * clipanion parse errors in the migration-file CLI) can be added here if needed.
 */
export type { CliErrorConflict, CliErrorEnvelope } from '@internal/errors/control';

import {
  CliStructuredError,
  errorConfigFileNotFound,
  errorConfigValidation,
  errorContractConfigMissing,
  errorContractMissingExtensions,
  errorContractValidationFailed,
  errorDatabaseConnectionRequired,
  errorDriverRequired,
  errorFileNotFound,
  errorInvalidOutputFormat,
  errorMigrationCliInvalidConfigArg,
  errorMigrationCliUnknownFlag,
  errorMigrationPlanningFailed,
  errorOutputFormatMutex,
  errorQueryRunnerFactoryRequired,
  errorTargetMigrationNotSupported,
  errorUnexpected,
} from '@internal/errors/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { formatMigrationDirName } from '@internal/migration-tools/migration-reading';
import type {
  RefResolutionError,
  RefResolutionNotFound,
} from '@internal/migration-tools/ref-resolution';
import { ifDefined } from '@internal/utils/defined';
import type { Diagnostic, NextAction } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import {
  historyEndDirectories,
  type MigrationPlanArguments,
  migrationPlanChoice,
  migrationPlansFromHistoryEnds,
  type PlanSpace,
  refsInGraph,
} from '../control-api/operations/plan-arguments';
import { shellQuoted, statementFlag } from '../control-api/statements/statement-flag';
import type { StatementText } from '../control-api/statements/statement-text';
import {
  actionsAsText,
  chooseAction,
  DATABASE_REF,
  editFileAction,
  runCommandAction,
} from './next-actions';
import {
  adoptFirstAction,
  type CliInvocation,
  CONTRACT_PLACEHOLDER,
  cliCommand,
  dbMigrateRerun,
  dbMigrateToEmitted,
  noSignatureText,
  onlyWhenEmpty,
  planAction,
  printedChoicePlan,
  printedPath,
  printedPlan,
  printedWayToTarget,
  quotedPlan,
  refSetToNewMigration,
  selfEmitCommand,
  withoutStatements,
  writtenMigrationRunCommand,
} from './printed-command';

export {
  errorRuntime,
  errorSignatureMismatch,
  errorSignatureMissing,
  errorTargetMismatch,
} from '@internal/errors/execution';
export {
  errorMigrationFileMissing,
  errorMigrationInvalidDefaultExport,
  errorMigrationPlanNotArray,
  errorUnfilledPlaceholder,
  placeholder,
} from '@internal/errors/migration';

import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import type { DbSignSpaceResult } from '../orm/output/db-check';

export {
  CliStructuredError,
  errorConfigFileNotFound,
  errorConfigValidation,
  errorContractConfigMissing,
  errorContractMissingExtensions,
  errorContractValidationFailed,
  errorDatabaseConnectionRequired,
  errorDriverRequired,
  errorFileNotFound,
  errorInvalidOutputFormat,
  errorMigrationCliInvalidConfigArg,
  errorMigrationCliUnknownFlag,
  errorMigrationPlanningFailed,
  errorOutputFormatMutex,
  errorQueryRunnerFactoryRequired,
  errorTargetMigrationNotSupported,
  errorUnexpected,
};

/**
 * A CLI-raised error that carries the typed remediation as well as the prose.
 * Only the CLI knows which invocation fixes a failure, so only errors raised
 * here spell one; the foundation classes every library also raises keep
 * carrying `code`, `why` and `fix` alone.
 *
 * `nextActions` is required. `fix` is the same advice as prose, which the
 * commander shell still renders and the handler boundary drops in favour of
 * `nextActions`; it is left out when there is no advice.
 */
export class ActionableCliError extends CliStructuredError {
  override readonly nextActions: readonly NextAction[];

  constructor(
    code: `${string}.${string}`,
    summary: string,
    options: {
      readonly why?: string;
      readonly fix?: string;
      readonly nextActions: readonly NextAction[];
      readonly meta?: Record<string, unknown>;
      readonly docsUrl?: string;
      readonly cause?: unknown;
      readonly diagnostics?: readonly Diagnostic[];
    },
  ) {
    super(code, summary, options);
    this.nextActions = options.nextActions;
  }
}

/**
 * A command that accepts a contract reference both as a positional and as a
 * flag was given both. Structured rather than a bare stderr line, so a script
 * sees the same envelope every other invocation failure produces.
 */
export function errorContractArgConflict(options: {
  readonly positional: string;
  readonly flag: string;
}): ActionableCliError {
  const fix =
    'Pass the contract reference once — either as the positional argument or as --contract.';
  return new ActionableCliError(
    'CLI.CONTRACT_ARG_CONFLICT',
    'Cannot specify both a positional contract argument and --contract',
    {
      why: `The positional argument names "${options.positional}" and --contract names "${options.flag}"; there is no rule for which wins.`,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { positional: options.positional, flag: options.flag },
    },
  );
}

/**
 * A command was told both which ref to advance and not to advance any ref.
 * Same envelope as the positional/flag contract conflict, so a script sees
 * every invocation conflict in one shape.
 */
export function errorAdvanceRefArgConflict(options: {
  readonly advanceRef: string;
}): ActionableCliError {
  const fix = 'Pass either --advance-ref <name> or --no-advance-ref, not both.';
  return new ActionableCliError(
    'CLI.ADVANCE_REF_ARG_CONFLICT',
    'Cannot specify both --advance-ref and --no-advance-ref',
    {
      why: `--advance-ref names "${options.advanceRef}" while --no-advance-ref asks for no ref to be written; there is no rule for which wins.`,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { advanceRef: options.advanceRef },
    },
  );
}

/**
 * `db migrate --advance-ref <name>` targets the empty contract, which a ref cannot name, so the ref
 * could never be written. Raised before anything is applied.
 */
export function errorRefTargetEmpty(options: {
  readonly name: string;
  readonly rerunWithoutRef: string;
}): ActionableCliError {
  return new ActionableCliError(
    'MIGRATION.REF_TARGET_EMPTY',
    `Cannot advance ref "${options.name}" to the empty contract`,
    {
      why: 'This run would bring the database to the empty contract. The empty contract is where the planner starts, not a contract a ref can name, so the ref could never be written. Nothing was applied.',
      fix: 'Run the command again without --advance-ref.',
      nextActions: [runCommandAction('Apply without advancing a ref', options.rerunWithoutRef)],
      meta: { ref: { name: options.name } },
    },
  );
}

/** A ref `db sign` meant to advance, and why writing it or its snapshot failed. */
export interface UnwrittenRef {
  readonly space: string;
  readonly name: string;
  readonly hash: string;
  readonly reason: string;
}

function quotedSpaces(spaces: readonly string[]): string {
  return spaces.map((space) => `"${space}"`).join(', ');
}

function notSignedSentence(
  spaces: readonly string[],
  because: string,
  becausePlural: string,
): string {
  if (spaces.length === 0) return '';
  return spaces.length === 1
    ? ` Space ${quotedSpaces(spaces)} was not signed, because ${because}.`
    : ` Spaces ${quotedSpaces(spaces)} were not signed, because ${becausePlural}.`;
}

/**
 * `db sign` wrote the signatures, then failed to write one or more refs or their snapshots. The database is signed; running the command again writes the refs. The error also names the spaces it did not sign: those whose schema failed verification, those whose signature changed while it ran, and those whose signature lacks invariants their head ref requires, and it carries each of those spaces' findings.
 */
/**
 * `db sign` left at least one space unsigned. Each space's finding is a diagnostic; `meta.spaces` says how every
 * space ended, the signed ones too.
 */
export function errorSignSpacesNotSigned(options: {
  readonly summary: string;
  readonly spaces: readonly DbSignSpaceResult[];
  readonly advancedRefs: readonly {
    readonly spaceId: string;
    readonly name: string;
    readonly hash: string;
  }[];
  readonly diagnostics: readonly Diagnostic[];
}): ActionableCliError {
  return new ActionableCliError('MIGRATION.SIGN_SPACES_NOT_SIGNED', options.summary, {
    why: 'db sign signs a space only when its live schema satisfies its contract, its signature records the invariants its head ref requires, and no other process changes its signature while db sign runs. Each space it did not sign has a diagnostic that says why.',
    nextActions: [],
    meta: { spaces: options.spaces, advancedRefs: options.advancedRefs },
    diagnostics: options.diagnostics,
  });
}

export function errorSignRefsNotWritten(options: {
  readonly signedSpaces: readonly string[];
  readonly failedSpaces: readonly string[];
  /** Spaces not signed because the database does not provide what their contracts require. */
  readonly lackingSpaces: readonly string[];
  readonly conflictSpaces: readonly string[];
  readonly refusedSpaces: readonly {
    readonly space: string;
    readonly missingInvariants: readonly string[];
  }[];
  readonly unwrittenRefs: readonly UnwrittenRef[];
  readonly advancedRefs: readonly {
    readonly space: string;
    readonly name: string;
    readonly hash: string;
  }[];
  readonly rerunCommand: string;
  /** Undefined when the database is refused in this run, since `db migrate` would refuse it too. */
  readonly migrateCommand: string | undefined;
  readonly diagnostics: readonly Diagnostic[];
  readonly cause: unknown;
}): ActionableCliError {
  const {
    signedSpaces,
    failedSpaces,
    lackingSpaces,
    conflictSpaces,
    refusedSpaces,
    unwrittenRefs,
    rerunCommand,
  } = options;
  const signatures =
    signedSpaces.length === 1
      ? `the contract signature of space ${quotedSpaces(signedSpaces)} holds its contract`
      : `the contract signatures of spaces ${quotedSpaces(signedSpaces)} hold their contracts`;
  const notSigned =
    notSignedSentence(
      failedSpaces,
      'its schema does not satisfy its contract',
      'their schemas do not satisfy their contracts',
    ) +
    notSignedSentence(
      lackingSpaces,
      'the database does not provide what its contract requires',
      'the database does not provide what their contracts require',
    ) +
    notSignedSentence(
      conflictSpaces,
      'its signature changed while db sign ran',
      'their signatures changed while db sign ran',
    ) +
    notSignedSentence(
      refusedSpaces.map(({ space }) => space),
      'its signature does not record invariants its head ref requires',
      'their signatures do not record invariants their head refs require',
    );
  const refs = unwrittenRefs
    .map((ref) => `ref "${ref.name}" of space "${ref.space}" (${ref.reason})`)
    .join('; ');
  const count = unwrittenRefs.length;
  return new ActionableCliError(
    'MIGRATION.SIGN_REFS_NOT_WRITTEN',
    `Database signed, but ${count} ${count === 1 ? 'ref was' : 'refs were'} not written`,
    {
      why: `The database was signed: ${signatures}.${notSigned} These refs were not written: ${refs}.`,
      fix: `Fix what stopped the write, then run \`${rerunCommand}\` again: the signatures already hold the contracts, so it writes only the refs.`,
      nextActions: [
        runCommandAction('Sign again to write the refs that were not written', rerunCommand),
        ...(refusedSpaces.length === 0 || options.migrateCommand === undefined
          ? []
          : [
              runCommandAction(
                'Run the migrations that provide the missing invariants, then sign again',
                options.migrateCommand,
              ),
            ]),
      ],
      meta: {
        signedSpaces,
        failedSpaces,
        lackingSpaces,
        conflictSpaces,
        refusedSpaces: refusedSpaces.map(({ space, missingInvariants }) => ({
          spaceId: space,
          missingInvariants,
        })),
        unwrittenRefs: unwrittenRefs.map(({ space, name, hash, reason }) => ({
          spaceId: space,
          name,
          hash,
          reason,
        })),
        advancedRefs: options.advancedRefs.map(({ space, name, hash }) => ({
          spaceId: space,
          name,
          hash,
        })),
      },
      diagnostics: options.diagnostics,
      cause: options.cause,
    },
  );
}

export function errorRefSetHashNotInGraph(
  resolvedHash: string,
  reachableHashes: readonly string[],
): ActionableCliError {
  const reachableList =
    reachableHashes.length > 0 ? reachableHashes.join(', ') : '(none — migration graph is empty)';
  const fix =
    reachableHashes.length > 0
      ? 'Set the ref to the `to` hash of an on-disk migration; `{bin} migration list` shows them.'
      : 'Run `{bin} migration plan` first.';
  const nextActions =
    reachableHashes.length > 0
      ? [
          runCommandAction(
            'List the migrations and their destination hashes',
            '{bin} migration list',
          ),
          chooseAction('Set the ref to the `to` hash of one of them'),
        ]
      : [runCommandAction('Plan the first migration', '{bin} migration plan')];
  return new ActionableCliError(
    'MIGRATION.HASH_NOT_IN_GRAPH',
    `Resolved contract hash is not in the migration graph: ${resolvedHash}`,
    {
      why:
        reachableHashes.length > 0
          ? `The migration graph reaches ${reachableList}; resolved ${resolvedHash} isn't a graph node.`
          : 'The migration graph is empty — no hashes reachable.',
      fix,
      nextActions,
      meta: {
        storageHash: resolvedHash,
        reachableHashes: [...reachableHashes],
      },
    },
  );
}

export function errorRefSetEmptySentinel(input: string, hash: string): ActionableCliError {
  const fix =
    'Point the ref at a contract a migration leads to; `{bin} migration list` shows them.';
  return new ActionableCliError(
    'MIGRATION.REF_SET_EMPTY_SENTINEL',
    `A ref cannot point at the empty contract: "${input}"`,
    {
      why: `"${input}" names the empty contract, the state of a database before any migration. \`migration ref set\` points a ref only at a contract a migration leads to.`,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { input, storageHash: hash },
    },
  );
}

/**
 * `--legend` was combined with a machine-readable or silent output flag.
 * The legend is human-only decoration on stderr.
 */
export function errorLegendHumanOnly(
  conflictingFlag: '--json' | '--dot' | '--quiet',
): ActionableCliError {
  return new ActionableCliError(
    'MIGRATION.LEGEND_HUMAN_ONLY',
    '`--legend` is only available for human-readable output',
    {
      why: `\`--legend\` prints a glyph key to stderr and cannot be combined with ${conflictingFlag}.`,
      fix: `Omit ${conflictingFlag} to print the legend alongside the tree, or omit --legend when using ${conflictingFlag}.`,
      nextActions: [
        chooseAction(`Omit ${conflictingFlag} to print the legend alongside the tree`),
        chooseAction(`Or omit --legend when using ${conflictingFlag}`),
      ],
      meta: {
        conflictingFlag,
      },
    },
  );
}

/**
 * `--space <id>` was given a value that doesn't satisfy the contract-space
 * naming rule (`[a-z][a-z0-9_-]{0,63}` per `isValidSpaceId`). Fires before
 * any fs work — the input is syntactically rejected the same way an on-disk
 * directory with that name would be skipped by the enumerator.
 */
export function errorInvalidSpaceId(spaceId: string): ActionableCliError {
  return new ActionableCliError(
    'MIGRATION.INVALID_SPACE_ID',
    `Invalid contract space id: ${spaceId}`,
    {
      why: 'Contract space ids must match [a-z][a-z0-9_-]{0,63} (lowercase, starts with a letter, max 64 characters — the rule applied to every on-disk space directory).',
      fix: 'Pass a space id that matches the directory naming rule, or omit --space to list every space.',
      nextActions: [
        chooseAction('Pass a space id matching [a-z][a-z0-9_-]{0,63}'),
        runCommandAction('Or list every space', '{bin} migration list'),
      ],
      meta: {
        spaceId,
      },
    },
  );
}

/**
 * `migration list --space <id>` was given a contract-space id that has no
 * directory under `migrations/`. Distinct from "the space exists but is
 * empty" — that path renders the empty-state line and exits 0 per the
 * slice spec § Empty-state. This error fires only when `<projectMigrationsDir>/<spaceId>`
 * does not exist on disk.
 *
 * `availableSpaces` lists the contract-space directory names actually
 * present, sorted lex-asc, so the diagnostic can suggest a near match
 * without making the user reach for `ls`.
 */
export function errorSpaceNotFound(
  spaceId: string,
  availableSpaces: readonly string[],
): ActionableCliError {
  const availableList =
    availableSpaces.length > 0
      ? availableSpaces.join(', ')
      : '(none — no contract spaces on disk yet)';
  const fix =
    availableSpaces.length > 0
      ? `Pick one of: ${availableList}. Run \`{bin} migration list\` (no --space) to see every space's migrations.`
      : 'Author a migration with `{bin} migration new` to create the first contract-space directory.';
  const nextActions =
    availableSpaces.length > 0
      ? [
          chooseAction(`Pick one of: ${availableList}`),
          runCommandAction("See every space's migrations", '{bin} migration list'),
        ]
      : [
          runCommandAction(
            'Author the first migration, which creates the contract-space directory',
            '{bin} migration new',
          ),
        ];
  return new ActionableCliError('MIGRATION.SPACE_NOT_FOUND', `Unknown contract space: ${spaceId}`, {
    why: `No directory named "${spaceId}" exists under the migrations root.`,
    fix,
    nextActions,
    meta: {
      spaceId,
      availableSpaces: [...availableSpaces],
    },
  });
}

export function errorContractTypesModuleMissing(): ActionableCliError {
  const fix =
    "A config assembled by hand sets `contract.typesModule` to a module that exports the framework's and family's contract types. If the config comes from the `defineConfig` of the package for your database, that package is older than this requirement: upgrade it to a release that sets the member.";
  return new ActionableCliError(
    'CONFIG.CONTRACT_TYPES_MODULE_MISSING',
    'Config names no contract types module',
    {
      why: 'Config.contract.typesModule is not set, so a generated contract.d.ts has no module to import the framework and family contract types from.',
      fix,
      nextActions: [editFileAction(fix)],
    },
  );
}

export function errorMigrationModuleMissing(): ActionableCliError {
  const fix =
    "A config assembled by hand sets `migrations.module` to the module that exports the target's migration helpers. If the config comes from the `defineConfig` of the package for your database, that package is older than this requirement: upgrade it to a release that sets the member.";
  return new ActionableCliError(
    'CONFIG.MIGRATION_MODULE_MISSING',
    'Config names no migration module',
    {
      why: 'Config.migrations.module is not set, so a rendered migration.ts has no module to import Migration, MigrationCLI and the operation helpers from.',
      fix,
      nextActions: [editFileAction(fix)],
    },
  );
}

/**
 * A `migration show` target resolved to a directory or a graph node, but no
 * on-disk package was loaded for it.
 */
export function errorMigrationPackageNotFound(why: string): ActionableCliError {
  return new ActionableCliError('MIGRATION.PACKAGE_NOT_FOUND', 'Migration package not found', {
    why,
    fix: 'Pass a directory name, hash prefix, or path to an on-disk app-space migration package.',
    nextActions: [
      chooseAction(
        'Pass a directory name, hash prefix, or path to an on-disk app-space migration package',
      ),
      runCommandAction('List what is on disk', '{bin} migration list'),
    ],
  });
}

/** The app space has no migration packages at all, so no target can resolve. */
export function errorNoMigrations(appMigrationsRelative: string): ActionableCliError {
  return new ActionableCliError('MIGRATION.NO_MIGRATIONS', 'No migrations found', {
    why: `No migration packages found in ${appMigrationsRelative}`,
    fix: 'Run `{bin} migration plan` to create a migration first.',
    nextActions: [runCommandAction('Create the first migration', '{bin} migration plan')],
  });
}

export function errorRefSetBundleNotFound(hash: string): ActionableCliError {
  return new ActionableCliError(
    'MIGRATION.REF_SET_BUNDLE_NOT_FOUND',
    `No migration bundle matches graph-node hash ${hash}`,
    {
      why: `The hash is a graph node but no on-disk bundle has metadata.to = ${hash}.`,
      fix: 'Run `pnpm fixtures:check`, or re-emit the migration that produces this hash so its bundle is restored.',
      nextActions: [
        runCommandAction('Restore the checked-in fixtures', 'pnpm fixtures:check'),
        chooseAction('Or re-emit the migration that produces this hash'),
      ],
      meta: {
        storageHash: hash,
      },
    },
  );
}

/**
 * The choices a refusal of `migration plan`'s origin gives, for `reason`: a plan from a contract
 * `migration plan` can start from, and the `db` ref pointed at the contract the database is at,
 * which `migration ref set` takes for any contract a migration ends at: the one there is, or one
 * `migration list` shows.
 */
function originChoices(space: PlanSpace, reason: string, invocation: CliInvocation | undefined) {
  const choice = migrationPlanChoice(space, reason);
  const recorded = [...space.graph.nodes].filter((hash) => hash !== EMPTY_CONTRACT_HASH);
  const [onlyRecorded] = recorded;
  const refSet = cliCommand(invocation, 'migration ref set', ['db', CONTRACT_PLACEHOLDER]);
  const refChoice = `Point the db ref at the contract your database is at with \`${refSet}\`, replacing ${CONTRACT_PLACEHOLDER} with ${
    recorded.length === 1 && onlyRecorded !== undefined
      ? `\`${onlyRecorded}\``
      : `a contract \`${cliCommand(invocation, 'migration list')}\` shows${
          recorded.length > 1
            ? ` (\`${cliCommand(invocation, 'migration status')}\` shows the contract the database's signature names)`
            : ''
        }`
  }`;
  return { plan: printedChoicePlan(invocation, choice, []), refChoice };
}

function planFromCommand(invocation: CliInvocation | undefined, from: string): string {
  return cliCommand(invocation, 'migration plan', ['--from', shellQuoted(from)]);
}

/** The command a refusal of its origin came from, and the flags of it a printed rerun repeats. */
export interface OriginRerun {
  readonly command: 'migration plan' | 'migration new';
  /** The `--to` it was given, which only a rerun of the same command repeats. */
  readonly to?: string | undefined;
  /** The `--name` it was given, as written. */
  readonly name?: string | undefined;
  readonly flags: readonly string[];
}

/**
 * A new migration would start at `hash`, which no migration ends at: the contract the ref
 * `refName` points at, or a contract the user named directly. `rerun` is the command that refused
 * and the flags its advice repeats; `meta` adds to the payload what the command's own refusals
 * carry, such as the `--from` it was given.
 */
export function errorContractNotInGraph(
  hash: string,
  refName: string | undefined,
  space: PlanSpace,
  options?: {
    readonly cause?: unknown;
    readonly invocation?: CliInvocation | undefined;
    readonly meta?: Readonly<Record<string, unknown>>;
    readonly rerun?: OriginRerun | undefined;
  },
): ActionableCliError {
  const invocation = options?.invocation;
  const rerun = options?.rerun ?? { command: 'migration plan', flags: [] };
  const inGraph = refsInGraph(space);
  const reachableRefs = inGraph.map(({ name }) => name);
  const starts = [
    ...new Set(inGraph.map(({ name, hash: at }) => (at === EMPTY_CONTRACT_HASH ? '@empty' : name))),
  ];
  const ends = historyEndDirectories(space);
  const advice =
    refName === undefined
      ? contractNotInGraphAdvice(starts, ends, invocation, rerun)
      : refName === 'db'
        ? dbRefNotInGraphAdvice(space, hash, invocation, rerun)
        : refNotInGraphAdvice(space, refName, invocation, rerun);
  return new ActionableCliError(
    'MIGRATION.HASH_NOT_IN_GRAPH',
    refName === undefined
      ? `Contract \`${hash}\` is not present in your migration graph`
      : `The \`${refName}\` ref points at contract \`${hash}\`, which is not present in your migration graph`,
    {
      why:
        refName === undefined
          ? `A new migration can only start from a contract that a migration ends at, and no migration in your migrations directory ends at \`${hash}\`.`
          : `A new migration can only start from a contract that a migration ends at, and no migration in your migrations directory ends at the contract the \`${refName}\` ref points at.`,
      ...advice,
      meta: {
        ...options?.meta,
        storageHash: hash,
        ...ifDefined('ref', refName === undefined ? undefined : { name: refName }),
        reachableRefs,
        historyEndDirectories: ends,
      },
      ...ifDefined('cause', options?.cause),
    },
  );
}

interface PrintedStart {
  readonly end: string;
  readonly command: string;
}

/**
 * The plans `plans` names, as `migration plan` prints them with `flags`. A plan that cannot run as
 * printed, such as one from `@empty` that carries statements, is left out; `reason` says why when
 * every one is.
 */
function printedStarts(
  plans: ReadonlyArray<{ readonly end: string; readonly plan: MigrationPlanArguments }>,
  invocation: CliInvocation | undefined,
  flags: readonly string[],
): { readonly starts: readonly PrintedStart[]; readonly reason: string } {
  const printed = plans.map(({ end, plan }) => ({
    end,
    printed: printedPlan(invocation, plan, flags),
  }));
  const reasons = printed.flatMap(({ printed: each }) =>
    each.kind === 'none' ? [each.reason] : each.kind === 'fill' ? [each.fill] : [],
  );
  return {
    starts: printed.flatMap(({ end, printed: each }) =>
      each.kind === 'runs' ? [{ end, command: each.command }] : [],
    ),
    reason: [...new Set(reasons)].join('. '),
  };
}

/**
 * The advice when no plan from the history can carry the command's statements, for `reason`: the
 * plan that runs without them, which the user can run in place of their command, or, when there is
 * none either, why.
 */
function noPlanAdvice(
  reason: string,
  plans: ReadonlyArray<{ readonly end: string; readonly plan: MigrationPlanArguments }>,
  invocation: CliInvocation | undefined,
  flags: readonly string[],
): { readonly fix: string; readonly nextActions: readonly NextAction[] } {
  const without = printedStarts(plans, invocation, withoutStatements(flags));
  const lead = `No plan from the end of your migration graph can carry the --rename, --delete, --convert or --backfill this command was given: ${reason}.`;
  if (without.starts.length === 0) {
    const fix = `${lead} ${without.reason}.`;
    return { fix, nextActions: [chooseAction(fix)] };
  }
  return {
    fix: `${lead} Plan without them ${endsText(without.starts)}.`,
    nextActions: endActions(without.starts, 'Plan without the statements'),
  };
}

/** The commands as a sentence names them: one, or a choice by the end this branch builds on. */
function endsText(starts: readonly PrintedStart[]): string {
  const [only] = starts;
  return starts.length === 1 && only !== undefined
    ? `from the end of your migration graph with \`${only.command}\``
    : `from the end this branch builds on, one of the ${starts.length} ends of your migration graph, with one of ${starts.map(({ command }) => `\`${command}\``).join(', ')}`;
}

function endActions(starts: readonly PrintedStart[], label: string): readonly NextAction[] {
  const [only] = starts;
  return starts.length === 1 && only !== undefined
    ? [runCommandAction(label, only.command)]
    : starts.map(({ end, command }) =>
        runCommandAction(
          `If this branch builds on ${end}: ${label.charAt(0).toLowerCase()}${label.slice(1)}`,
          command,
        ),
      );
}

/**
 * The `db` ref outside the graph: a migration from an end of the history to the emitted contract,
 * written by the command that refused, without its `--to`, then, when the ref is at another
 * contract, `db update`, so the development database and the ref reach it. With no connection in
 * the config, `db update` runs with `--db`, which advances no ref unless `--advance-ref` names it.
 */
function dbRefNotInGraphAdvice(
  space: PlanSpace,
  hash: string,
  invocation: CliInvocation | undefined,
  rerun: OriginRerun,
): { readonly fix: string; readonly nextActions: readonly NextAction[] } {
  const plans = migrationPlansFromHistoryEnds(space);
  const { starts, reason } =
    rerun.command === 'migration plan'
      ? printedStarts(plans, invocation, rerun.flags)
      : {
          starts: historyEndDirectories(space).map((end) => ({
            end,
            command: cliCommand(invocation, 'migration new', [
              '--from',
              shellQuoted(end),
              ...rerun.flags,
            ]),
          })),
          reason: '',
        };
  if (starts.length === 0) return noPlanAdvice(reason, plans, invocation, rerun.flags);
  const verb = rerun.command === 'migration plan' ? 'Plan' : 'Write';
  const dbUpdate = cliCommand(invocation, 'db update', ['--advance-ref', 'db']);
  const updateAfter = space.emittedHash !== hash;
  return {
    fix: `${verb} a migration to the emitted contract ${endsText(starts)}.${
      updateAfter
        ? ` Once it is written, run \`${dbUpdate}\`, so the development database and the \`db\` ref reach the emitted contract.`
        : ''
    }`,
    nextActions: [
      ...endActions(starts, `${verb} a migration to the emitted contract`),
      ...(updateAfter
        ? [
            runCommandAction(
              'Then bring the development database and the db ref to the emitted contract',
              dbUpdate,
            ),
          ]
        : []),
    ],
  };
}

/**
 * The name of the migration that records a ref's contract: the ref's name, unless the rerun after it
 * writes a migration of that name (its `--name`, or `migration` when it has none), which in the same
 * minute would get the same directory.
 */
function catchUpName(refName: string, rerunName: string | undefined): string {
  const refSlug = migrationSlug(refName);
  const rerunSlug = migrationSlug(rerunName ?? 'migration');
  if (refSlug === undefined || refSlug !== rerunSlug) return refName;
  const longest = migrationSlug('x'.repeat(256))?.length ?? refSlug.length;
  const candidates = CATCH_UP_SUFFIXES.map(
    (suffix) => `${refSlug.slice(0, longest - suffix.length)}${suffix}`,
  );
  return candidates.find((candidate) => candidate !== rerunSlug) ?? refName;
}

const CATCH_UP_SUFFIXES = ['_catch_up', '_catch_up_2'];

/** The part of a migration's directory name `name` gives, or undefined when it gives none. */
function migrationSlug(name: string): string | undefined {
  try {
    const dirName = formatMigrationDirName(new Date(0), name);
    return dirName.slice(dirName.indexOf('_') + 1);
  } catch {
    return undefined;
  }
}

/** `--from <ref>` and the rest of the command that refused, `--to` included. */
function rerunFrom(
  invocation: CliInvocation | undefined,
  rerun: OriginRerun,
  from: string,
): string {
  return cliCommand(invocation, rerun.command, [
    '--from',
    shellQuoted(from),
    ...(rerun.to === undefined ? [] : ['--to', shellQuoted(rerun.to)]),
    ...rerun.flags,
  ]);
}

/**
 * A ref other than `db` outside the graph names the contract its environment's deploy migrates to
 * next, so a plan from an end of the history to the ref records that contract in the graph, where
 * the deploy can find a path to it; then the command that refused, run again with all its flags,
 * where the user's changes and its `--name` land.
 */
function refNotInGraphAdvice(
  space: PlanSpace,
  refName: string,
  invocation: CliInvocation | undefined,
  rerun: OriginRerun,
): { readonly fix: string; readonly nextActions: readonly NextAction[] } {
  const plans = migrationPlansFromHistoryEnds(space, { kind: 'ref', name: refName });
  const catchUpFlags = [`--name=${shellQuoted(catchUpName(refName, rerun.name))}`];
  const { starts, reason } = printedStarts(plans, invocation, catchUpFlags);
  if (starts.length === 0) return noPlanAdvice(reason, plans, invocation, catchUpFlags);
  const again = rerunFrom(invocation, rerun, refName);
  return {
    fix: `Plan the migration that reaches the contract the \`${refName}\` ref points at ${endsText(starts)}, which adds it to the migration graph. Then run \`${again}\` again.`,
    nextActions: [
      ...endActions(starts, `Plan a migration to the contract the ${refName} ref points at`),
      runCommandAction('Then run the command again', again),
    ],
  };
}

/** A contract the user named by hash outside the graph: the same command from a ref in the graph, or failing those from an end of the history. */
function contractNotInGraphAdvice(
  refStarts: readonly string[],
  ends: readonly string[],
  invocation: CliInvocation | undefined,
  rerun: OriginRerun,
): { readonly fix: string; readonly nextActions: readonly NextAction[] } {
  const to: MigrationPlanArguments['to'] =
    rerun.to === undefined ? { kind: 'default' } : { kind: 'reference', reference: rerun.to };
  const plans = (refStarts.length > 0 ? refStarts : ends).map((start) => ({
    end: start,
    plan: { from: { kind: 'reference', reference: start } as const, to },
  }));
  const { starts, reason } = printedStarts(plans, invocation, rerun.flags);
  if (starts.length === 0) return noPlanAdvice(reason, plans, invocation, rerun.flags);
  return {
    fix: `Pass --from a contract a migration ends at, such as ${starts.map(({ command }) => `\`${command}\``).join(' or ')}; \`${cliCommand(invocation, 'migration list')}\` shows them.`,
    nextActions: starts.map(({ end, command }) => runCommandAction(`Plan from ${end}`, command)),
  };
}

/**
 * `viaRef: true` (the default) mirrors migration-tools' `errorRefNotResolvable`:
 * a ref name with no pointer file, where the fallback hash isn't a graph
 * node either — there's nothing to materialize a contract from.
 * `viaRef: false` is a distinct, ref-independent case: an explicit `--from
 * <hash>` that doesn't name a ref, on an empty migration graph, so there is
 * no graph node and no ref to resolve a contract through.
 */
export function errorSnapshotMissing(
  identifier: string,
  options: {
    readonly viaRef?: boolean;
    readonly cause?: unknown;
    readonly invocation: CliInvocation | undefined;
  },
): ActionableCliError {
  const viaRef = options.viaRef !== false;
  const invocation = options.invocation;
  const advance = cliCommand(invocation, 'db update', ['--advance-ref', identifier]);
  const refSet = cliCommand(invocation, 'migration ref set', [identifier, '<hash>']);
  const fix = viaRef
    ? `Create the ref with "${refSet}" (or advance it via "${advance}"), or pass a hash that is a node in the migration graph.`
    : `No contract source exists for hash "${identifier}" on an empty migration graph. Use --from with a ref name (its contract resolves through the snapshot store), or run db update first.`;
  const nextActions = viaRef
    ? [
        runCommandAction(`Create the ref "${identifier}"`, refSet),
        runCommandAction('Or advance it from the database', advance),
        chooseAction('Or pass a hash that is a node in the migration graph'),
      ]
    : [
        chooseAction('Pass --from a ref name, whose contract resolves through the snapshot store'),
        runCommandAction('Or populate the graph first', cliCommand(invocation, 'db update')),
      ];
  return new ActionableCliError(
    'MIGRATION.SNAPSHOT_MISSING',
    viaRef
      ? `Ref "${identifier}" is not resolvable`
      : `No contract source for from-hash "${identifier}"`,
    {
      why: viaRef
        ? `Ref "${identifier}" has no pointer file, and the hash being resolved is not a node in the migration graph either.`
        : `Hash "${identifier}" is not a node in the migration graph (the graph is empty), and it does not name a ref either.`,
      fix,
      nextActions,
      meta: viaRef ? { ref: { name: identifier } } : { storageHash: identifier },
      ...ifDefined('cause', options.cause),
    },
  );
}

/**
 * Default origin resolution for `migration plan` found nothing (no `--from`,
 * no `db` ref) while migrations already exist on disk. Planning would silently
 * produce an empty-origin migration that ignores the existing history — almost
 * always a mistake — so the command refuses and names the three exits.
 */
export function errorPlanOriginUnknown(
  reachableRefs: ReadonlyArray<{ readonly name: string; readonly hash: string }>,
  space: PlanSpace,
  invocation?: CliInvocation,
): ActionableCliError {
  const { plan: explicit, refChoice } = originChoices(
    space,
    'No `db` ref and no --from say where the plan starts',
    invocation,
  );
  const fromEmpty = planFromCommand(invocation, '@empty');
  return new ActionableCliError(
    'MIGRATION.PLAN_ORIGIN_UNKNOWN',
    'Cannot determine the plan origin: migrations exist but no origin is named',
    {
      why: 'Migrations exist on disk, but there is no `db` ref and no --from was given, so the plan origin would silently fall back to an empty database and the resulting migration would recreate everything the existing migrations already create.',
      fix: [
        `${refChoice}, or, on a database whose migration history does not need to be kept, advance it via \`${cliCommand(invocation, 'db update')}\`.`,
        reachableRefs.length > 0
          ? `Or pass the origin explicitly: ${reachableRefs.map((r) => `\`${planFromCommand(invocation, r.name)}\``).join(' or ')}.`
          : `Or pass the origin explicitly: \`${explicit.command}\`. ${explicit.fill}.`,
        'Or pass --from @empty to deliberately plan from an empty database.',
      ].join('\n'),
      nextActions: [
        chooseAction(refChoice),
        ...(reachableRefs.length > 0
          ? reachableRefs.map((ref) =>
              runCommandAction(`Plan from ${ref.name}`, planFromCommand(invocation, ref.name)),
            )
          : [planAction('Plan from an explicit origin', explicit)]),
        runCommandAction('Plan from an empty database deliberately', fromEmpty),
      ],
      meta: {
        reachableRefs: reachableRefs.map((r) => r.name),
      },
    },
  );
}

/**
 * A statement is malformed, or names two things that cannot be
 * renamed into each other (a model and a field, or fields of two models).
 */
/** A statement as the user wrote it: its verb and its text. */
interface WrittenStatement {
  readonly verb: string;
  readonly text: string;
}

export function errorStatementInvalid(
  statement: WrittenStatement,
  why: string,
  fix: string,
): ActionableCliError {
  return new ActionableCliError(
    'MIGRATION.STATEMENT_INVALID',
    `Invalid statement "--${statement.verb} ${statement.text}"`,
    {
      why,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { statement: statement.text, verb: statement.verb },
    },
  );
}

/**
 * A statement is well formed, but its names do not resolve in the
 * origin and destination contracts the way a rename requires.
 */
export function errorStatementUnresolved(
  statement: WrittenStatement,
  why: string,
  fix: string,
): ActionableCliError {
  return new ActionableCliError(
    'MIGRATION.STATEMENT_UNRESOLVED',
    `Cannot resolve statement "--${statement.verb} ${statement.text}"`,
    {
      why,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { statement: statement.text, verb: statement.verb },
    },
  );
}

/**
 * A rename or convert typed in answer to a data-loss question was planned, and the plan still loses
 * the subject's data: the statement does not account for the operation the question was about.
 */
export function errorStatementDidNotResolveLoss(
  statement: WrittenStatement,
  subject: string,
): ActionableCliError {
  const fix = `Answer the question about "${subject}" with ${statementFlag({ verb: 'delete', text: subject })} if its data may be lost, or give a ${statement.verb} statement that keeps that data.`;
  return new ActionableCliError(
    'MIGRATION.STATEMENT_DID_NOT_RESOLVE_LOSS',
    `"--${statement.verb} ${statement.text}" does not keep the data of "${subject}"`,
    {
      why: `The plan was made again with the statement, and it still loses the data of "${subject}".`,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { statement: statement.text, verb: statement.verb, subject },
    },
  );
}

/** `--convert` and `--delete` name the same field, and each answers its type change differently. */
export function errorConvertAndDelete(field: string): ActionableCliError {
  const fix = `Give one of them: ${statementFlag({ verb: 'convert', text: field })}, or ${statementFlag({ verb: 'delete', text: field })}.`;
  return new ActionableCliError(
    'MIGRATION.STATEMENT_INVALID',
    `"--convert ${field}" and "--delete ${field}" conflict`,
    {
      why: `Both answer the type change of "${field}": --convert converts each value with code you write in migration.ts, and --delete lets the database cast each value, losing those it cannot keep.`,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { statement: field, verb: 'convert' },
    },
  );
}

const MIGRATION_PLAN_VERBS: readonly string[] = ['rename', 'delete', 'convert', 'backfill'];

/**
 * `refused`, `--convert` or `--backfill` statements that ask for code the user writes, were given
 * to `db update`, which applies its plan directly and so has no migration file whose slot the user
 * could fill. `statements` are every statement the user gave, in the order given: the `migration
 * plan` command the error suggests carries each one that command accepts, from `origin`; when no plan
 * can start there, the error says why and suggests none. Its commands repeat the `--config` of `invocation`.
 */
function needsMigrationFileReason(refused: readonly StatementText[]): string {
  const converts = refused.some(({ verb }) => verb === 'convert');
  const backfills = refused.some(({ verb }) => verb === 'backfill');
  if (converts && backfills) {
    return '--convert of a field and --backfill ask for a migration file with a slot for the code that converts the values or the value that fills the field';
  }
  return converts
    ? '--convert of a field asks for a migration file with a slot for the code that converts its values'
    : '--backfill asks for a migration file with a slot for the value that fills the field';
}

export function errorStatementNeedsMigrationFile(
  statements: readonly StatementText[],
  refused: readonly StatementText[],
  invocation: CliInvocation | undefined,
  migrationPlan: MigrationPlanArguments,
): ActionableCliError {
  const written = refused.map(({ verb, text }) => `"--${verb} ${text}"`);
  const listed =
    written.length === 1 ? written[0] : `${written.slice(0, -1).join(', ')} and ${written.at(-1)}`;
  const why = `${needsMigrationFileReason(refused)}, and db update has no migration file to fill: it applies its plan directly.`;
  const plan = printedWayToTarget(
    invocation,
    migrationPlan,
    statements.filter(({ verb }) => MIGRATION_PLAN_VERBS.includes(verb)).map(statementFlag),
  );
  if (plan.kind === 'on-disk') {
    const edit =
      'Write what these statements ask for in the migration.ts of the migration on disk that changes the field, and run that migration.ts with `node`';
    return new ActionableCliError(
      'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
      `db update cannot carry out ${listed}`,
      {
        why: `${why} ${plan.reason}.`,
        fix:
          plan.adoptFirst === undefined
            ? `${edit}, then apply the migrations with \`${plan.apply}\`. Or leave out these statements: db update then asks before it loses any data.`
            : `${edit}. ${plan.adoptFirst}. Then apply the migrations with \`${plan.apply}\`. Or leave out these statements: db update then asks before it loses any data.`,
        nextActions: [
          chooseAction(edit),
          ...(plan.adoptFirst === undefined ? [] : [adoptFirstAction(plan.adoptFirst)]),
          runCommandAction('Then apply the migrations on disk', plan.apply),
          chooseAction('Or run db update without these statements'),
        ],
        meta: { statements: refused.map(({ verb, text }) => ({ verb, text })) },
      },
    );
  }
  if (plan.kind === 'none' && plan.applyFirst !== undefined) {
    const { command, runs, text: applyText, adoptFirst } = plan.applyFirst;
    return new ActionableCliError(
      'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
      `db update cannot carry out ${listed}`,
      {
        why: `${why} ${plan.reason}.`,
        fix: `${plan.reason}. Or leave out these statements: db update then asks before it loses any data.`,
        nextActions: [
          ...(adoptFirst === undefined ? [] : [adoptFirstAction(adoptFirst)]),
          runs
            ? runCommandAction(
                'Apply the migrations on disk the database has not applied, then run the command again',
                command,
              )
            : chooseAction(applyText),
          chooseAction('Or run db update without these statements'),
        ],
        meta: { statements: refused.map(({ verb, text }) => ({ verb, text })) },
      },
    );
  }
  if (plan.kind === 'none' || plan.kind === 'at-target') {
    return new ActionableCliError(
      'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
      `db update cannot carry out ${listed}`,
      {
        why: `${why} No migration can be planned for them either. ${plan.reason}.`,
        fix: 'Leave out these statements: db update then asks before it loses any data.',
        nextActions: [chooseAction('Run db update without these statements')],
        meta: { statements: refused.map(({ verb, text }) => ({ verb, text })) },
      },
    );
  }
  return new ActionableCliError(
    'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
    `db update cannot carry out ${listed}`,
    {
      why,
      fix: `Plan the change with ${quotedPlan(plan)}; then fill in the migration.ts that plan writes; then ${plan.afterPlan}. Or leave out these statements: db update then asks before it loses any data.`,
      nextActions: [
        planAction('Plan the change into a migration file to fill in', plan),
        chooseAction('Or run db update without these statements'),
      ],
      meta: { statements: refused.map(({ verb, text }) => ({ verb, text })) },
    },
  );
}

/**
 * Consent flags the command took from the CLI engine and that answered no question: the engine's
 * own `CLI.CONSENT_UNUSED`, in its words, for values the engine no longer holds.
 */
/** A consent flag nothing used, and the flag that had already answered its question, if one did. */
export interface UnusedConsent extends WrittenStatement {
  readonly alreadyAnsweredBy:
    | { readonly kind: 'subject'; readonly subject: string; readonly flag: WrittenStatement }
    | { readonly kind: 'namespace'; readonly namespace: string }
    | undefined;
}

function unusedConsentSentence({
  verb,
  text,
  alreadyAnsweredBy: answeredBy,
}: UnusedConsent): string {
  if (answeredBy === undefined) {
    return `--${verb} ${text} was given but nothing in this run asked about ${text}.`;
  }
  if (answeredBy.kind === 'namespace') {
    return `--${verb} ${text} was given, but every question about namespace "${answeredBy.namespace}" was already answered by another flag.`;
  }
  return `--${verb} ${text} was given, but the question about ${answeredBy.subject} was already answered by --${answeredBy.flag.verb} ${answeredBy.flag.text}.`;
}

export function errorConsentUnused(
  unused: readonly UnusedConsent[],
  asked: readonly string[],
): CliStructuredError {
  const actions = [
    ...(unused.some(({ alreadyAnsweredBy }) => alreadyAnsweredBy === undefined)
      ? ['Remove the flag, or spell the subject the way the command names it.']
      : []),
    ...(unused.some(({ alreadyAnsweredBy }) => alreadyAnsweredBy !== undefined)
      ? ['Give one flag per question.']
      : []),
  ];
  return new CliStructuredError('CLI.CONSENT_UNUSED', unused.map(unusedConsentSentence).join(' '), {
    ...ifDefined(
      'why',
      asked.length === 0 ? undefined : `The run asked about ${asked.join(', ')}.`,
    ),
    nextActions: actions.map((label) => ({ kind: 'user-choice', label })),
    meta: {
      unused: unused.map(({ verb, text }) => ({ verb, values: [text] })),
      ...(asked.length === 0 ? {} : { asked }),
    },
  });
}

/** The answers an `answerQuestions` callback gave do not answer the plan's questions. */
export function errorPlanAnswerInvalid(
  summary: string,
  meta: Readonly<Record<string, unknown>>,
): ActionableCliError {
  const fix =
    "Return one answer per question, in order, each with a verb from the question's verbs and text its validate accepts, or throw to refuse.";
  return new ActionableCliError('MIGRATION.PLAN_ANSWER_INVALID', summary, {
    why: 'answerQuestions returned answers that do not fit the questions it was asked.',
    fix,
    nextActions: [chooseAction(fix)],
    meta,
  });
}

/**
 * `delete` or `allow` statements given to a programmatic call match no question the plan asks,
 * so they consent to nothing.
 */
export function errorStatementAnswersNoQuestion(
  statements: readonly WrittenStatement[],
  subjects: readonly string[],
): ActionableCliError {
  const written = statements.map(({ verb, text }) => `"--${verb} ${text}"`);
  const listed =
    written.length === 1
      ? `Statement ${written[0]} answers`
      : `Statements ${written.slice(0, -1).join(', ')} and ${written.at(-1)} answer`;
  const fix =
    subjects.length === 0
      ? 'Leave the statements out: the plan asks no question.'
      : `Leave them out, or name a subject the plan asks about: ${subjects.join(', ')}.`;
  return new ActionableCliError(
    'MIGRATION.STATEMENT_ANSWERS_NO_QUESTION',
    `${listed} no question of the plan`,
    {
      why: 'A delete or allow statement consents to an operation the plan asks about, and these name no subject the plan would lose data from or change access to.',
      fix,
      nextActions: [chooseAction(fix)],
      meta: {
        statements: statements.map(({ verb, text }) => ({ verb, text })),
        subjects,
      },
    },
  );
}

/**
 * Without statements, `db update` drops a renamed table or column and creates it again under the
 * new name, so any advice to run without them says so.
 */
const WITHOUT_STATEMENTS_DROPS =
  'A plan made without statements drops the storage of each renamed model or field with its data and creates it again under the new name, and asks for consent before it does.';

/** Which ref a recovery step may advance: `db`, the development database's own, or one no ref in the migrations uses yet, so a deploy's ref never moves to a hand-written contract. */
const REF_NAME_ADVICE =
  '(`db` is the ref for your development database; for any other database, give here and in step 3 a ref name that no ref in your migrations uses yet, never a ref a deploy runs to, such as `production`)';

/**
 * How to record the contract a database with no signature is at, so a rename can keep its data: `db sign` checks that the database has everything the contract declares, not that the contract declares everything the database has, so step 1 asks for the tables and columns to keep. The commands repeat the `--config` and `--db` of `invocation`.
 */
export function noSignatureSteps(invocation: CliInvocation | undefined): readonly string[] {
  const emit = cliCommand(invocation, 'contract emit');
  const sign = cliCommand(invocation, 'db sign', ['--advance-ref', 'db']);
  return [
    `1. Write the contract source so that it describes the database as it is now, before your change, and declares each model or field whose data you want to keep, stored under the name it has in the database; then run \`${emit}\`.`,
    `2. Replace any \`<url>\` with the URL of the database, and run \`${sign}\` ${REF_NAME_ADVICE}. It checks that the database has everything that contract declares, records it as the contract the database is at, and stores its contract snapshot. If it reports that the database lacks something your application's contract declares, change the contract source until it does not; an extension it reports as not signed is set up by step 3.`,
    `3. Put the new contract source back; then run \`${emit}\`; then run the refused command again with \`--advance-ref db\`${inPlaceOfNoAdvanceRef(invocation, '`')}, or with the ref name you gave in step 2.`,
  ];
}

/** {@link REF_NAME_ADVICE} as a next action's label says it. */
const REF_NAME_ACTION_ADVICE =
  'db is the ref for your development database: for any other database, give in this and the next steps a ref name no ref in your migrations uses yet, never a ref a deploy runs to';

/** For a refused command given `--no-advance-ref`, which `--advance-ref` cannot be given with: the words that say to replace it, its flag quoted with `quote`. */
function inPlaceOfNoAdvanceRef(invocation: CliInvocation | undefined, quote: string): string {
  return invocation?.rerunArgs?.includes('--no-advance-ref') === true
    ? ` in place of ${quote}--no-advance-ref${quote}`
    : '';
}

/** The last step of a recovery that stored the contract the database is at: back to the new contract, and the refused command again. */
function rerunWithNewContractAction(invocation: CliInvocation | undefined): NextAction {
  return chooseAction(
    `Put the new contract source back; then run contract emit; then run the refused command again with --advance-ref db${inPlaceOfNoAdvanceRef(invocation, '')}, or with the ref name you used above`,
  );
}

/** {@link noSignatureSteps} as next actions, each step its own, since a command's error reaches the user through its next actions. The first is a choice: the contract source is the user's to write. */
function noSignatureActions(invocation: CliInvocation | undefined): readonly NextAction[] {
  return [
    chooseAction(
      'Or keep the data of what was renamed: write the contract source so that it describes the database as it is now, before your change, and declares each model or field whose data you want to keep, stored under the name it has in the database, and emit it',
    ),
    runCommandAction(
      `Record it as the contract the database is at and store its snapshot: db sign checks that the database has everything that contract declares. ${REF_NAME_ACTION_ADVICE}. If it reports that the database lacks something your application's contract declares, change the contract source until it does not; an extension it reports as not signed is set up by the last step`,
      cliCommand(invocation, 'db sign', ['--advance-ref', 'db']),
    ),
    rerunWithNewContractAction(invocation),
  ];
}

/**
 * How to store the snapshot of the contract the database is at, so statements can resolve; the
 * commands repeat the `--config` and `--db` of `invocation`.
 */
export function storeOriginSnapshotSteps(invocation: CliInvocation | undefined): readonly string[] {
  const emit = cliCommand(invocation, 'contract emit');
  const dryRun = cliCommand(invocation, 'db update', ['--advance-ref', 'db', '--dry-run']);
  return [
    `1. Put the contract source back to the version the database is at; then run \`${emit}\`.`,
    `2. Replace any \`<url>\` with the URL of the database, run \`${dryRun}\` ${REF_NAME_ADVICE}, and check that it plans no operations. Then run it again without \`--dry-run\`: the database matches that contract, so this changes nothing in it, and it stores the contract snapshot. If the dry run plans operations, the database has drifted from that contract; settle that before you go on.`,
    `3. Put the new contract source back; then run \`${emit}\`; then run the refused command again with \`--advance-ref db\`${inPlaceOfNoAdvanceRef(invocation, '`')}, or with the ref name you gave in step 2.`,
  ];
}

/**
 * Statements were given, but there is no origin contract to resolve their old
 * names against.
 */
export function errorStatementOriginUnknown(
  origin: {
    readonly hash: string | null;
    readonly snapshotDirectory: string;
    readonly unreadable: string | undefined;
  },
  invocation: CliInvocation | undefined,
): ActionableCliError {
  if (origin.hash === null) {
    return new ActionableCliError(
      'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      'Cannot resolve statements: the database has no contract signature',
      {
        why: 'The database has no contract signature: Prisma has never initialised or updated it, so there is no earlier contract whose names a statement could rename.',
        fix: [
          `Leave out the statements. If the database already holds data under the old names, preview the plan with --dry-run first. ${WITHOUT_STATEMENTS_DROPS}`,
          'Or keep the data of what was renamed: record the contract the database is at, then run the command again with the statements.',
          ...noSignatureSteps(invocation),
        ].join('\n'),
        nextActions: [
          chooseAction(
            `Leave out the statements, and preview the plan with --dry-run first. ${WITHOUT_STATEMENTS_DROPS}`,
          ),
          ...noSignatureActions(invocation),
        ],
        meta: { snapshotDirectory: origin.snapshotDirectory },
      },
    );
  }
  const meta = {
    storageHash: origin.hash,
    snapshotDirectory: origin.snapshotDirectory,
    ...ifDefined('unreadable', origin.unreadable),
  };
  if (origin.unreadable !== undefined) {
    return new ActionableCliError(
      'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      'Cannot resolve statements: the origin contract snapshot cannot be read',
      {
        why: `The contract snapshot for hash "${origin.hash}" in ${origin.snapshotDirectory} could not be read: ${origin.unreadable}`,
        fix: [
          'Restore migrations/snapshots/ from version control. If no good copy exists, store the snapshot again:',
          ...storeOriginSnapshotSteps(invocation),
        ].join('\n'),
        nextActions: [
          chooseAction('Restore migrations/snapshots/ from version control'),
          chooseAction('Or store the snapshot again from the contract the database is at'),
        ],
        meta,
      },
    );
  }
  return new ActionableCliError(
    'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
    'Cannot resolve statements: the origin contract is unknown',
    {
      why: `No contract snapshot for hash "${origin.hash}" was found in ${origin.snapshotDirectory}. Statements name things in the contract the database is at, so the command needs that contract. \`db update\` stores the snapshot of the contract it applies only when it advances a ref: the \`db\` ref by default, or with \`--db <url>\` only the ref named by \`--advance-ref <name>\`. Most likely the run that brought the database to this contract advanced no ref.`,
      fix: [
        'Store the snapshot of the contract the database is at, then run the rename:',
        ...storeOriginSnapshotSteps(invocation),
        'Adding --advance-ref to this command alone does not help: it would store the new contract, not the one the database is at. `migration plan --from` does not apply to `db update`.',
      ].join('\n'),
      nextActions: [
        chooseAction('Put the contract source back to the version the database is at, and emit it'),
        runCommandAction(
          `Check that it plans no operations. ${REF_NAME_ACTION_ADVICE}`,
          cliCommand(invocation, 'db update', ['--advance-ref', 'db', '--dry-run']),
        ),
        runCommandAction(
          'Then store its snapshot, which changes nothing in the database',
          cliCommand(invocation, 'db update', ['--advance-ref', 'db']),
        ),
        rerunWithNewContractAction(invocation),
      ],
      meta,
    },
  );
}

/** Where a `migration plan` leg plans to; only the emitted contract can be the destination of `migration new`. */
export interface PlanDestination {
  readonly hash: string;
  readonly isEmitted: boolean;
}

/**
 * `migration plan` refuses a first migration whose planner produced no operations: the contract
 * describes nothing to create.
 */
export function errorPlanProducedNoOperations(destination: PlanDestination): CliStructuredError {
  return new CliStructuredError(
    'MIGRATION.NOTHING_TO_CREATE',
    'This contract describes nothing migration plan can create, so there is no first migration to plan.',
    {
      why: destination.isEmitted
        ? 'If the database needs something the contract does not describe, run `prisma migration new`, add its operations to the new `migration.ts`, then run that `migration.ts` with `node` to write `ops.json`.'
        : '`prisma migration new` writes a migration only to the emitted contract. If the database needs something this contract does not describe, emit it, run `prisma migration new`, add its operations to the new `migration.ts`, then run that `migration.ts` with `node` to write `ops.json`.',
    },
  );
}

const ROLLBACK_IS_DESTRUCTIVE =
  'A rollback (reverse) plan is expected to contain destructive (DROP) operations — review them before applying';
const RENAMES_AND_DATA_NEED_MORE =
  'Plan a rename with --rename old:new; re-adding a required field without a safe default, or a type change that needs data, may need you to fill in the planned migration.ts';

const CARRY_DATA_CHANGES =
  'If you planned this change before, copy its data changes from the old migration.ts into the new one, then run that file';
const MOVE_THE_DEPLOYED_REF =
  'If your deploy goes to a ref, such as `production`, point it at the new migration';

/**
 * The `meta` of `MIGRATION.PATH_UNREACHABLE`: no path joins the two hashes in the space's graph
 * (`pathUnreachable`, where a space with no signature starts from the empty contract's hash), or the
 * space has no migrations at all (`neverPlanned`).
 */
export type PathUnreachableMeta =
  | {
      readonly kind: 'pathUnreachable';
      readonly spaceId: string;
      readonly fromHash: string;
      readonly targetHash: string;
    }
  | { readonly kind: 'neverPlanned'; readonly spaceId: string; readonly targetHash: string };

/** What a replay found when no migration path reaches its target. */
export interface PathUnreachable {
  readonly summary: string;
  readonly why: string;
  readonly meta: PathUnreachableMeta;
}

/** What a `PATH_UNREACHABLE` advises: {@link planThenApply} for the app space, or the caller's own. */
export interface PathUnreachableAdvice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

/**
 * The advice to plan the missing migration in the app space and apply it, or, when no `migration
 * plan` can author it, why not. The apply step is the `db migrate` the user ran, when its flags are
 * known. `mayBePlannedBefore` adds how to keep the data changes of an earlier plan of the same change,
 * as after a merge, and to move the ref a deploy goes to, which a run without `--to` does not name.
 */
export function planThenApply(
  plan: MigrationPlanArguments,
  invocation: CliInvocation,
  options: { readonly mayBePlannedBefore?: boolean } = {},
): PathUnreachableAdvice {
  const printed = printedPlan(invocation, plan, []);
  if (printed.kind === 'none') return noPlanReaches(printed.reason, invocation);
  const to = plan.to.kind === 'reference' ? ['--to', shellQuoted(plan.to.reference)] : [];
  const planStep =
    printed.kind === 'runs' ? printed.command : `${printed.command}\n     ${printed.fill}.`;
  const applyCommand = cliCommand(invocation, 'db migrate', invocation.rerunArgs ?? to);
  const beforeApplying = options.mayBePlannedBefore
    ? [
        runCommandAction(CARRY_DATA_CHANGES, writtenMigrationRunCommand(invocation)),
        runCommandAction(MOVE_THE_DEPLOYED_REF, refSetToNewMigration(invocation)),
      ]
    : [];
  const listCommand = cliCommand(invocation, 'migration list');
  const showCommand = cliCommand(invocation, 'migration show', ['<bundle>']);
  const adoptFirst = noSignatureText(invocation, plan);
  const emptyOnly = onlyWhenEmpty(adoptFirst, plan);
  return {
    fix: [
      ...(adoptFirst === undefined ? [] : [`${adoptFirst}.`]),
      emptyOnly
        ? 'On an empty database, plan the missing edge, then apply it:'
        : 'Plan the missing edge, then apply it:',
      `  1. ${planStep}`,
      ...(options.mayBePlannedBefore
        ? [
            `  2. ${CARRY_DATA_CHANGES}: ${writtenMigrationRunCommand(invocation)}`,
            `  3. ${MOVE_THE_DEPLOYED_REF}: ${refSetToNewMigration(invocation)}`,
          ]
        : []),
      `  ${options.mayBePlannedBefore ? 4 : 2}. ${applyCommand}`,
      `${ROLLBACK_IS_DESTRUCTIVE}.`,
      `${RENAMES_AND_DATA_NEED_MORE}.`,
      `Inspect the on-disk graph with \`${listCommand}\`, or \`${showCommand}\` for any bundle in the path you expected.`,
    ].join('\n'),
    nextActions: [
      planAction('Plan the missing edge', printed),
      ...beforeApplying,
      ...(adoptFirst === undefined ? [] : [adoptFirstAction(adoptFirst)]),
      printed.kind === 'runs'
        ? runCommandAction(emptyOnly ? 'On an empty database, apply it' : 'Apply it', applyCommand)
        : chooseAction(
            `${emptyOnly ? 'Then, on an empty database, run' : 'Then run'} \`${applyCommand}\``,
          ),
      chooseAction(ROLLBACK_IS_DESTRUCTIVE),
      chooseAction(RENAMES_AND_DATA_NEED_MORE),
      runCommandAction('Inspect the on-disk graph', listCommand),
      runCommandAction('Inspect a bundle in the path you expected', showCommand),
    ],
  };
}

/** Why a plan straight to the target would drop what the database has: see {@link PLAN_ON_TOP_WHY}. */
export type PlanOnTopReason = 'separate' | 'passed';

export const PLAN_ON_TOP_WHY: Record<PlanOnTopReason, string> = {
  separate:
    'The database and the target each have migrations the other lacks. They usually come from two branches.',
  passed: 'The database has already passed the target, which the ref still names.',
};

/** The plans that move a database when a plan straight to the target would drop what it has. */
export interface PlanOnTopPlans {
  readonly reason: PlanOnTopReason;
  /** From the database's contract to the emitted contract, which has the changes of both. */
  readonly toEmitted: MigrationPlanArguments;
  /** From the database's contract to the target as it is, when that is not the emitted contract. */
  readonly toTarget: MigrationPlanArguments | undefined;
  /** The ref the run went to. */
  readonly refName: string | undefined;
}

/**
 * The advice when a plan straight to the target would drop what the database has: the plan to the
 * emitted contract comes first, and the one to the target last, for somebody who wants that.
 */
export function planAgainThenApply(
  plans: PlanOnTopPlans,
  invocation: CliInvocation,
): PathUnreachableAdvice {
  const ref = plans.refName === DATABASE_REF ? undefined : plans.refName;
  const toTarget =
    plans.toTarget === undefined ? undefined : printedPlan(invocation, plans.toTarget, []);
  const noChanges =
    plans.reason === 'passed' && ref !== undefined
      ? '. If the plan finds no changes, go on to the ref. Plan again'
      : plans.toEmitted.startsAfterUnapplied === true
        ? '. If the plan finds no changes, the migration is already on disk, so use the newest one. Plan again'
        : '';
  const nextActions = [
    ...(ref === undefined
      ? []
      : [
          chooseAction(
            `If \`${ref}\` does not deploy to this database, change nothing: this may be another environment's database. Check \`--db\``,
          ),
        ]),
    planAction(
      `${ref === undefined ? 'Put' : 'If it does: put'} ${plans.reason === 'separate' ? "both sides' changes" : 'what you want to deploy'} in the contract source, run \`${cliCommand(invocation, 'contract emit')}\`, and plan again from the database's contract${noChanges}`,
      printedPlan(invocation, plans.toEmitted, ['--name', '<name>']),
    ),
    runCommandAction(
      'Copy your own data changes into its migration.ts, then run that file',
      writtenMigrationRunCommand(invocation),
    ),
    ...(ref === undefined
      ? [
          ...(plans.refName === undefined
            ? [runCommandAction(MOVE_THE_DEPLOYED_REF, refSetToNewMigration(invocation))]
            : []),
          runCommandAction('Apply it', dbMigrateToEmitted(invocation)),
        ]
      : [
          runCommandAction(
            plans.reason === 'separate'
              ? 'Point the ref at the new migration'
              : 'Point the ref at the new migration, or at a later one that is already on disk',
            refSetToNewMigration(invocation, ref),
          ),
          runCommandAction(
            'Apply it',
            cliCommand(
              invocation,
              'db migrate',
              invocation.rerunArgs ?? ['--to', shellQuoted(ref)],
            ),
          ),
        ]),
    ...(toTarget === undefined || toTarget.kind === 'none'
      ? []
      : [
          planAction(
            plans.reason === 'separate'
              ? 'Only if the database may lose what the target does not have: plan straight to the target'
              : 'Only to go back on purpose, which drops what the database has gained since the target, with its rows: plan back to the target, then apply it as above',
            toTarget,
          ),
        ]),
  ];
  return {
    fix: actionsAsText(nextActions),
    nextActions,
  };
}

/**
 * The advice when no `migration plan` can author the missing path: `reason` says why, and the
 * advice points at the graph.
 */
function noPlanReaches(reason: string, invocation: CliInvocation): PathUnreachableAdvice {
  const listCommand = cliCommand(invocation, 'migration list');
  return {
    fix: [`${reason}.`, `Inspect the on-disk graph with \`${listCommand}\`.`].join('\n'),
    nextActions: [chooseAction(reason), runCommandAction('Inspect the on-disk graph', listCommand)],
  };
}

/** `MIGRATION.UNFILLED_PLACEHOLDER` from `db migrate`: a migration to apply still has `placeholder(...)` calls, so its `ops.json` lacks their operations. */
export function errorMigrationHasUnfilledPlaceholders(
  directory: string,
  invocation: CliInvocation,
): ActionableCliError {
  const migrationTs = join(directory, 'migration.ts');
  const edit = `Replace each placeholder(...) call in ${printedPath(invocation, migrationTs)} with the value or query it stands for.`;
  const emit = selfEmitCommand(invocation, migrationTs);
  const migrate = dbMigrateRerun(invocation);
  return new ActionableCliError(
    'MIGRATION.UNFILLED_PLACEHOLDER',
    'Migration has unfilled placeholders',
    {
      why: `The migration in ${printedPath(invocation, directory)} still has placeholder(...) calls in its migration.ts, so its ops.json does not hold their operations. Applying it would move the database to its contract without them.`,
      fix: `${edit} Then run ${emit} to write ops.json, and run ${migrate} again.`,
      nextActions: [
        editFileAction(edit),
        runCommandAction('Write ops.json', emit),
        runCommandAction('Apply the migration', migrate),
      ],
      meta: { directory },
    },
  );
}

/** `MIGRATION.PATH_UNREACHABLE` with the caller's advice; {@link planThenApply} builds the app space's. */
export function errorPathUnreachable(
  failure: PathUnreachable,
  advice: PathUnreachableAdvice,
): ActionableCliError {
  return new ActionableCliError('MIGRATION.PATH_UNREACHABLE', failure.summary, {
    why: failure.why,
    fix: advice.fix,
    nextActions: advice.nextActions,
    meta: failure.meta,
  });
}

/**
 * Shared "needs a live database" precondition for read verbs that consult the
 * signature/ledger (`migration log`, `migration status`, `db migrate --dry-run`). A missing
 * connection yields `CONFIG.DB_CONNECTION_REQUIRED` with `meta.missingFlags`; a connection without a
 * driver yields `CONFIG.DRIVER_REQUIRED`, as a command that changes the database gives. Returns
 * `null` when both are present.
 */
export function requireLiveDatabase(args: {
  readonly dbConnection: unknown;
  readonly hasDriver: boolean;
  readonly why: string;
  readonly commandName?: string;
  readonly retryCommand?: string;
}): CliStructuredError | null {
  if (args.dbConnection && args.hasDriver) {
    return null;
  }
  if (args.dbConnection) {
    return errorDriverRequired({
      why: `Config.driver is required for ${args.commandName ?? 'commands that read the database'}`,
    });
  }
  return errorDatabaseConnectionRequired({
    why: args.why,
    missingFlags: ['--db'],
    ...ifDefined('commandName', args.commandName),
    ...ifDefined('retryCommand', args.retryCommand),
  });
}

/**
 * Maps a `RefResolutionError` from the contract/migration reference
 * resolver into a CLI structured error envelope.
 */
/**
 * A migration ref (dirName or hash-prefix) resolves in more than one contract
 * space. The user must qualify with `--space <id>` to disambiguate.
 */
export function errorAmbiguousMigrationRef(
  ref: string,
  spaceIds: readonly string[],
): ActionableCliError {
  const spaceList = spaceIds.join(', ');
  return new ActionableCliError(
    'MIGRATION.AMBIGUOUS_MIGRATION_REF',
    `Ambiguous migration reference: "${ref}" resolves in multiple spaces — qualify with --space <id>`,
    {
      why: `"${ref}" matches migrations in spaces: ${spaceList}.`,
      fix: `Qualify with --space <id> to select one space. Available matching spaces: ${spaceList}.`,
      nextActions: [chooseAction(`Qualify with --space <id>, one of: ${spaceList}`)],
      meta: {
        reference: ref,
        spaceIds: [...spaceIds],
      },
    },
  );
}

function refNotFoundFix(grammar: RefResolutionNotFound['grammar']): string {
  switch (grammar) {
    case 'contract':
      return 'Provide a valid contract hash, ref name, or migration directory name or path.';
    case 'migration':
      return 'Provide a valid migration directory name or migration hash.';
    default:
      throw new InvariantError(`A ref resolution failed for the grammar "${grammar}".`);
  }
}

export function mapRefResolutionError(error: RefResolutionError): ActionableCliError {
  switch (error.kind) {
    case 'not-found': {
      const fix = refNotFoundFix(error.grammar);
      return new ActionableCliError(
        'MIGRATION.REF_NOT_FOUND',
        `Not a known ${error.grammar} reference: "${error.input}"`,
        {
          why:
            error.reason ??
            `No ${error.grammar} matching "${error.input}" exists in the migration graph or refs index.`,
          fix,
          nextActions: [chooseAction(fix)],
          meta: { input: error.input, grammar: error.grammar },
        },
      );
    }
    case 'ambiguous':
      return new ActionableCliError(
        'MIGRATION.REF_AMBIGUOUS',
        `Ambiguous ${error.grammar} reference: "${error.input}"`,
        {
          why: `"${error.input}" matches multiple ${error.grammar}s: ${error.candidates.join(', ')}`,
          fix: 'Provide a longer prefix or use the full hash to disambiguate.',
          nextActions: [
            chooseAction('Provide a longer prefix or use the full hash to disambiguate'),
          ],
          meta: { input: error.input, candidates: error.candidates, grammar: error.grammar },
        },
      );
    case 'wrong-grammar':
      return new ActionableCliError('MIGRATION.REF_WRONG_GRAMMAR', error.message, {
        why: error.message,
        fix: error.fix,
        nextActions: [chooseAction(error.fix)],
        meta: { input: error.input, expectedGrammar: error.expectedGrammar },
      });
    case 'invalid-format':
      return new ActionableCliError(
        'MIGRATION.REF_INVALID_FORMAT',
        `Invalid reference format: "${error.input}"`,
        {
          why: error.reason,
          fix: 'Provide a valid contract hash, ref name, or migration directory name or path.',
          nextActions: [
            chooseAction(
              'Provide a valid contract hash, ref name, or migration directory name or path',
            ),
          ],
          meta: { input: error.input },
        },
      );
    default: {
      const later: FutureCase = error.kind;
      throw new InvariantError(`A ref resolution failed with a failure of kind "${later}".`);
    }
  }
}
