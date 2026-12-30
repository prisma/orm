import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ContractSpace,
  ControlDriverInstance,
  ControlFamilyInstance,
  MigrationOperationPolicy,
  MigrationRunnerFailure,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Result } from '@internal/utils/result';
import { notOk, ok } from '@internal/utils/result';
import type { FutureCase } from '@internal/utils/types';
import { resolveRecordedPath } from './aggregate/strategies/resolve-recorded-path';
import {
  classificationNeedsLedger,
  classifyInstalledSpaceRow,
} from './classify-installed-space-row';
import { errorInstalledSpaceUnreachable } from './errors';
import { verifyMigrationHash } from './hash';
import { reconstructGraph } from './migration-graph';

/**
 * A space's own migrations decide what they may change; the user's policies do not govern them.
 */
const EVERY_OPERATION_CLASS: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

export interface ApplyInstalledContractSpaceInputs<
  TFamilyId extends string,
  TTargetId extends string,
> {
  readonly spaceId: string;
  /** The space as an installed package carries it, such as a target descriptor's `contractSpace`. */
  readonly contractSpace: ContractSpace;
  readonly driver: ControlDriverInstance<TFamilyId, TTargetId>;
  readonly familyInstance: ControlFamilyInstance<TFamilyId, unknown>;
  readonly migrations: TargetMigrationsCapability<
    TFamilyId,
    TTargetId,
    ControlFamilyInstance<TFamilyId, unknown>
  >;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, TTargetId>>;
}

export interface InstalledContractSpaceApplied {
  /**
   * `applied`: the runner ran the path to the head. `atHead`: the space's row already recorded the head. `ahead`: a later release of the same major version brought the database further; as `classifyInstalledSpaceRow` describes.
   */
  readonly outcome: 'applied' | 'atHead' | 'ahead';
  readonly operationsExecuted: number;
}

/**
 * Brings the Prisma contract space, the `_prisma` space a target carries, up to date; its errors, such as `MIGRATION.INSTALLED_SPACE_UNREACHABLE`, describe that space to the user as the records Prisma keeps for itself in the database. It reads the space's own signature row, classifies it with {@link classifyInstalledSpaceRow}, and when it is behind, applies the path from it to the head with the target's runner, in one call for this space alone. Reads nothing from the user's repository. A database without the signature table reads as having no row, so the path then starts from the empty contract.
 *
 * When the runner fails because another command moved the row after it was read (`MIGRATION.SIGNATURE_ORIGIN_MISMATCH`), it reads the row again and classifies it again, once: at or ahead of the head it returns that, still behind it plans and runs again, and a second such failure is returned.
 *
 * Throws when a migration in the space does not match its hash or no path covers the head's invariants, which are faults of the package, and `MIGRATION.INSTALLED_SPACE_UNREACHABLE` when the row is one this release cannot use. Returns the runner's other failures unchanged.
 */
export async function applyInstalledContractSpace<
  TFamilyId extends string,
  TTargetId extends string,
>(
  inputs: ApplyInstalledContractSpaceInputs<TFamilyId, TTargetId>,
): Promise<Result<InstalledContractSpaceApplied, MigrationRunnerFailure>> {
  const { spaceId, contractSpace } = inputs;
  for (const pkg of contractSpace.migrations) {
    if (!verifyMigrationHash(pkg).ok) {
      throw new InvariantError(
        `Migration "${pkg.dirName}" of the installed contract space "${spaceId}" does not match its migrationHash.`,
      );
    }
  }

  const first = await applyFromCurrentRow(inputs);
  if (first.ok || first.failure.code !== 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH') return first;
  return applyFromCurrentRow(inputs);
}

async function applyFromCurrentRow<TFamilyId extends string, TTargetId extends string>(
  inputs: ApplyInstalledContractSpaceInputs<TFamilyId, TTargetId>,
): Promise<Result<InstalledContractSpaceApplied, MigrationRunnerFailure>> {
  const { spaceId, contractSpace, driver, familyInstance } = inputs;
  const { headRef, migrations: packages } = contractSpace;

  const signature = await familyInstance.readSignature({ driver, space: spaceId });
  const ledger = classificationNeedsLedger(contractSpace, signature)
    ? await familyInstance.readLedger({ driver, space: spaceId })
    : [];
  const position = classifyInstalledSpaceRow({ contractSpace, row: signature, ledger });
  if (position.kind === 'atHead' || position.kind === 'ahead') {
    return ok({ outcome: position.kind, operationsExecuted: 0 });
  }
  if (position.kind === 'unreachable') {
    throw errorInstalledSpaceUnreachable({
      spaceId,
      signatureHash: position.signatureHash,
      headRefHash: headRef.hash,
      reason: position.reason,
    });
  }

  const graph = reconstructGraph(packages);
  const outcome = resolveRecordedPath({
    aggregateTargetId: driver.targetId,
    space: {
      spaceId,
      packages,
      headRef,
      graph: () => graph,
      contract: () => familyInstance.deserializeContract(contractSpace.contractJson),
    },
    currentSignature: signature,
    storageNameOf: (operation) => familyInstance.storageNameOf(operation),
    accessChangesOf: (operations) => familyInstance.accessChangesOf(operations),
  });
  if (outcome.kind === 'unreachable') {
    throw new InvariantError(
      `The installed contract space "${spaceId}" does not lead from ${signature?.storageHash ?? 'the empty contract'} to its head ${headRef.hash}.`,
    );
  }
  if (outcome.kind === 'unsatisfiable') {
    throw new InvariantError(
      `No path through the installed contract space "${spaceId}" provides every invariant its head requires; the path it would take lacks ${outcome.providedBy.map(({ invariantId }) => invariantId).join(', ')}.`,
    );
  }
  if (outcome.kind !== 'ok') {
    const later: FutureCase = outcome.kind;
    throw new InvariantError(
      `Resolving the installed contract space "${spaceId}" gave the outcome "${later}".`,
    );
  }

  const { plan, destinationContract, migrationEdges } = outcome.result;
  const runner = inputs.migrations.createRunner(familyInstance);
  const result = await runner.execute({
    driver,
    perSpaceOptions: [
      {
        space: spaceId,
        plan,
        driver,
        destinationContract,
        policy: EVERY_OPERATION_CLASS,
        frameworkComponents: inputs.frameworkComponents,
        migrationEdges: migrationEdges.map(
          ({ destinationContractJson: _releaseContract, ...edge }) => edge,
        ),
        strictVerification: false,
      },
    ],
  });
  if (!result.ok) return notOk(result.failure);
  const operationsExecuted = result.value.perSpaceResults.reduce(
    (sum, spaceResult) => sum + spaceResult.value.operationsExecuted,
    0,
  );
  return ok({ outcome: 'applied', operationsExecuted });
}
