import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { relative } from 'pathe';
import {
  type MigrationPlanArgument,
  type MigrationPlanArguments,
  type MigrationPlanTargetArgument,
  migrationPlanFromForStatements,
  noSignatureReplayText,
} from '../control-api/operations/plan-arguments';
import { shellQuoted } from '../control-api/statements/statement-flag';
import { chooseAction, editFileAction, runCommandAction } from './next-actions';

/**
 * Where the user ran the CLI from, the `--config` they gave it, as they typed it, whether they
 * gave it `--db`, and whether the config's `db.connection` has no value.
 */
export interface CliInvocation {
  readonly cwd: string;
  readonly configPath: string | undefined;
  readonly dbGiven: boolean;
  /** The config's `db.connection` has no value when the command runs. */
  readonly configLacksConnection?: boolean;
  /** The flags other than statements that a re-run of the same command repeats: those the user gave. */
  readonly rerunArgs?: readonly string[];
  /** The run's statements, as flags, which another command that plans the same change repeats. */
  readonly statementArgs?: readonly string[];
  /** Whether the run was a dry run, which the `db update` operation sets from its mode; the re-run to the emitted contract keeps it. */
  readonly dryRun?: boolean;
  /** The run's `--to` as the user wrote it: a ref, a contract hash, or a migration's directory or name. */
  readonly targetArgument?: string;
  /** The ref the run's `--to` named, when it named one. */
  readonly targetRef?: string;
  /** The ref the run advances once it has applied, when it advances one. */
  readonly refToAdvance?: string;
}

/** The invocation of a command run with `ctx`, given `--db` when `db` is defined. */
export function cliInvocation(
  ctx: {
    readonly cwd: string;
    readonly configPath: string | undefined;
    readonly config: { readonly db?: { readonly connection?: unknown } };
  },
  db: string | undefined,
): CliInvocation {
  return {
    cwd: ctx.cwd,
    configPath: ctx.configPath,
    dbGiven: db !== undefined,
    configLacksConnection: lacksConnection(ctx.config),
  };
}

/** Whether `config`'s `db.connection` has no value: it is unset or an empty string. */
function lacksConnection(config: { readonly db?: { readonly connection?: unknown } }): boolean {
  const connection = config.db?.connection;
  return connection === undefined || connection === '';
}

/**
 * Whether advice names the database with `--db`: when the run was given one, so it acts on the same
 * database, or when the config's `db.connection` has no value, so a command that connects cannot
 * run without it.
 */
export function advisesDbFlag(invocation: CliInvocation | undefined): boolean {
  return invocation?.dbGiven === true || invocation?.configLacksConnection === true;
}

/** The flags of `db migrate` or `db update` that a re-run repeats, as the user gave them. */
export function rerunFlags(flags: {
  readonly to: string | undefined;
  readonly advanceRef: string | undefined;
  readonly noAdvanceRef: boolean | undefined;
  readonly permitPolicyChange: boolean | undefined;
}): readonly string[] {
  return [
    ...(flags.to === undefined ? [] : ['--to', shellQuoted(flags.to)]),
    ...(flags.advanceRef === undefined ? [] : ['--advance-ref', shellQuoted(flags.advanceRef)]),
    ...(flags.noAdvanceRef === true ? ['--no-advance-ref'] : []),
    ...(flags.permitPolicyChange === true ? ['--permit-policy-change'] : []),
  ];
}

/** The `db migrate` the user ran, with the flags they gave. */
export function dbMigrateRerun(invocation: CliInvocation): string {
  return cliCommand(invocation, 'db migrate', invocation.rerunArgs ?? []);
}

/** The `db migrate` that moves the database to `ref`, or to the emitted contract when there is none. */
export function dbMigrateTo(
  invocation: CliInvocation | undefined,
  ref: string | undefined,
): string {
  return cliCommand(invocation, 'db migrate', ref === undefined ? [] : ['--to', shellQuoted(ref)]);
}

/**
 * The `db migrate` that applies a migration planned after changing the contract source: it ends at
 * the new emitted contract, so it leaves out the user's `--to` and the `--permit-policy-change`
 * that goes with it, and keeps the other flags.
 */
export function dbMigrateToEmitted(invocation: CliInvocation): string {
  return cliCommand(invocation, 'db migrate', flagsToEmitted(invocation));
}

/** Like {@link dbMigrateToEmitted}, but to `ref`, so it runs the migrations that provide the invariants `ref` requires. */
export function dbMigrateToRef(invocation: CliInvocation, ref: string): string {
  return cliCommand(invocation, 'db migrate', ['--to', ref, ...flagsToEmitted(invocation)]);
}

/**
 * The `db update` that follows a change of the contract source: like {@link dbMigrateToEmitted}, it
 * goes to the new emitted contract, so it leaves out the user's `--to` and `--permit-policy-change`,
 * and repeats the run's statements.
 */
export function dbUpdateToEmitted(
  invocation: CliInvocation,
  options: { readonly withoutVerbs?: readonly string[] } = {},
): string {
  return cliCommand(invocation, 'db update', [
    ...(invocation.dryRun === true ? ['--dry-run'] : []),
    ...flagsToEmitted(invocation),
    ...statementsWithout(invocation, options.withoutVerbs ?? []),
  ]);
}

/** Whether the run gave a statement with one of `verbs`, such as the `--delete` that answers a data loss question. */
export function givesStatement(
  invocation: CliInvocation | undefined,
  verbs: readonly string[],
): boolean {
  return (invocation?.statementArgs ?? []).length !== statementsWithout(invocation, verbs).length;
}

function statementsWithout(
  invocation: CliInvocation | undefined,
  verbs: readonly string[],
): readonly string[] {
  return (invocation?.statementArgs ?? []).filter(
    (flag) => !verbs.some((verb) => flag.split(/[\s=]/)[0] === `--${verb}`),
  );
}

/**
 * What becomes of the stopped run's `--to` when advice runs again to the emitted contract after a
 * change of the contract source, as sentences without a final period: where this run goes instead;
 * what becomes of the ref that `--to` named; and, when the stopped run had `--permit-policy-change`,
 * how to record the ref's policies with `recordPolicies`, the command that ran, without its
 * statements. `stoppedRun` names the run that stopped, such as "the refused run". After a dry run it
 * says what an apply would do. Empty when the stopped run had no `--to`.
 *
 * `migration ref set` takes only a contract a migration on disk ends at. After `db migrate` or
 * `migration plan` the emitted contract is one, once planned; after `db update` it usually is not,
 * so there the advice says to add `--advance-ref` to the run instead (`refMovesBy`).
 *
 * `runs` is `several` when the advice gives a choice of runs, each to the emitted contract.
 */
export function afterRunToEmitted(
  invocation: CliInvocation,
  stoppedRun: string,
  recordPolicies: string | undefined,
  refMovesBy: 'refSet' | 'advanceRef',
  runs: 'one' | 'several' = 'one',
): readonly string[] {
  const several = runs === 'several';
  const ref = invocation.targetRef;
  const named =
    ref === undefined
      ? invocation.targetArgument === undefined
        ? undefined
        : `\`--to ${shellQuoted(invocation.targetArgument)}\``
      : `\`${ref}\``;
  if (named === undefined) return [];
  const dryRun = invocation.dryRun === true;
  const goes = dryRun
    ? `Without --dry-run, ${several ? 'each of these runs' : 'that run'} would go to the emitted contract, not to the one ${named} names`
    : `${several ? 'Each of these runs goes' : 'That run goes'} to the emitted contract, not to the one ${named} names`;
  const succeeds = several ? 'Once one succeeds' : 'Once it succeeds';
  if (ref === undefined) return [goes];
  const refSet = cliCommand(invocation, 'migration ref set', [
    shellQuoted(ref),
    CONTRACT_PLACEHOLDER,
  ]);
  const becomes =
    invocation.refToAdvance === ref
      ? [
          dryRun
            ? `${succeeds}, it would also move \`${ref}\` to the emitted contract`
            : `${succeeds}, it moves \`${ref}\` to the emitted contract`,
        ]
      : [
          dryRun
            ? `\`${ref}\` would still name the contract ${stoppedRun} was going to`
            : `\`${ref}\` still names the contract ${stoppedRun} was going to`,
          refMovesBy === 'advanceRef'
            ? `To also point it at the emitted contract, ${advanceRefStep(invocation, ref)}`
            : `To point it at the emitted contract, run \`${refSet}\` with the emitted contract's hash`,
        ];
  const policies =
    recordPolicies !== undefined && (invocation.rerunArgs ?? []).includes('--permit-policy-change')
      ? [
          dryRun
            ? `${several ? 'These runs would' : 'That run would'} record none of \`${ref}\`'s policies`
            : `${several ? 'These runs record' : 'That run records'} none of \`${ref}\`'s policies`,
          `Once \`${ref}\` names the emitted contract, run \`${recordPolicies}\` to record them`,
        ]
      : [];
  return [goes, ...becomes, ...policies];
}

/** `text` followed by `sentences`, each its own sentence; the result has no final period. */
/** How to make the run to the emitted contract advance `ref`, given the advance-ref flags it repeats. */
function advanceRefStep(invocation: CliInvocation, ref: string): string {
  const args = invocation.rerunArgs ?? [];
  const wanted = `\`--advance-ref ${shellQuoted(ref)}\``;
  if (args.includes('--no-advance-ref')) {
    return `replace \`--no-advance-ref\` with ${wanted} in that run`;
  }
  const given = args.indexOf('--advance-ref');
  const other = given === -1 ? undefined : args[given + 1];
  return other === undefined
    ? `add ${wanted} to that run`
    : `replace \`--advance-ref ${other}\` with ${wanted} in that run`;
}

export function withSentences(text: string, sentences: readonly string[]): string {
  return [text, ...sentences].join('. ');
}

function flagsToEmitted(invocation: CliInvocation): readonly string[] {
  const given = invocation.rerunArgs ?? [];
  return given.filter(
    (word, index) =>
      word !== '--to' && given[index - 1] !== '--to' && word !== '--permit-policy-change',
  );
}

/**
 * The `db migrate` that applies what a failed `db update` advises to plan to `to`. It repeats the
 * flags the user gave `db update`, which `db migrate` takes with the same meaning: `--to`, and
 * `--advance-ref` and `--permit-policy-change`, without which it would not do what `db update` was
 * asked to. Without a `--to` among them, it takes the plan's.
 */
export function dbUpdateApplyCommand(
  invocation: CliInvocation | undefined,
  to: MigrationPlanTargetArgument,
): string {
  const given = invocation?.rerunArgs ?? [];
  const target = given.includes('--to') || to.kind === 'none' ? [] : argumentWords('--to', to);
  return cliCommand(invocation, 'db migrate', [...target, ...given]);
}

/**
 * The `db update` the user ran, with the flags they gave and `statements`, by default the run's own.
 * It always prints the apply, whatever the run's mode: after a dry run, the next step is to apply.
 */
export function dbUpdateRerun(
  invocation: CliInvocation,
  statements: readonly string[] = invocation.statementArgs ?? [],
): string {
  return cliCommand(invocation, 'db update', [...(invocation.rerunArgs ?? []), ...statements]);
}

/**
 * The commands whose flags include `--db` (`dbFlag`, which a test checks), which advice gives
 * `--db <url>` when it names the database that way.
 */
const COMMANDS_TAKING_DB: ReadonlySet<string> = new Set([
  'contract infer',
  'db init',
  'db migrate',
  'db schema',
  'db sign',
  'db update',
  'db verify',
  'migration log',
  'migration status',
]);

function configWords(configPath: string | undefined): readonly string[] {
  return configPath === undefined ? [] : ['--config', shellQuoted(configPath)];
}

/**
 * A CLI command as advice prints it: `{bin}`, the command and its arguments, the `--config` the CLI
 * was given, and, for a command that takes `--db`, `--db <url>` when the CLI was given
 * `--db` or the config's `db.connection` has no value, so it runs as printed from the directory the CLI ran
 * in, against the same database. The URL stays a placeholder because it can hold credentials.
 */
export function cliCommand(
  invocation: CliInvocation | undefined,
  command: string,
  args: readonly string[] = [],
): string {
  return [
    '{bin}',
    command,
    ...args,
    ...configWords(invocation?.configPath),
    ...(advisesDbFlag(invocation) && COMMANDS_TAKING_DB.has(command) ? ['--db', '<url>'] : []),
  ].join(' ');
}

/** A `migration plan` that starts at `from`, as advice prints it; `from` resolves as printed. */
export function printedPlanCommand(
  invocation: CliInvocation | undefined,
  from: WrittenPlanArgument,
  flags: readonly string[],
): string {
  return cliCommand(invocation, 'migration plan', [...argumentWords('--from', from), ...flags]);
}

/** What advice prints where `--from` is for the user to choose. */
export const CONTRACT_PLACEHOLDER = '<contract>';

/**
 * A `migration plan` as advice prints it:
 * - `runs`: the command runs as printed;
 * - `fill`: a choice: its `--from` is {@link CONTRACT_PLACEHOLDER}, or the one candidate, and `fill`
 *   says why and what it takes;
 * - `none`: no `migration plan` can do it, and `reason` says why.
 */
export type PrintedPlan =
  | { readonly kind: 'runs'; readonly command: string }
  | { readonly kind: 'fill'; readonly command: string; readonly fill: string }
  | { readonly kind: 'none'; readonly reason: string };

/** The `migration plan` that goes from `plan.from` to `plan.to` (the emitted contract when absent) with `flags`. */
export function printedPlan(
  invocation: CliInvocation | undefined,
  plan: { readonly from: MigrationPlanArgument; readonly to?: MigrationPlanTargetArgument },
  flags: readonly string[],
): PrintedPlan {
  const { to = { kind: 'default' } as const } = plan;
  const from = carriesStatement(flags) ? migrationPlanFromForStatements(plan.from) : plan.from;
  if (from.kind === 'none' || to.kind === 'none') {
    const reasons = [from, to].flatMap((argument) =>
      argument.kind === 'none' ? [argument.reason] : [],
    );
    return { kind: 'none', reason: reasons.join('. ') };
  }
  const words = [...argumentWords('--to', to), ...flags];
  return from.kind === 'ambiguous'
    ? printedChoicePlan(invocation, from, words)
    : { kind: 'runs', command: printedPlanCommand(invocation, from, words) };
}

/**
 * What advice prints to move the database where a run was going, by how it gets there through
 * migrations:
 * - a {@link PrintedPlan} that runs or is a choice: plan a migration with it, then `afterPlan`,
 *   which adds any invariant the target requires, runs the migration.ts it writes and applies it
 *   with `apply`; `afterPlanActions` are the same steps as next actions;
 * - `at-target`: the database is already there, as `reason` says, and there is nothing to move;
 * - `on-disk`: migrations on disk lead there; `reason` says why no plan is printed, `text` says to
 *   apply them with `apply`, and `adoptFirst`, for a database with no signature, how to adopt one that
 *   is not empty before that;
 * - `none`: no `migration plan` moves it, for `reason`, which says what does where something can;
 *   `applyFirst` when the database has to apply migrations on disk before the command runs again.
 */
export type PrintedWayToTarget =
  | (Exclude<PrintedPlan, { readonly kind: 'none' }> & {
      readonly afterPlan: string;
      readonly afterPlanActions: readonly NextAction[];
    })
  | { readonly kind: 'none'; readonly reason: string; readonly applyFirst?: ApplyFirst }
  | { readonly kind: 'at-target'; readonly reason: string }
  | {
      readonly kind: 'on-disk';
      readonly reason: string;
      readonly apply: string;
      readonly text: string;
      readonly adoptFirst?: string;
    };

/**
 * The `db migrate` that applies migrations on disk the database has not applied, which `runs` as
 * printed unless the user chooses its `--to`, after `adoptFirst` for a database with no signature;
 * `text` says to run it and then the command again. When `emptyOnly`, `command` and `text` are right
 * only for an empty database.
 */
export interface ApplyFirst {
  readonly command: string;
  readonly emptyOnly: boolean;
  readonly runs: boolean;
  readonly text: string;
  readonly adoptFirst?: string;
}

/**
 * How advice moves the database `plan` describes to `plan.to`: with the `migration plan` from
 * `plan.from` with `flags`, by applying migrations on disk, or why neither can. `apply` is the
 * `db migrate` that applies the result, by default the one that follows `db update`.
 */
export function printedWayToTarget(
  invocation: CliInvocation | undefined,
  plan: MigrationPlanArguments,
  flags: readonly string[],
  apply: string = dbUpdateApplyCommand(invocation, plan.to),
): PrintedWayToTarget {
  const target = targetText(plan.to);
  const migrations = plan.migrationsToTarget ?? { kind: 'plan-needed', missingInvariants: [] };
  switch (migrations.kind) {
    case 'none-needed':
      return {
        kind: 'at-target',
        reason: `The database is already at ${target} and records every invariant it requires, so there is no migration to apply`,
      };
    case 'on-disk': {
      const onDisk = `Migrations on disk already lead from the database to ${target}, so a migration planned now would be a second path between the same two contracts, and \`db migrate\` applies only one of them`;
      const adoptFirst = noSignatureText(invocation, plan);
      const reason = adoptFirst === undefined ? onDisk : `${onDisk}. ${adoptFirst}`;
      const applyThem = onlyWhenEmpty(adoptFirst, plan)
        ? 'On an empty database, apply them'
        : 'Apply them';
      return {
        kind: 'on-disk',
        reason,
        apply,
        text: `${reason}. ${applyThem} with \`${apply}\`, which names the migration.ts to change if one of them fails`,
        ...ifDefined('adoptFirst', adoptFirst),
      };
    }
    case 'at-target-missing-invariants': {
      const { missingInvariants, newMigration } = migrations;
      return {
        kind: 'none',
        reason: `The database is at ${target}, but its contract signature does not record data changes ${andList(missingInvariants)}, which ${target} requires. No migration from ${target} to itself provides them, and \`migration plan\` cannot write one, because a plan from a contract to itself is empty. ${selfDataMigrationText(invocation, { target, invariants: missingInvariants, newMigration, apply })}`,
      };
    }
    case 'plan-needed': {
      const adoptFirst = noSignatureText(invocation, plan);
      if (
        plan.startsAfterUnapplied === true &&
        carriesStatement(flags) &&
        plan.from.kind !== 'none' &&
        !(plan.from.kind === 'reference' && plan.from.reference === '@empty')
      ) {
        return applyUnappliedFirst(
          invocation,
          plan.from,
          adoptFirst,
          onlyWhenEmpty(adoptFirst, plan),
        );
      }
      const printed = printedPlan(invocation, plan, flags);
      if (printed.kind === 'none') return printed;
      const { missingInvariants } = migrations;
      const provide =
        missingInvariants.length === 0
          ? ''
          : `add to it ${transformsText(missingInvariants)}; then `;
      const run = `${provide}run the migration.ts that plan writes with \`${writtenMigrationRunCommand(invocation)}\``;
      return {
        ...printed,
        afterPlan:
          adoptFirst === undefined
            ? `${run}; then run \`${apply}\``
            : `${run}. ${adoptFirst}. ${onlyWhenEmpty(adoptFirst, plan) ? 'Then, on an empty database, run' : 'Then run'} \`${apply}\``,
        afterPlanActions: [
          ...(missingInvariants.length === 0
            ? []
            : [editFileAction(`Then add to it ${transformsText(missingInvariants)}`)]),
          runCommandAction(
            'Then run the migration.ts that plan writes',
            writtenMigrationRunCommand(invocation),
          ),
          ...(adoptFirst === undefined ? [] : [adoptFirstAction(adoptFirst)]),
          runCommandAction(
            onlyWhenEmpty(adoptFirst, plan)
              ? 'Then, on an empty database, apply the migrations'
              : 'Then apply the migrations to the database',
            apply,
          ),
        ],
      };
    }
    default: {
      const later: FutureCase = migrations.kind;
      throw new InvariantError(`The migrations to a plan's target are of kind "${later}".`);
    }
  }
}

/**
 * For a database with no signature in a space with migrations, why `db migrate` fits it only when it
 * is empty, and how to adopt it when it is not, or that `db sign` cannot when its change policy
 * refuses it.
 */
export function noSignatureText(
  invocation: CliInvocation | undefined,
  plan: MigrationPlanArguments,
): string | undefined {
  if (plan.position?.kind !== 'unmarked' || plan.startsAfterUnapplied !== true) return undefined;
  return noSignatureReplayText(
    plan.signRefused === true
      ? undefined
      : cliCommand(invocation, 'db sign', [CONTRACT_PLACEHOLDER]),
    cliCommand(invocation, 'migration list'),
  );
}

/** The advice for a database with no signature as a choice of its own, a sentence that ends with a full stop. */
export function adoptFirstAction(adoptFirst: string): NextAction {
  return chooseAction(`${adoptFirst}.`);
}

/** Whether advice for a database with no signature applies only to an empty one, because its change policy leaves `db sign` no way to adopt one that is not. */
export function onlyWhenEmpty(
  adoptFirst: string | undefined,
  plan: MigrationPlanArguments,
): boolean {
  return adoptFirst !== undefined && plan.signRefused === true;
}

/**
 * Why advice that carries a statement prints no plan from `from`, past migrations on disk the
 * database has not applied: one of them may already make the change. It says to apply them first,
 * after `adoptFirst` for a database with no signature, then run the command again. It never offers
 * `@empty` as where to apply them to, since that empties the database.
 */
function applyUnappliedFirst(
  invocation: CliInvocation | undefined,
  from: Exclude<MigrationPlanArgument, { readonly kind: 'none' }>,
  adoptFirst: string | undefined,
  emptyOnly: boolean,
): Extract<PrintedWayToTarget, { readonly kind: 'none' }> {
  const lead =
    'Migrations on disk that the database has not applied come before where a plan for this change would start, and one of them may already make the change, so the plan could not carry it';
  const candidates =
    from.kind === 'ambiguous' ? from.candidates.filter((each) => each !== '@empty') : [];
  const [onlyCandidate] = candidates;
  const end =
    from.kind === 'reference'
      ? from.reference
      : candidates.length === 1 && onlyCandidate !== undefined
        ? onlyCandidate
        : CONTRACT_PLACEHOLDER;
  const runs = end !== CONTRACT_PLACEHOLDER;
  const command = cliCommand(invocation, 'db migrate', ['--to', runs ? shellQuoted(end) : end]);
  const migrate = `\`${command}\``;
  const choose =
    !runs && candidates.length > 0
      ? `, replacing ${CONTRACT_PLACEHOLDER} with one of ${candidates.map((each) => `\`${each}\``).join(', ')}`
      : '';
  const apply = `${emptyOnly ? 'On an empty database, apply' : 'Apply'} them first with ${migrate}${choose}, which names the migration.ts to change if one of them fails, then run the command again`;
  return {
    kind: 'none',
    reason: adoptFirst === undefined ? `${lead}. ${apply}` : `${lead}. ${adoptFirst}. ${apply}`,
    applyFirst: {
      command,
      emptyOnly,
      runs,
      text: apply,
      ...ifDefined('adoptFirst', adoptFirst),
    },
  };
}

/**
 * A `--name` for a migration that provides `invariants`: the ids, with every character a migration's
 * directory name drops replaced by `_`, so it needs no shell quoting.
 */
function dataMigrationName(invariants: readonly string[]): string {
  const name = invariants
    .join('_')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return name.length > 0 ? name : 'data_changes';
}

/** `"a"`, `"a" and "b"`, or `"a", "b" and "c"`. */
function andList(invariants: readonly string[]): string {
  const quoted = invariants.map((id) => JSON.stringify(id));
  const last = quoted.pop();
  return quoted.length === 0 ? (last ?? '') : `${quoted.join(', ')} and ${last}`;
}

/** The `dataTransform` operations a migration adds to provide `invariants`, one for each. */
function dataTransformsText(invariants: readonly string[]): string {
  return invariants.length === 1
    ? `a \`dataTransform\` with \`invariantId\` ${quotedInvariants(invariants)}`
    : `one \`dataTransform\` for each of ${andList(invariants)}, with that name as its \`invariantId\``;
}

/** A migration from a contract to itself that provides data changes, and the command that applies it. */
interface SelfDataMigration {
  readonly target: string;
  readonly invariants: readonly string[];
  readonly newMigration: { readonly from: string; readonly emitFirst: boolean } | undefined;
  readonly apply: string;
  readonly reason?: string;
}

/**
 * The steps that write a migration from `target`, the contract the database is at or must reach, to
 * itself that runs a `dataTransform` for each of `invariants`, then apply it with `apply`, one action
 * per sentence. `reason` follows the first sentence. The last sentence has no full stop.
 */
export function selfDataMigrationText(
  invocation: CliInvocation | undefined,
  migration: SelfDataMigration,
): string {
  const { target, invariants, newMigration, apply } = migration;
  const lead = [
    `Write a migration from ${target} to itself that provides ${andList(invariants)}.`,
    ...(migration.reason === undefined ? [] : [migration.reason]),
  ];
  const finish = (migrationTs: string) => [
    `In ${migrationTs}, add ${dataTransformsText(invariants)}.`,
    `Run that migration.ts with \`${writtenMigrationRunCommand(invocation)}\`.`,
    `Then run \`${apply}\``,
  ];
  if (newMigration === undefined) {
    return [
      ...lead,
      `\`migration new\` cannot start at ${target}, because no migration starts or ends there, so write this one by hand.`,
      ...finish('its migration.ts'),
    ].join(' ');
  }
  const command = `\`${cliCommand(invocation, 'migration new', ['--from', newMigration.from, '--name', dataMigrationName(invariants)])}\``;
  if (!newMigration.emitFirst) {
    return [...lead, `Run ${command}.`, ...finish('the new migration.ts')].join(' ');
  }
  const emit = `\`${cliCommand(invocation, 'contract emit')}\``;
  return [
    ...lead,
    `\`migration new\` writes a migration that ends at the emitted contract, which is not ${target}, so make ${target} the emitted contract first.`,
    `Change your contract source so it describes ${target}.`,
    `Run ${emit}.`,
    `Run ${command}.`,
    'Change your contract source back.',
    `Run ${emit} again, because \`db update\` and \`migration plan\` use the emitted contract.`,
    ...finish('the new migration.ts'),
  ].join(' ');
}

/** {@link selfDataMigrationText} as next actions: one for each command and each file. Text that goes with neither becomes an action of the kind `user-choice`. */
export function selfDataMigrationActions(
  invocation: CliInvocation | undefined,
  migration: SelfDataMigration,
): readonly NextAction[] {
  const { target, invariants, newMigration, apply } = migration;
  const lead = [
    `Write a migration from ${target} to itself that provides ${andList(invariants)}.`,
    ...(migration.reason === undefined ? [] : [migration.reason]),
  ].join(' ');
  const finish = (migrationTs: string) => [
    editFileAction(`Then, in ${migrationTs}, add ${dataTransformsText(invariants)}.`),
    runCommandAction('Then run that migration.ts', writtenMigrationRunCommand(invocation)),
    runCommandAction('Then apply the migrations to the database', apply),
  ];
  if (newMigration === undefined) {
    return [
      chooseAction(
        `${lead} \`migration new\` cannot start at ${target}, because no migration starts or ends there, so write this one by hand.`,
      ),
      ...finish('its migration.ts'),
    ];
  }
  const writeIt = cliCommand(invocation, 'migration new', [
    '--from',
    newMigration.from,
    '--name',
    dataMigrationName(invariants),
  ]);
  if (!newMigration.emitFirst) {
    return [runCommandAction(lead.replace(/\.$/, ''), writeIt), ...finish('the new migration.ts')];
  }
  const emit = cliCommand(invocation, 'contract emit');
  return [
    chooseAction(
      [
        lead,
        `\`migration new\` writes a migration that ends at the emitted contract, which is not ${target}, so make ${target} the emitted contract first.`,
        `Change your contract source so it describes ${target}.`,
      ].join(' '),
    ),
    runCommandAction('Then emit it', emit),
    runCommandAction('Then write the migration', writeIt),
    chooseAction('Then change your contract source back.'),
    runCommandAction(
      'Then run this command again, because `db update` and `migration plan` use the emitted contract',
      emit,
    ),
    ...finish('the new migration.ts'),
  ];
}

function targetText(to: MigrationPlanTargetArgument): string {
  switch (to.kind) {
    case 'reference':
      return `\`${to.reference}\``;
    case 'default':
      return 'the emitted contract';
    case 'none':
      return 'the contract the run moves it to';
    default: {
      const later: FutureCase = to.kind;
      throw new InvariantError(`A plan target of kind "${later}" has no wording.`);
    }
  }
}

export function quotedInvariants(invariants: readonly string[]): string {
  return invariants.map((id) => JSON.stringify(id)).join(', ');
}

/** The `dataTransform` operations that provide `invariants`: each carries one `invariantId`. */
export function transformsText(invariants: readonly string[]): string {
  return invariants.length === 1
    ? `a \`dataTransform\` with \`invariantId\` ${quotedInvariants(invariants)}`
    : `a \`dataTransform\` for each of the invariants ${quotedInvariants(invariants)}, with that invariant as its \`invariantId\``;
}

const STATEMENT_FLAGS: ReadonlySet<string> = new Set([
  '--rename',
  '--delete',
  '--convert',
  '--backfill',
]);

function isStatement(flag: string): boolean {
  return STATEMENT_FLAGS.has(flag.split(/[\s=]/)[0] ?? '');
}

function carriesStatement(flags: readonly string[]): boolean {
  return flags.some(isStatement);
}

/** `flags` without `--rename`, `--delete`, `--convert` and `--backfill`, each written as one word. */
export function withoutStatements(flags: readonly string[]): readonly string[] {
  return flags.filter((flag) => !isStatement(flag));
}

/**
 * A `migration plan` whose `--from` the user chooses, for `choice.reason`, from `choice.candidates`:
 * with one candidate, the command names it and the reason says when it fits.
 */
export function printedChoicePlan(
  invocation: CliInvocation | undefined,
  choice: Extract<MigrationPlanArgument, { readonly kind: 'ambiguous' }>,
  flags: readonly string[],
): Extract<PrintedPlan, { readonly kind: 'fill' }> {
  const [only] = choice.candidates;
  if (choice.candidates.length === 1 && only !== undefined) {
    return {
      kind: 'fill',
      command: printedPlanCommand(invocation, { kind: 'reference', reference: only }, flags),
      fill: choice.reason,
    };
  }
  const statements = carriesStatement(flags);
  const choices =
    choice.candidates.length > 0
      ? `one of ${choice.candidates.map((candidate) => `\`${candidate}\``).join(', ')}`
      : `a contract \`${cliCommand(invocation, 'migration list')}\` shows${statements ? ' or a ref that names one' : ', a ref that names one, or `@empty`'}`;
  return {
    kind: 'fill',
    command: cliCommand(invocation, 'migration plan', ['--from', CONTRACT_PLACEHOLDER, ...flags]),
    fill: `${choice.reason}, so replace ${CONTRACT_PLACEHOLDER} with ${choices}`,
  };
}

/** `plan` quoted for a sentence: its command, followed for `fill` by what to put in its placeholder. */
export function quotedPlan(plan: Exclude<PrintedPlan, { readonly kind: 'none' }>): string {
  return plan.kind === 'runs' ? `\`${plan.command}\`` : `\`${plan.command}\` (${plan.fill})`;
}

/** The next action for `plan`: a command when it runs, otherwise the choice or the reason it has none. */
export function planAction(label: string, plan: PrintedPlan): NextAction {
  switch (plan.kind) {
    case 'runs':
      return runCommandAction(label, plan.command);
    case 'fill':
      return chooseAction(`${label} with \`${plan.command}\`. ${plan.fill}.`);
    case 'none':
      return chooseAction(plan.reason);
  }
}

/** A plan argument that names where a plan starts or ends, written as flags. */
type WrittenPlanArgument = Exclude<MigrationPlanArgument, { readonly kind: 'ambiguous' | 'none' }>;

/**
 * The `migration new` that writes a migration starting at `from`, for code a user wrote by hand,
 * named `name`. Where advice cannot name a start, it prints {@link CONTRACT_PLACEHOLDER}.
 */
export function printedNewMigration(
  invocation: CliInvocation | undefined,
  from: MigrationPlanArgument,
  name: string,
): string {
  const fromWords =
    from.kind === 'ambiguous' || from.kind === 'none'
      ? ['--from', CONTRACT_PLACEHOLDER]
      : argumentWords('--from', from);
  return cliCommand(invocation, 'migration new', [...fromWords, '--name', name]);
}

function argumentWords(flag: string, argument: WrittenPlanArgument): readonly string[] {
  switch (argument.kind) {
    case 'reference':
      return [flag, shellQuoted(argument.reference)];
    case 'default':
      return [];
    default: {
      const later: FutureCase = argument.kind;
      throw new InvariantError(`A plan argument of kind "${later}" has no flags.`);
    }
  }
}

/**
 * The command that runs a `migration.ts`, named relative to the directory the CLI ran in, with the
 * `--config` the CLI was given, so it loads the same config.
 */
export function selfEmitCommand(invocation: CliInvocation, migrationTs: string): string {
  return [
    'node',
    shellQuoted(printedPath(invocation, migrationTs)),
    ...configWords(invocation.configPath),
  ].join(' ');
}

/** The command that runs the `migration.ts` a `migration plan` writes, with its directory a placeholder. */
export function writtenMigrationRunCommand(invocation: CliInvocation | undefined): string {
  return [
    'node',
    '<migration directory>/migration.ts',
    ...configWords(invocation?.configPath),
  ].join(' ');
}

/** A path as advice prints it: relative to the directory the CLI ran in. */
export function printedPath(invocation: CliInvocation, path: string): string {
  return relative(invocation.cwd, path);
}
