import {
  ACCESS_WIDENING_LEVELS,
  CHANGE_STRATEGIES,
  DATA_LOSS_LEVELS,
  type DatabasePolicies,
  type DatabasePolicyDifference,
  type DeclaredDatabasePolicies,
  type MigrationOperationClass,
} from '@internal/framework-components/control';
import type { NamedRef } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import type { FutureCase } from '@internal/utils/types';
import { type } from 'arktype';
import { POLICY_SETTINGS as POLICY_SETTING_KEYS } from '../../utils/policy-settings';

/**
 * A set a later 8.x release may add to: a string, its known values in the schema's description, so a reader
 * expects values it does not know.
 */
export function openSet(known: readonly string[]) {
  return type('string').describe(
    `An open set: a later release may add values. Known values: ${known.join(', ')}`,
  );
}

/** The named cases of a set a later release may add to, without the stand-in for the cases it adds. */
export type KnownCases<T> = T extends FutureCase
  ? never
  : T extends string
    ? string extends T
      ? never
      : T
    : never;

/**
 * Every value of the union `T`, listed once: a value the union gains and the list lacks fails typecheck, so a
 * schema's known values cannot fall behind the type that owns them.
 */
export function everyValueOf<T extends string>() {
  return <const Values extends readonly T[]>(
    values: Values & ([Exclude<T, Values[number]>] extends [never] ? unknown : never),
  ): Values => values;
}

/** The database target: its family and its own id. */
export const targetOutput = type({ familyId: 'string', id: 'string' });
export type TargetOutput = typeof targetOutput.infer;

export function targetOf(source: {
  readonly familyId: string;
  readonly targetId: string;
}): TargetOutput {
  return { familyId: source.familyId, id: source.targetId };
}

/** What a ref declares: an undeclared setting is left out. */
export const declaredPoliciesOutput = type({
  'change?': openSet(CHANGE_STRATEGIES).array(),
  'dataProtection?': {
    'dataLoss?': openSet(DATA_LOSS_LEVELS),
    'accessWidening?': openSet(ACCESS_WIDENING_LEVELS),
  },
});
export type DeclaredPoliciesOutput = typeof declaredPoliciesOutput.infer;

export function declaredPoliciesOf(policies: DeclaredDatabasePolicies): DeclaredPoliciesOutput {
  return {
    ...ifDefined('change', policies.change === undefined ? undefined : [...policies.change]),
    ...ifDefined(
      'dataProtection',
      policies.dataProtection === undefined
        ? undefined
        : {
            ...ifDefined('dataLoss', policies.dataProtection.dataLoss),
            ...ifDefined('accessWidening', policies.dataProtection.accessWidening),
          },
    ),
  };
}

/** The policies a database records, each setting it does not record at its default. */
export const databasePoliciesOutput = type({
  change: openSet(CHANGE_STRATEGIES).array(),
  dataProtection: {
    dataLoss: openSet(DATA_LOSS_LEVELS),
    accessWidening: openSet(ACCESS_WIDENING_LEVELS),
  },
});
export type DatabasePoliciesOutput = typeof databasePoliciesOutput.infer;

export function databasePoliciesOutputOf(policies: DatabasePolicies): DatabasePoliciesOutput {
  return {
    change: [...policies.change],
    dataProtection: {
      dataLoss: policies.dataProtection.dataLoss,
      accessWidening: policies.dataProtection.accessWidening,
    },
  };
}

/** A ref: its name, the storage hash of its contract, the invariants it requires and what it declares. */
export const refOutput = type({
  name: 'string',
  hash: 'string',
  invariants: 'string[]',
  'policies?': declaredPoliciesOutput,
});
export type RefOutput = typeof refOutput.infer;

export function refOf(ref: NamedRef): RefOutput {
  return {
    name: ref.name,
    hash: ref.hash,
    invariants: [...ref.invariants],
    ...ifDefined(
      'policies',
      ref.policies === undefined ? undefined : declaredPoliciesOf(ref.policies),
    ),
  };
}

/** A ref named by a command that reports nothing else about it. */
export const refNameOutput = type({ name: 'string' });

/**
 * A migration, by the names `migration.json` gives it. `from` is left out for a baseline, which starts from no
 * contract.
 */
export const migrationOutput = type({
  dirName: 'string',
  migrationHash: 'string',
  'from?': 'string',
  to: 'string',
});
export type MigrationOutput = typeof migrationOutput.infer;

export function migrationEndsOf(migration: {
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from: string | null;
  readonly to: string;
}): MigrationOutput {
  return {
    dirName: migration.dirName,
    migrationHash: migration.migrationHash,
    ...ifDefined('from', migration.from ?? undefined),
    to: migration.to,
  };
}

const OPERATION_CLASSES = everyValueOf<KnownCases<MigrationOperationClass>>()([
  'additive',
  'widening',
  'destructive',
  'data',
]);

/** An operation of a plan or a migration. Its `label` is text for people and not promised. */
export const operationOutput = type({
  id: 'string',
  label: type('string').describe('What the operation does, for people. Not promised'),
  operationClass: openSet(OPERATION_CLASSES),
});
export type OperationOutput = typeof operationOutput.infer;

export function operationOf(operation: {
  readonly id: string;
  readonly label: string;
  readonly operationClass: string;
}): OperationOutput {
  return { id: operation.id, label: operation.label, operationClass: operation.operationClass };
}

/** The statements a plan's or a migration's operations run, for a person to read. */
export const previewOutput = type({
  statements: type({
    body: type('string').describe('The statement as the database runs it'),
    language: type('string').describe("The statement's language, as the database family names it"),
  }).array(),
});
export type PreviewOutput = typeof previewOutput.infer;

const policyValueOutput = type('string | string[]');

/** A policy setting whose two values differ: what a ref declares, or a run recorded, and what the database had. */
const POLICY_SETTINGS =
  everyValueOf<KnownCases<DatabasePolicyDifference['setting']>>()(POLICY_SETTING_KEYS);

export const policyDifferenceOutput = type({
  setting: openSet(POLICY_SETTINGS),
  declared: policyValueOutput,
  inForce: policyValueOutput,
});
export type PolicyDifferenceOutput = typeof policyDifferenceOutput.infer;

export function policyDifferenceOf(difference: {
  readonly setting: string;
  readonly declared: string | readonly string[];
  readonly inForce: string | readonly string[];
}): PolicyDifferenceOutput {
  const value = (v: string | readonly string[]) => (typeof v === 'string' ? v : [...v]);
  return {
    setting: difference.setting,
    declared: value(difference.declared),
    inForce: value(difference.inForce),
  };
}

/** A signature of a space the project no longer has, with the storage hash it held. */
export const leftoverSignatureOutput = type({ spaceId: 'string', storageHash: 'string' });

export function leftoverSignaturesOf(
  signatures: readonly { readonly space: string; readonly storageHash: string }[] | undefined,
): (typeof leftoverSignatureOutput.infer)[] | undefined {
  return signatures === undefined || signatures.length === 0
    ? undefined
    : signatures.map(({ space, storageHash }) => ({ spaceId: space, storageHash }));
}

/** A signature of a space the project no longer has that a write was to remove and did not, and why. */
export const signatureNotRemovedOutput = type({
  spaceId: 'string',
  storageHash: 'string',
  reason: type('string').describe('Why it was not removed, in words for people'),
});

export function signaturesNotRemovedOf(
  signatures:
    | readonly { readonly space: string; readonly storageHash: string; readonly reason: string }[]
    | undefined,
): (typeof signatureNotRemovedOutput.infer)[] | undefined {
  return signatures === undefined || signatures.length === 0
    ? undefined
    : signatures.map(({ space, storageHash, reason }) => ({ spaceId: space, storageHash, reason }));
}
