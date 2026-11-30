import { APP_SPACE_ID } from '@internal/framework-components/control';
import { hasContractSnapshot } from '@internal/migration-tools/contract-snapshot-store';
import { errorInvalidRefName } from '@internal/migration-tools/errors';
import { readMigrationsDir } from '@internal/migration-tools/io';
import { validateRefName } from '@internal/migration-tools/refs';
import { spaceMigrationDirectory } from '@internal/migration-tools/spaces';
import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import { ok, type Result } from '@internal/utils/result';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import {
  preflightRefAdvancement,
  type RefPointerWriter,
  type RefSnapshot,
  type RefWriteFailure,
  writeAdvancedRef,
} from '../../control-api/operations/ref-advancement';
import { shellQuoted } from '../../control-api/statements/statement-flag';
import type { ControlClient } from '../../control-api/types';
import { type CliStructuredError, errorRefTargetEmpty } from '../../utils/cli-errors';
import { chooseAction, runCommandAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';

/** The ref a run that changes the configured database advances by default. */
export const DEFAULT_ADVANCE_REF = 'db';

/**
 * The commands that advance refs by the rule in this module, as the user types them. `db sign`
 * advances refs too, by its own rule: it ignores `--db` and CI, and a ref it cannot write fails it.
 */
export type ConfigRefRuleCommand = 'db init' | 'db update' | 'db migrate';

export interface RefAdvancementFlags {
  readonly advanceRef: string | undefined;
  readonly noAdvanceRef: boolean | undefined;
  readonly db: string | undefined;
}

export type RefAdvancementDecision =
  | { readonly kind: 'advance'; readonly name: string }
  | { readonly kind: 'refuse-empty-target'; readonly name: string }
  | { readonly kind: 'refuse-invalid-name'; readonly name: string }
  | { readonly kind: 'none'; readonly reason: 'flag' | 'ci' | 'empty-target' };

/**
 * Which ref a run advances: `db` when the connection comes from the config outside CI, the named
 * ref in every case, nothing under `--db` or `--no-advance-ref`. A named ref that could never be
 * written, because its name is invalid or the target is the empty contract, is refused; `db` is
 * left where it is.
 */
export function refAdvancementDecision(
  flags: RefAdvancementFlags,
  inCI: boolean,
  toEmpty: boolean,
): RefAdvancementDecision {
  if (flags.noAdvanceRef === true || (flags.advanceRef === undefined && flags.db !== undefined)) {
    return { kind: 'none', reason: 'flag' };
  }
  if (flags.advanceRef !== undefined) {
    if (!validateRefName(flags.advanceRef)) {
      return { kind: 'refuse-invalid-name', name: flags.advanceRef };
    }
    return toEmpty
      ? { kind: 'refuse-empty-target', name: flags.advanceRef }
      : { kind: 'advance', name: flags.advanceRef };
  }
  if (toEmpty) {
    return { kind: 'none', reason: 'empty-target' };
  }
  return inCI ? { kind: 'none', reason: 'ci' } : { kind: 'advance', name: DEFAULT_ADVANCE_REF };
}

/**
 * The refusal of a named ref that could never be written, raised before the database changes;
 * `rerunWithoutRef` is the same command with `--no-advance-ref`.
 */
export function refAdvancementRefusal(
  decision: RefAdvancementDecision,
  rerunWithoutRef: () => string,
): Error | undefined {
  if (decision.kind === 'refuse-invalid-name') {
    return errorInvalidRefName(decision.name);
  }
  if (decision.kind === 'refuse-empty-target') {
    return errorRefTargetEmpty({ name: decision.name, rerunWithoutRef: rerunWithoutRef() });
  }
  return undefined;
}

/** A ref a run writes once it has changed the database, and how its snapshot reaches the store. */
export interface RefAdvancement {
  readonly name: string;
  readonly snapshot: RefSnapshot;
}

/**
 * Readies the write of an advanced ref before the database changes: a snapshot the store does not
 * hold yet is rendered now, so a contract that cannot be snapshotted refuses the run first.
 */
export async function prepareRefAdvancement(args: {
  readonly name: string;
  /** The hash the run takes the database to, when the contract names one. */
  readonly targetHash: string | undefined;
  readonly migrationsDir: string;
  readonly contractJson: Record<string, unknown>;
  readonly contractJsonPath: string;
  readonly config: { readonly contract?: { readonly typesModule?: string } };
  readonly client: Pick<ControlClient, 'renderContractDts'>;
}): Promise<Result<RefAdvancement, CliStructuredError>> {
  if (
    args.targetHash !== undefined &&
    (await snapshotKnownStored(args.migrationsDir, args.targetHash))
  ) {
    return ok({ name: args.name, snapshot: { kind: 'stored' } });
  }
  const preflight = await preflightRefAdvancement({
    name: args.name,
    contractJson: args.contractJson,
    contractJsonPath: args.contractJsonPath,
    config: args.config,
    client: args.client,
  });
  if (!preflight.ok) {
    return preflight;
  }
  return ok({ name: args.name, snapshot: { kind: 'render', contractIR: preflight.value } });
}

/**
 * Whether the store is known to hold `hash`. A store that cannot be read counts as no, so the run
 * renders the snapshot now and, after an apply, reports the write it then cannot make as
 * `MIGRATION.REF_NOT_WRITTEN`, naming the directory and the error; a dry run plans as before.
 */
async function snapshotKnownStored(migrationsDir: string, hash: string): Promise<boolean> {
  try {
    return await hasContractSnapshot(migrationsDir, hash);
  } catch (error) {
    if (isInvariantError(error)) {
      throw error;
    }
    return false;
  }
}

export interface RefAfterChange {
  readonly advancedRef: { readonly name: string; readonly hash: string } | null;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * The ref tail of a run that has changed the database: writes the ref the decision chose, and
 * reports what it could not do. A ref that cannot be written is a warning, never a failure, since
 * the database has already moved; in CI the run says why `db` was left alone.
 */
export async function advanceRefAfterChange(args: {
  readonly decision: RefAdvancementDecision;
  readonly advancement: RefAdvancement | null;
  readonly hash: string;
  readonly refsDir: string;
  readonly migrationsDir: string;
  readonly writePointer: RefPointerWriter;
  readonly command: ConfigRefRuleCommand;
  /** What the run did to the database, as the warning's summary opens: "Migrations applied". */
  readonly changed: string;
  readonly invocation: CliInvocation;
  /** The flags of the same run with `--advance-ref <name>` in place of the ref flags it was given. */
  readonly rerunAdvancing: (name: string) => readonly string[];
}): Promise<RefAfterChange> {
  const { rerunAdvancing } = args;
  if (args.advancement !== null) {
    const ref = { name: args.advancement.name, hash: args.hash };
    const written = await writeAdvancedRef(
      {
        refsDir: args.refsDir,
        migrationsDir: args.migrationsDir,
        ...ref,
        snapshot: args.advancement.snapshot,
      },
      args.writePointer,
    );
    if (written.ok) {
      return { advancedRef: ref, diagnostics: [] };
    }
    return {
      advancedRef: null,
      diagnostics: [
        refNotWrittenDiagnostic({
          ref,
          failure: written.failure,
          changed: args.changed,
          invocation: args.invocation,
          refSetAccepts:
            written.failure.failedAt === 'pointer' &&
            (await isMigrationDestination(args.migrationsDir, ref.hash)),
          rerun: cliCommand(args.invocation, args.command, rerunAdvancing(ref.name)),
        }),
      ],
    };
  }
  if (args.decision.kind === 'none' && args.decision.reason === 'ci') {
    return {
      advancedRef: null,
      diagnostics: [
        refNotAdvancedInCIDiagnostic({
          command: args.command,
          unstoredSnapshot: await unstoredSnapshotOf(args.command, args.migrationsDir, args.hash),
          rerun: cliCommand(args.invocation, args.command, rerunAdvancing(DEFAULT_ADVANCE_REF)),
        }),
      ],
    };
  }
  return { advancedRef: null, diagnostics: [] };
}

/**
 * The hash whose snapshot a `db init` or `db update` that advanced no ref left out of the store, for
 * the CI notice to name; a later `db update` with statements reads that snapshot. `db migrate` ends
 * at a migration's destination, which `migration plan` stores, so its notice says nothing of it. The
 * notice only words a choice already made, so a store that cannot be read leaves the sentence out
 * instead of failing a run whose database has changed.
 */
async function unstoredSnapshotOf(
  command: ConfigRefRuleCommand,
  migrationsDir: string,
  hash: string,
): Promise<string | undefined> {
  if (command === 'db migrate') {
    return undefined;
  }
  try {
    return (await hasContractSnapshot(migrationsDir, hash)) ? undefined : hash;
  } catch (error) {
    if (isInvariantError(error)) {
      throw error;
    }
    return undefined;
  }
}

/**
 * Whether a migration on disk in the application space ends at `hash`: the condition `migration ref
 * set` checks besides a stored snapshot, which the caller has already established. A migrations
 * directory that cannot be read counts as no.
 */
async function isMigrationDestination(migrationsDir: string, hash: string): Promise<boolean> {
  try {
    const { packages } = await readMigrationsDir(
      spaceMigrationDirectory(migrationsDir, APP_SPACE_ID),
      { migrationsDir },
    );
    return packages.some((migration) => migration.metadata.to === hash);
  } catch (error) {
    if (isInvariantError(error)) {
      throw error;
    }
    return false;
  }
}

export interface PlanOrApplyRefFields extends RefAfterChange {
  readonly plannedAdvanceRef: { readonly name: string; readonly hash: string } | null;
}

/**
 * The ref fields of `db init` and `db update`: a dry run reports the ref an apply would advance and
 * writes nothing; an apply writes it as `advanceRefAfterChange` does, at the marker it left.
 */
export async function planOrApplyRefFields(
  run: {
    readonly mode: 'plan' | 'apply';
    readonly destinationHash: string;
    readonly markerHash: string | undefined;
  },
  change: Omit<Parameters<typeof advanceRefAfterChange>[0], 'hash'>,
): Promise<PlanOrApplyRefFields> {
  if (run.mode === 'plan') {
    const inCI = change.decision.kind === 'none' && change.decision.reason === 'ci';
    return {
      advancedRef: null,
      plannedAdvanceRef:
        change.advancement === null
          ? null
          : { name: change.advancement.name, hash: run.destinationHash },
      diagnostics: inCI
        ? [
            refNotAdvancedInCIDiagnostic({
              command: change.command,
              unstoredSnapshot: await unstoredSnapshotOf(
                change.command,
                change.migrationsDir,
                run.destinationHash,
              ),
              rerun: undefined,
            }),
          ]
        : [],
    };
  }
  const written = await advanceRefAfterChange({
    ...change,
    hash: run.markerHash ?? run.destinationHash,
  });
  return { ...written, plannedAdvanceRef: null };
}

/**
 * The command that writes the ref later: `migration ref set` when the snapshot is stored and that
 * command accepts the hash, which needs no database; otherwise the run's command with
 * `--advance-ref` and without its statements, which applies nothing if the contract has not changed
 * since, and writes the snapshot and the ref.
 */
function refNotWrittenDiagnostic(inputs: {
  readonly ref: { readonly name: string; readonly hash: string };
  readonly failure: RefWriteFailure;
  readonly changed: string;
  readonly invocation: CliInvocation;
  readonly refSetAccepts: boolean;
  readonly rerun: string;
}): Diagnostic {
  const { ref, failure, rerun } = inputs;
  const nextAction = {
    pointer: inputs.refSetAccepts
      ? runCommandAction(
          `Point ref "${ref.name}" at the contract the database is at`,
          cliCommand(inputs.invocation, 'migration ref set', [shellQuoted(ref.name), ref.hash]),
        )
      : runCommandAction(`Write ref "${ref.name}" once the directory is writable`, rerun),
    snapshot: runCommandAction(
      `Write ref "${ref.name}" and its snapshot once the directory is writable`,
      rerun,
    ),
    'store-check': chooseAction(
      `Repair the snapshot store entry for ${ref.hash}, which could not be read, then run \`${rerun}\``,
    ),
  }[failure.failedAt];
  return {
    code: 'MIGRATION.REF_NOT_WRITTEN',
    severity: 'warn',
    summary: `${inputs.changed}, but ref "${ref.name}" was not written`,
    why: `The database is at contract ${ref.hash}, and ref "${ref.name}" could not be moved there: ${failure.reason}`,
    nextActions: [nextAction],
    meta: {
      name: ref.name,
      hash: ref.hash,
      reason: failure.reason,
      ...ifDefined('causeCode', failure.causeCode),
    },
  };
}

/**
 * The notice that CI detection alone kept `db` where it was. A preview (`rerun` undefined) says what
 * an apply would do and offers no command. When the store lacks the contract's snapshot, it says
 * the run stored none, since a later `db update` with statements reads it.
 */
function refNotAdvancedInCIDiagnostic(inputs: {
  readonly command: ConfigRefRuleCommand;
  /** The hash whose snapshot the run did not store, when the notice should say so. */
  readonly unstoredSnapshot: string | undefined;
  readonly rerun: string | undefined;
}): Diagnostic {
  const { command, rerun } = inputs;
  const preview = rerun === undefined;
  const snapshotClause =
    inputs.unstoredSnapshot === undefined
      ? ''
      : ` ${preview ? 'An apply here would also store' : 'It also stored'} no snapshot of contract ${inputs.unstoredSnapshot}, which a later db update with statements such as --rename needs.`;
  return {
    code: 'MIGRATION.REF_NOT_ADVANCED_IN_CI',
    severity: 'info',
    summary: preview
      ? `Ref "${DEFAULT_ADVANCE_REF}" would not be advanced: the CLI detected CI`
      : `Ref "${DEFAULT_ADVANCE_REF}" was not advanced: the CLI detected CI`,
    why: `${command} advances the db ref only outside CI.${snapshotClause} Unless the CI variable is false, which turns detection off whatever else is set, the CLI detects CI when CI is set or when a variable that CI services set is present, such as BUILD_NUMBER, BUILD_ID or GITHUB_ACTIONS. In a pipeline this is expected, and --no-advance-ref silences this notice. If this is your development machine, a variable in your shell or in a .env file that prisma.config.ts loads turned advancement off.`,
    nextActions: [
      chooseAction(
        'If this is your development machine and not CI: unset the variable that made the CLI detect CI, or set CI=false, so later runs advance the db ref',
      ),
      preview
        ? chooseAction(
            `If this is your development machine and not CI: pass --advance-ref ${DEFAULT_ADVANCE_REF} to the apply to advance ref "${DEFAULT_ADVANCE_REF}"`,
          )
        : runCommandAction(
            `If this is your development machine and not CI: advance ref "${DEFAULT_ADVANCE_REF}" now`,
            rerun,
          ),
      chooseAction('In a pipeline: pass --no-advance-ref to silence this notice'),
    ],
  };
}
