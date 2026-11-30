/**
 * The database's policies: its change policy and its data protection policy. A ref declares them;
 * the application space's marker records them in `meta.policies`. See ADR 320.
 */

import type { ContractMarkerRecord } from '@internal/contract/types';
import { notOk, ok, type Result } from '@internal/utils/result';
import { type ArkError, type } from 'arktype';
import { type MigrationRunnerFailure, migrationRunnerFailure } from './control-migration-types';
import { APP_SPACE_ID } from './control-spaces';

export const CHANGE_STRATEGIES = ['migrate', 'reconcile'] as const;
export const DATA_LOSS_LEVELS = [
  'data-loss-forbidden',
  'data-loss-with-consent',
  'data-loss-permitted',
] as const;
export const ACCESS_WIDENING_LEVELS = [
  'access-widening-forbidden',
  'access-widening-with-consent',
  'access-widening-permitted',
] as const;

/** How a database may change: through migrations (`migrate`), through `db update` (`reconcile`), or both. */
export type ChangeStrategy = (typeof CHANGE_STRATEGIES)[number] | (string & {});
export type DataLossLevel = (typeof DATA_LOSS_LEVELS)[number] | (string & {});
export type AccessWideningLevel = (typeof ACCESS_WIDENING_LEVELS)[number] | (string & {});

/** The policies in force on a database, every setting filled. */
export interface DatabasePolicies {
  readonly change: readonly ChangeStrategy[];
  readonly dataProtection: {
    readonly dataLoss: DataLossLevel;
    readonly accessWidening: AccessWideningLevel;
  };
}

/** What a ref declares: every key optional; an absent key declares nothing. */
export interface DeclaredDatabasePolicies {
  readonly change?: readonly ChangeStrategy[];
  readonly dataProtection?: {
    readonly dataLoss?: DataLossLevel;
    readonly accessWidening?: AccessWideningLevel;
  };
}

/** The keys a policy declaration may carry; any other key makes it invalid. */
export const DATABASE_POLICIES_KEYS = [
  'change',
  'dataProtection',
] as const satisfies readonly (keyof DatabasePolicies)[];

/** The keys a policy declaration's `dataProtection` may carry; any other key makes it invalid. */
export const DATA_PROTECTION_KEYS = [
  'dataLoss',
  'accessWidening',
] as const satisfies readonly (keyof DatabasePolicies['dataProtection'])[];

/** The key of the marker's `meta` that holds the database's policies. */
export const DATABASE_POLICIES_META_KEY = 'policies';

export const DEFAULT_DATABASE_POLICIES: DatabasePolicies = {
  change: ['migrate', 'reconcile'],
  dataProtection: {
    dataLoss: 'data-loss-with-consent',
    accessWidening: 'access-widening-with-consent',
  },
};

const changeSchema = type
  .enumerated(...CHANGE_STRATEGIES)
  .array()
  .atLeastLength(1);
const dataLossSchema = type.enumerated(...DATA_LOSS_LEVELS);
const accessWideningSchema = type.enumerated(...ACCESS_WIDENING_LEVELS);

function notAList<T>(data: T, ctx: { mustBe(expected: string): false }): boolean {
  return !Array.isArray(data) || ctx.mustBe('an object, not a list');
}

const partialDataProtectionSchema = type({
  '+': 'reject',
  'dataLoss?': dataLossSchema,
  'accessWidening?': accessWideningSchema,
}).narrow(notAList);

/** Policies with any setting left out: what a ref declares, and what a marker may record. */
export const PartialDatabasePoliciesSchema = type({
  '+': 'reject',
  'change?': changeSchema,
  'dataProtection?': partialDataProtectionSchema,
}).narrow(notAList);

const dataProtectionSchema = type({
  '+': 'reject',
  dataLoss: dataLossSchema,
  accessWidening: accessWideningSchema,
}).narrow(notAList);

export const DatabasePoliciesSchema = type({
  '+': 'reject',
  change: changeSchema,
  dataProtection: dataProtectionSchema,
}).narrow(notAList);

function sortedStrategies(change: readonly ChangeStrategy[]): readonly ChangeStrategy[] {
  return [...new Set(change)].sort();
}

/** `inForce` with every setting `declared` carries laid over it. */
export function withDeclaredDatabasePolicies(
  inForce: DatabasePolicies,
  declared: DeclaredDatabasePolicies,
): DatabasePolicies {
  return {
    change: sortedStrategies(declared.change ?? inForce.change),
    dataProtection: {
      dataLoss: declared.dataProtection?.dataLoss ?? inForce.dataProtection.dataLoss,
      accessWidening:
        declared.dataProtection?.accessWidening ?? inForce.dataProtection.accessWidening,
    },
  };
}

/** One way a policy declaration is invalid: the key path of the field, empty for the whole declaration, and what is wrong with it. */
export interface DeclaredDatabasePoliciesIssue {
  readonly path: string;
  readonly problem: string;
}

/** What is wrong with a value, without its path, which arktype puts at the start of a union's problem. */
function problemOf(error: ArkError): string {
  const pathPrefix = `${error.propString} `;
  return error.propString !== '' && error.problem.startsWith(pathPrefix)
    ? error.problem.slice(pathPrefix.length)
    : error.problem;
}

/** Reads a policy declaration, as a ref declares it and a marker records it, rejecting any value the declaration may not hold. */
export function parseDeclaredDatabasePolicies(
  value: unknown,
): Result<DeclaredDatabasePolicies, readonly DeclaredDatabasePoliciesIssue[]> {
  const declared = PartialDatabasePoliciesSchema(value);
  if (declared instanceof type.errors) {
    return notOk(declared.map((error) => ({ path: error.propString, problem: problemOf(error) })));
  }
  return ok(declared);
}

/** Why a marker's recorded policies cannot be read. */
export interface DatabasePoliciesUnreadable {
  readonly why: string;
}

/**
 * The policies in force on a database whose application space's marker is `marker`: what it
 * records, with every absent setting taken from {@link DEFAULT_DATABASE_POLICIES}.
 */
export function databasePoliciesOf(
  marker: ContractMarkerRecord | null | undefined,
): Result<DatabasePolicies, DatabasePoliciesUnreadable> {
  const recorded = marker?.meta[DATABASE_POLICIES_META_KEY];
  if (recorded === undefined) return ok(DEFAULT_DATABASE_POLICIES);
  const declared = parseDeclaredDatabasePolicies(recorded);
  if (!declared.ok) {
    const issues = declared.failure
      .map(({ path, problem }) => (path === '' ? problem : `${path} ${problem}`))
      .join('\n');
    return notOk({
      why: `The marker's meta.${DATABASE_POLICIES_META_KEY} is not a valid policy declaration: ${issues}`,
    });
  }
  return ok(withDeclaredDatabasePolicies(DEFAULT_DATABASE_POLICIES, declared.value));
}

/** A setting whose value differs between two sets of policies, named by its key path in a ref's `policies`. */
export type DatabasePolicyDifference =
  | {
      readonly setting: 'change';
      readonly declared: readonly ChangeStrategy[];
      readonly inForce: readonly ChangeStrategy[];
    }
  | {
      readonly setting: 'dataProtection.dataLoss';
      readonly declared: DataLossLevel;
      readonly inForce: DataLossLevel;
    }
  | {
      readonly setting: 'dataProtection.accessWidening';
      readonly declared: AccessWideningLevel;
      readonly inForce: AccessWideningLevel;
    };

/** The settings `declared` carries whose value differs from the one in force, in a fixed order. */
export function databasePolicyDifferences(
  declared: DeclaredDatabasePolicies,
  inForce: DatabasePolicies,
): readonly DatabasePolicyDifference[] {
  const differences: DatabasePolicyDifference[] = [];
  if (declared.change !== undefined) {
    const declaredChange = sortedStrategies(declared.change);
    const inForceChange = sortedStrategies(inForce.change);
    if (declaredChange.join(',') !== inForceChange.join(',')) {
      differences.push({ setting: 'change', declared: declaredChange, inForce: inForceChange });
    }
  }
  const { dataLoss, accessWidening } = declared.dataProtection ?? {};
  if (dataLoss !== undefined && dataLoss !== inForce.dataProtection.dataLoss) {
    differences.push({
      setting: 'dataProtection.dataLoss',
      declared: dataLoss,
      inForce: inForce.dataProtection.dataLoss,
    });
  }
  if (accessWidening !== undefined && accessWidening !== inForce.dataProtection.accessWidening) {
    differences.push({
      setting: 'dataProtection.accessWidening',
      declared: accessWidening,
      inForce: inForce.dataProtection.accessWidening,
    });
  }
  return differences;
}

/** How the policies a marker records compare with those a caller checked. */
export type MarkerDatabasePoliciesComparison =
  | { readonly kind: 'held' }
  | { readonly kind: 'moved'; readonly found: DatabasePolicies }
  | { readonly kind: 'unreadable'; readonly why: string };

/**
 * Compares the policies `marker` records with `checked`, as a runner checks under its lock that the
 * policies a caller checked are still those in force.
 */
export function compareMarkerDatabasePolicies(
  marker: ContractMarkerRecord | null | undefined,
  checked: DatabasePolicies,
): MarkerDatabasePoliciesComparison {
  const inForce = databasePoliciesOf(marker);
  if (!inForce.ok) return { kind: 'unreadable', why: inForce.failure.why };
  return databasePolicyDifferences(checked, inForce.value).length === 0
    ? { kind: 'held' }
    : { kind: 'moved', found: inForce.value };
}

/** A policy setting's value as messages print it: change strategies comma-separated. */
export function databasePolicyValueText(value: DatabasePolicyDifference['declared']): string {
  return typeof value === 'string' ? value : value.join(', ');
}

/** Why the policies `actor` checked no longer hold: each setting that moved, from the value checked to the value found. */
export function movedDatabasePoliciesWhy(
  actor: string,
  checked: DatabasePolicies,
  found: DatabasePolicies,
): string {
  const moved = databasePolicyDifferences(checked, found)
    .map(
      ({ setting, declared: checkedValue, inForce: foundValue }) =>
        `${setting} moved from ${databasePolicyValueText(checkedValue)} to ${databasePolicyValueText(foundValue)}`,
    )
    .join('; ');
  return `The database's policies changed after ${actor} checked them: ${moved}.`;
}

/**
 * `MIGRATION.MARKER_CAS_FAILURE` for a run whose checked policies moved before it changed anything:
 * the meta carries the policies checked and found, not the marker's hashes.
 */
export function databasePoliciesMovedFailure(
  checked: DatabasePolicies,
  found: DatabasePolicies,
): MigrationRunnerFailure & { readonly code: 'MIGRATION.MARKER_CAS_FAILURE' } {
  return migrationRunnerFailure(
    'MIGRATION.MARKER_CAS_FAILURE',
    "The database's policies changed during the run",
    {
      why: `${movedDatabasePoliciesWhy('this run', checked, found)} Run the command again to check them anew.`,
      meta: {
        reason: 'databasePolicies',
        space: APP_SPACE_ID,
        checkedDatabasePolicies: checked,
        foundDatabasePolicies: found,
      },
    },
  );
}

/** The policies as a marker stores them under {@link DATABASE_POLICIES_META_KEY}: plain JSON. */
export interface StoredDatabasePolicies {
  readonly change: ChangeStrategy[];
  readonly dataProtection: {
    readonly dataLoss: DataLossLevel;
    readonly accessWidening: AccessWideningLevel;
  };
}

export function storedDatabasePolicies(policies: DatabasePolicies): StoredDatabasePolicies {
  return {
    change: [...sortedStrategies(policies.change)],
    dataProtection: {
      dataLoss: policies.dataProtection.dataLoss,
      accessWidening: policies.dataProtection.accessWidening,
    },
  };
}
