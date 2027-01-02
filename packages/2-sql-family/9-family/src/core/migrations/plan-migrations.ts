import type { ContractSignatureRecord } from '@internal/contract/types';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { deriveProvidedInvariants } from '@internal/migration-tools/invariants';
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
  /** Whether the plan ends with it. */
  readonly last: boolean;
}

/** The migrations of a plan in the order they are applied. A plan with none is one entry without operations. Throws when the migrations do not cover the plan's operations. */
export function planMigrationsOf(
  operationCount: number,
  edges: readonly AggregateMigrationEdgeRef[],
): readonly PlanMigration[] {
  let end = 0;
  const migrations = edges.map((edge, index) => {
    const start = end;
    end += edge.operationCount;
    return { edge, start, end, last: index === edges.length - 1 };
  });
  if (end !== operationCount) {
    throw new InvariantError(
      `plan.operations length (${operationCount}) does not match sum of migrationEdges operationCount (${end})`,
    );
  }
  return migrations.length === 0 ? [{ edge: undefined, start: 0, end: 0, last: true }] : migrations;
}

/** A migration whose operations have run, and what {@link recordMigration} needs to record it. */
export interface MigrationToRecord<TTargetDetails> {
  readonly family: SqlControlFamilyInstance;
  /** The options of the run. */
  readonly options: SqlMigrationRunnerExecuteOptions<TTargetDetails>;
  /** Every operation of the plan. */
  readonly operations: readonly SqlMigrationPlanOperation<TTargetDetails>[];
  readonly migration: PlanMigration;
  /** The migration's operations as they ran, which the ledger keeps. */
  readonly executedOperations: readonly SqlMigrationPlanOperation<TTargetDetails>[];
  /** The signature of the space as the run last read or wrote it, `null` for none. */
  readonly signature: Pick<ContractSignatureRecord, 'storageHash'> | null;
}

/**
 * Records a migration whose operations have run: writes its ledger entry, then moves the signature of the space to the contract the migration ends at, and returns the signature written. This is the one place at which a migration of a run is finished. The run's transaction stays open.
 *
 * The last migration ends at the contract of the plan, and the database's policies are written with it. The signature of one before it carries the profile hash of the plan's contract too, since the runner is given no other.
 */
export async function recordMigration<TTargetDetails>({
  family,
  options,
  operations,
  migration,
  executedOperations,
  signature,
}: MigrationToRecord<TTargetDetails>): Promise<
  Result<Pick<ContractSignatureRecord, 'storageHash'>, SqlMigrationRunnerFailure>
> {
  const { driver, plan, destinationContract } = options;
  const { edge, start, end, last } = migration;
  const space = plan.spaceId;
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
  const storageHash = last || edge === undefined ? plan.destination.storageHash : edge.to;
  const destination = {
    storageHash,
    profileHash:
      plan.destination.profileHash ??
      destinationContract.profileHash ??
      plan.destination.storageHash,
    invariants: last
      ? (plan.providedInvariants ?? [])
      : deriveProvidedInvariants(operations.slice(start, end)),
    ...ifDefined('databasePolicies', last ? options.databasePolicies : undefined),
  };
  if (signature === null) {
    await family.initSignature({ driver, space, destination });
    return ok({ storageHash });
  }
  const updated = await family.updateSignature({
    driver,
    space,
    expectedFrom: signature.storageHash,
    destination,
  });
  if (updated) return ok({ storageHash });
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
