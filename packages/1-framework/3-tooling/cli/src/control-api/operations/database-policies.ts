import { errorDatabasePoliciesCorrupt } from '@internal/errors/execution';
import {
  type ChangeStrategy,
  DATA_PROTECTION_KEYS,
  type DatabaseConfigRecord,
  type DatabasePolicies,
  type DatabasePolicyDifference,
  type DeclaredDatabasePolicies,
  databasePoliciesOf,
  databasePolicyDifferences,
  parseDeclaredDatabasePolicies,
  withDeclaredDatabasePolicies,
} from '@internal/framework-components/control';
import type { ContractSignatureRecordLike } from '@internal/migration-tools/aggregate-verification';
import type { NamedRef } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { CliStructuredError } from '../../utils/cli-errors';
import {
  type ChangePolicyCheckedCommand,
  type DataProtectionCheckedCommand,
  type DataProtectionRefusedOperation,
  errorChangePolicyForbids,
  errorDataProtectionForbids,
  errorPolicyMismatch,
  type PolicySource,
} from '../../utils/policy-errors';
import {
  type DataProtectionKey,
  FORBIDDEN_LEVEL,
  PERMITTED_LEVEL,
} from '../../utils/policy-settings';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';
import {
  type MigrationPlanArguments,
  migrationPlanForDatabase,
  type PlanSpace,
} from './plan-arguments';

/**
 * The database's policies in force: what its config records, filled from the defaults. Recorded
 * policies that are not valid are corrupt policies, named by where they are recorded.
 */
export function databasePoliciesInForce(
  config: DatabaseConfigRecord,
  databaseConfigLocation: string,
): DatabasePolicies {
  const inForce = databasePoliciesOf(config);
  if (!inForce.ok) {
    throw errorDatabasePoliciesCorrupt({ why: inForce.failure.why, databaseConfigLocation });
  }
  return inForce.value;
}

/**
 * The change policy somebody declared for a database: the one it records when that names one way,
 * else the one `ref` declares, or undefined when neither does. A record that names both ways may be
 * only the default: recording any setting of a ref's policies fills in the others.
 */
export function declaredChangeOf(
  config: DatabaseConfigRecord,
  ref: Pick<NamedRef, 'policies'> | undefined,
): readonly ChangeStrategy[] | undefined {
  const recorded =
    config.policies === undefined ? undefined : parseDeclaredDatabasePolicies(config.policies);
  const change = recorded?.ok ? recorded.value.change : undefined;
  return change !== undefined && new Set(change).size === 1 ? change : ref?.policies?.change;
}

/** The policies a run records: the ref's declarations laid over those in force, and what changed. */
export interface DatabasePoliciesToWrite {
  readonly policies: DatabasePolicies;
  readonly differences: readonly DatabasePolicyDifference[];
}

/** The policies a run was checked against, and those it records when it consents to a change. */
export interface CheckedDatabasePolicies {
  readonly inForce: DatabasePolicies;
  readonly toWrite: DatabasePoliciesToWrite | undefined;
}

const STRATEGY_OF: Record<ChangePolicyCheckedCommand, ChangeStrategy> = {
  'db migrate': 'migrate',
  'db init': 'reconcile',
  'db update': 'reconcile',
  'db sign': 'reconcile',
};

/**
 * Checks a run against the database's policies, once, before it plans anything. A ref whose
 * declared policies differ refuses the run unless `permitPolicyChange` consents to recording
 * them. Then the change policy the run would leave in force must permit the command.
 */
export function checkRunPolicies(args: {
  readonly command: ChangePolicyCheckedCommand;
  /** The application space, whose migrations and refs the refusal's advice names. */
  readonly app: PlanSpace & { readonly spaceId: string };
  /** The signatures the run read, which say where the database is. */
  readonly signatures: ReadonlyMap<string, ContractSignatureRecordLike | null>;
  readonly inForce: DatabasePolicies;
  readonly ref: NamedRef | undefined;
  readonly permitPolicyChange: boolean;
  /** Run even when the change policy forbids the command (`db sign --force`). Every other check still applies. */
  readonly overrideChangePolicy: boolean;
  /** The contract the run moves the database to: the ref's, when there is one. */
  readonly targetHash: string;
  readonly invocation: CliInvocation | undefined;
}): Result<CheckedDatabasePolicies, CliStructuredError> {
  const { app, inForce, ref } = args;
  const appSpaceId = app.spaceId;
  const declared = ref?.policies;
  const differences = declared === undefined ? [] : databasePolicyDifferences(declared, inForce);
  if (ref !== undefined && differences.length > 0 && !args.permitPolicyChange) {
    return notOk(errorPolicyMismatch({ spaceId: appSpaceId, refName: ref.name, differences }));
  }
  const toWrite =
    declared !== undefined && differences.length > 0
      ? { policies: withDeclaredDatabasePolicies(inForce, declared), differences }
      : undefined;
  const required = STRATEGY_OF[args.command];
  const declaresChange = toWrite !== undefined && declared?.change !== undefined;
  const change = toWrite?.policies.change ?? inForce.change;
  if (!change.includes(required) && !args.overrideChangePolicy) {
    return notOk(
      errorChangePolicyForbids({
        spaceId: appSpaceId,
        command: args.command,
        change,
        source:
          declaresChange && ref !== undefined
            ? { kind: 'ref', refName: ref.name }
            : { kind: 'database' },
        targetHash: args.targetHash,
        migrationPlan: migrationPlanForDatabase(
          app,
          args.signatures.get(app.spaceId),
          ref === undefined
            ? { kind: 'contract', hash: args.targetHash }
            : { kind: 'ref', name: ref.name },
          inForce.change.includes('reconcile') ? cliCommand(args.invocation, 'db sign') : undefined,
        ),
        ref:
          ref === undefined
            ? undefined
            : { name: ref.name, permitPolicyChange: args.permitPolicyChange },
        invocation: args.invocation,
      }),
    );
  }
  return ok({ inForce, toWrite });
}

/** The data protection levels a checked run obeys: those it records when it consents to a change, otherwise those in force. */
export function dataProtectionOfRun(
  checked: CheckedDatabasePolicies,
): DatabasePolicies['dataProtection'] {
  return checked.toWrite?.policies.dataProtection ?? checked.inForce.dataProtection;
}

/** The data protection settings a checked run obeys at their `permitted` level: nobody is asked about what they cover. */
export function permittedSettingsOfRun(
  checked: CheckedDatabasePolicies,
): readonly DataProtectionKey[] {
  const levels = dataProtectionOfRun(checked);
  return DATA_PROTECTION_KEYS.filter((setting) => levels[setting] === PERMITTED_LEVEL[setting]);
}

/** Each data protection setting at its `forbidden` level, with where that level is recorded. */
export type ForbiddingSettings = Partial<Record<DataProtectionKey, PolicySource>>;

function forbiddingSettings(
  levels: DeclaredDatabasePolicies['dataProtection'],
  sourceOf: (setting: DataProtectionKey) => PolicySource,
): ForbiddingSettings {
  return Object.fromEntries(
    DATA_PROTECTION_KEYS.flatMap((setting) =>
      levels?.[setting] === FORBIDDEN_LEVEL[setting] ? [[setting, sourceOf(setting)] as const] : [],
    ),
  );
}

/**
 * The settings a checked run forbids. A setting the run records from `ref` is the ref's; any other
 * is the database's.
 */
export function forbiddingSettingsOfRun(
  checked: CheckedDatabasePolicies,
  ref: NamedRef | undefined,
): ForbiddingSettings {
  const declared = checked.toWrite === undefined ? undefined : ref?.policies?.dataProtection;
  return forbiddingSettings(dataProtectionOfRun(checked), (setting) =>
    ref !== undefined && declared?.[setting] !== undefined
      ? { kind: 'ref', refName: ref.name }
      : { kind: 'database' },
  );
}

/** The settings `ref` declares at their `forbidden` level, which a plan made for it obeys. */
export function forbiddingSettingsOfRef(ref: NamedRef): ForbiddingSettings {
  return forbiddingSettings(ref.policies?.dataProtection, () => ({
    kind: 'ref',
    refName: ref.name,
  }));
}

/** Refuses the operations that lose data or change access where a forbidden setting covers them; `undefined` when none is refused. */
export function refuseForbiddenChanges(args: {
  readonly appSpaceId: string;
  readonly command: DataProtectionCheckedCommand;
  readonly forbidden: ForbiddingSettings;
  readonly dataLoss: readonly DataProtectionRefusedOperation[];
  readonly accessChanges: readonly DataProtectionRefusedOperation[];
  readonly invocation: CliInvocation | undefined;
  readonly migrationPlan?: MigrationPlanArguments;
}): CliStructuredError | undefined {
  const operationsOf = { dataLoss: args.dataLoss, accessWidening: args.accessChanges };
  const refusals = DATA_PROTECTION_KEYS.flatMap((setting) => {
    const source = args.forbidden[setting];
    const operations = operationsOf[setting];
    return source === undefined || operations.length === 0 ? [] : [{ setting, source, operations }];
  });
  return refusals.length === 0
    ? undefined
    : errorDataProtectionForbids({
        spaceId: args.appSpaceId,
        command: args.command,
        refusals,
        invocation: args.invocation,
        ...ifDefined('migrationPlan', args.migrationPlan),
      });
}
