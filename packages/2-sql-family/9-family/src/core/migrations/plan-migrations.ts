import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { deriveProvidedInvariants } from '@internal/migration-tools/invariants';
import type { SqlStorage } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Result } from '@internal/utils/result';
import { ok } from '@internal/utils/result';
import type { SqlControlFamilyInstance } from '../control-instance';
import { runnerFailure } from './plan-helpers';
import type {
  SqlMigrationPlanOperation,
  SqlMigrationRunnerExecuteOptions,
  SqlMigrationRunnerFailure,
} from './types';

/** One migration of a plan, and which of the plan's operations are its own: those from `start` to before `end`. */
export interface PlanMigration {
  /** `undefined` for a plan without migrations: recording it writes no ledger entry and only moves the signature. */
  readonly edge: AggregateMigrationEdgeRef | undefined;
  readonly start: number;
  readonly end: number;
}

/** The migrations of a plan in the order they are applied. A plan whose edges do not cover its operations is one entry with all of them: {@link recordMigration} refuses it. */
export function planMigrationsOf(
  operationCount: number,
  edges: readonly AggregateMigrationEdgeRef[],
): readonly PlanMigration[] {
  let end = 0;
  const migrations = edges.map((edge) => {
    const start = end;
    end += edge.operationCount;
    return { edge, start, end };
  });
  return migrations.length === 0 || end !== operationCount
    ? [{ edge: undefined, start: 0, end: operationCount }]
    : migrations;
}

/** A migration whose operations have run, and those operations as they ran. */
export interface AppliedMigration<TTargetDetails> {
  readonly migration: PlanMigration;
  readonly executedOperations: readonly SqlMigrationPlanOperation<TTargetDetails>[];
}

type StoredSignature = Pick<ContractSignatureRecord, 'storageHash'>;

/**
 * Records a migration whose operations have run: writes its ledger entry, then moves the signature of the space from `signature` to the contract the migration ends at, and returns the signature written. This is the one place at which a migration of a run is finished. The run's transaction stays open.
 *
 * The last migration ends at the contract of the plan, and the database's policies are written with it. The signature of one before it carries the profile hash of the plan's contract too, since the runner is given no other.
 */
export async function recordMigration<TTargetDetails>(
  family: SqlControlFamilyInstance,
  options: Pick<
    SqlMigrationRunnerExecuteOptions<TTargetDetails>,
    'plan' | 'driver' | 'migrationEdges' | 'databasePolicies'
  > & { readonly destinationContract: Pick<Contract<SqlStorage>, 'profileHash'> },
  operations: readonly SqlMigrationPlanOperation<TTargetDetails>[],
  { migration, executedOperations }: AppliedMigration<TTargetDetails>,
  signature: StoredSignature | null,
): Promise<Result<StoredSignature, SqlMigrationRunnerFailure>> {
  const { driver, plan, migrationEdges } = options;
  const space = plan.spaceId;
  const edgeOperations = migrationEdges.reduce((sum, edge) => sum + edge.operationCount, 0);
  if (edgeOperations !== operations.length) {
    throw new InvariantError(
      `Ledger write: plan.operations length (${operations.length}) does not match sum of migrationEdges operationCount (${edgeOperations})`,
    );
  }
  const { edge, start, end } = migration;
  if (edge !== undefined) {
    await family.writeLedgerEntry({
      driver,
      space,
      entry: {
        edgeId: `${edge.from}->${edge.to}`,
        from: edge.from,
        to: edge.to,
        migrationName: edge.dirName,
        migrationHash: edge.migrationHash,
        operations: executedOperations,
        destinationContractJson: edge.destinationContractJson,
      },
    });
  }
  const last = edge === undefined || edge === migrationEdges.at(-1);
  return moveSignature(family, options, signature, {
    storageHash: last ? plan.destination.storageHash : edge.to,
    invariants: last
      ? (plan.providedInvariants ?? [])
      : deriveProvidedInvariants(operations.slice(start, end)),
    ...ifDefined('databasePolicies', last ? options.databasePolicies : undefined),
  });
}

/** Writes the signature of the plan's space, unless another process has moved it from `signature`. */
async function moveSignature<TTargetDetails>(
  family: SqlControlFamilyInstance,
  {
    driver,
    plan,
    destinationContract,
  }: Pick<SqlMigrationRunnerExecuteOptions<TTargetDetails>, 'plan' | 'driver'> & {
    readonly destinationContract: Pick<Contract<SqlStorage>, 'profileHash'>;
  },
  signature: StoredSignature | null,
  to: Pick<
    Parameters<SqlControlFamilyInstance['initSignature']>[0]['destination'],
    'storageHash' | 'invariants' | 'databasePolicies'
  >,
): Promise<Result<StoredSignature, SqlMigrationRunnerFailure>> {
  const space = plan.spaceId;
  const destination = {
    ...to,
    profileHash:
      plan.destination.profileHash ??
      destinationContract.profileHash ??
      plan.destination.storageHash,
  };
  if (signature === null) {
    await family.initSignature({ driver, space, destination });
    return ok({ storageHash: to.storageHash });
  }
  const updated = await family.updateSignature({
    driver,
    space,
    expectedFrom: signature.storageHash,
    destination,
  });
  if (updated) return ok({ storageHash: to.storageHash });
  const found = await family.readSignature({ driver, space });
  return runnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    'The contract signature was modified by another process during migration execution.',
    {
      meta: {
        reason: 'storageHash',
        spaceId: space,
        expectedStorageHash: signature.storageHash,
        foundStorageHash: found?.storageHash ?? null,
        destinationStorageHash: plan.destination.storageHash,
      },
    },
  );
}
