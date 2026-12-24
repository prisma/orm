import type { ContractSignatureRecord } from '@internal/contract/types';
import { errorDatabasePoliciesCorrupt } from '@internal/errors/execution';
import { signatureSwapFailure } from '@internal/family-mongo/control';
import type { PrismaCollectionOperations } from '@internal/family-mongo/control-adapter';
import {
  type ContractSignatureInsert,
  compareDatabasePolicies,
  type DatabasePolicies,
  databasePoliciesMovedFailure,
  isPrismaContractSpace,
  type MigrationPlan,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import { deriveProvidedInvariants } from '@internal/migration-tools/invariants';
import type { MongoContract } from '@internal/mongo-contract';
import type { MongoMigrationRunnerErrorCode } from '../mongo-target-errors';
import type { ApplyProgress } from './mongo-apply-progress';
import type { MigrationStep } from './mongo-migration-steps';

/** A failure of the Mongo runner: one of the codes it returns. */
export interface MongoMigrationRunnerFailure extends MigrationRunnerFailure {
  readonly code: MongoMigrationRunnerErrorCode;
}

/** A space's apply while it runs. */
export interface SpaceApply {
  readonly options: {
    readonly plan: MigrationPlan;
    readonly destinationContract: Pick<MongoContract, 'profileHash'>;
  };
  readonly space: string;
  readonly progress: ApplyProgress;
  /** The space's signature as this run last read or wrote it. */
  signature: Pick<ContractSignatureRecord, 'storageHash' | 'profileHash' | 'invariants'> | null;
  /** Migrations of a database without a signature whose every operation was found done, to be recorded with the first one that runs an operation. Until then the database may be one whose schema is already ahead, which `db sign` adopts. */
  foundDone: readonly MigrationStep[];
}

/** What the run that finds its signature moved tells the user, by whether its own operations changed the database. */
function signatureMovedWhy(
  space: string,
  expectedFrom: string | null,
  found: string | null,
  operationsChangedDatabase: boolean,
): string {
  if (isPrismaContractSpace(space)) {
    return 'Another command was bringing the records Prisma keeps for itself in this database up to date at the same time. Run the command again: it finishes what is left, and copies nothing twice.';
  }
  const moved = `Another command moved the contract signature of space "${space}" from ${expectedFrom ?? 'nothing'} to ${found ?? 'nothing'} while this run was applying migrations, so this run stopped.`;
  return operationsChangedDatabase
    ? `${moved} Both ran operations at the same time, so this run may have undone part of the other's work. When the other command has ended, check the database with db verify and migration status before you run anything else.`
    : `${moved} None of this run's operations had changed anything. When the other command has ended, run this one again.`;
}

function storageHashMovedFailure(
  space: string,
  expectedFrom: string | null,
  found: ContractSignatureRecord | null,
  destinationStorageHash: string,
  operationsChangedDatabase: boolean,
): MongoMigrationRunnerFailure & { readonly code: 'MIGRATION.CONCURRENT_CHANGE' } {
  const foundStorageHash = found?.storageHash ?? null;
  return migrationRunnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    'The contract signature was modified by another process during migration execution.',
    {
      why: signatureMovedWhy(space, expectedFrom, foundStorageHash, operationsChangedDatabase),
      meta: {
        reason: 'storageHash',
        spaceId: space,
        expectedStorageHash: expectedFrom,
        foundStorageHash,
        destinationStorageHash,
      },
    },
  );
}

function signatureChangedFailure(
  space: string,
  expectedFrom: string,
  destination: ContractSignatureInsert,
): MongoMigrationRunnerFailure & { readonly code: 'MIGRATION.CONCURRENT_CHANGE' } {
  return migrationRunnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    'The contract signature was modified by another process during migration execution.',
    {
      why: 'Another process changed the contract signature and changed it back while this run was writing it. Run the command again.',
      meta: {
        reason: 'signatureChanged',
        spaceId: space,
        expectedStorageHash: expectedFrom,
        destinationStorageHash: destination.storageHash,
      },
    },
  );
}

/** What another command changed, when that is why the run stopped. */
export function concurrentChangeOf(
  failure: MongoMigrationRunnerFailure,
): 'signature' | 'policies' | undefined {
  if (failure.code !== 'MIGRATION.CONCURRENT_CHANGE') return undefined;
  return failure.meta['reason'] === 'databasePolicies' ? 'policies' : 'signature';
}

export function policiesCorrupt(prismaCollectionOps: PrismaCollectionOperations, why: string) {
  return errorDatabasePoliciesCorrupt({
    why,
    databaseConfigLocation: prismaCollectionOps.databaseConfigLocation,
  });
}

/** Whether `signature` already records everything a write of `destination` would. */
export function signatureHolds(
  signature: SpaceApply['signature'],
  destination: ContractSignatureInsert & { readonly invariants: readonly string[] },
): boolean {
  return (
    signature !== null &&
    signature.storageHash === destination.storageHash &&
    signature.profileHash === destination.profileHash &&
    destination.invariants.every((id) => signature.invariants.includes(id))
  );
}

/**
 * Whether another run moved the signature since this one last read or wrote it. MongoDB has no lock to hold, so two runs can work at once; reading the signature before each operation stops the one that is behind early, before it undoes more of what the other did.
 */
export async function signatureMovedByAnotherRun(
  prismaCollectionOps: PrismaCollectionOperations,
  run: SpaceApply,
  migration: MigrationStep,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { space, options, progress } = run;
  const expected = run.signature?.storageHash ?? null;
  const found = await prismaCollectionOps.readSignature(space);
  if ((found?.storageHash ?? null) === expected) return undefined;
  return storageHashMovedFailure(
    space,
    expected,
    found,
    migration.edge?.to ?? options.plan.destination.storageHash,
    progress.changedDatabase,
  );
}

/** Writes the signature of a space that has none, unless another process wrote it first. */
async function initSignature(
  prismaCollectionOps: PrismaCollectionOperations,
  space: string,
  destination: ContractSignatureInsert,
  operationsChangedDatabase: boolean,
): Promise<MongoMigrationRunnerFailure | undefined> {
  if (await prismaCollectionOps.initSignature(space, destination)) return undefined;
  const found = await prismaCollectionOps.readSignature(space);
  return storageHashMovedFailure(
    space,
    null,
    found,
    destination.storageHash,
    operationsChangedDatabase,
  );
}

/** Writes the signature while it still holds `expectedFrom`. */
async function updateSignature(
  prismaCollectionOps: PrismaCollectionOperations,
  space: string,
  expectedFrom: string,
  destination: ContractSignatureInsert,
  operationsChangedDatabase: boolean,
): Promise<MongoMigrationRunnerFailure | undefined> {
  if (
    await prismaCollectionOps.updateSignature(space, { storageHash: expectedFrom }, destination)
  ) {
    return undefined;
  }
  const found = await prismaCollectionOps.readSignature(space);
  const failure = signatureSwapFailure(found, expectedFrom);
  if (failure.kind === 'signatureChanged') {
    return signatureChangedFailure(space, expectedFrom, destination);
  }
  return storageHashMovedFailure(
    space,
    expectedFrom,
    found,
    destination.storageHash,
    operationsChangedDatabase,
  );
}

/**
 * After a run writes the database's policies: whether the space's signature still records the contract the run left it at. Another command that moved it between this run's check and its write of the policies could not see them, and would have been refused under them, so the run reports a concurrent change; the records written stand.
 */
export async function signatureMovedAfterPolicies(
  prismaCollectionOps: PrismaCollectionOperations,
  space: string,
  expected: string,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const found = await prismaCollectionOps.readSignature(space);
  if (found?.storageHash === expected) return undefined;
  return migrationRunnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    "The contract signature was changed by another process while this run recorded the database's policies.",
    {
      why: `This run recorded the database's policies with the signature of space "${space}" at ${expected}, and another process has since moved it to ${found?.storageHash ?? 'nothing'}, under the policies it read before this run changed them. The policies and the signature stand as written. Check the database's state with db verify and migration status before you run anything else.`,
      meta: {
        reason: 'storageHash',
        spaceId: space,
        expectedStorageHash: expected,
        foundStorageHash: found?.storageHash ?? null,
      },
    },
  );
}

/**
 * After a run writes a signature under the policies it checked and writes no policies itself: whether the database still records those policies. Another command that changed them between this run's check and its write would have refused this run under them, so the run reports a concurrent change; the signature written stands, since the run's operations have already run.
 */
export async function policiesMovedAfterSignature(
  prismaCollectionOps: PrismaCollectionOperations,
  checkedPolicies: DatabasePolicies,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const comparison = compareDatabasePolicies(
    await prismaCollectionOps.readDatabaseConfig(),
    checkedPolicies,
  );
  switch (comparison.kind) {
    case 'held':
      return undefined;
    case 'unreadable':
      throw policiesCorrupt(prismaCollectionOps, comparison.why);
    case 'moved':
      return databasePoliciesMovedFailure(checkedPolicies, comparison.found);
  }
}

/**
 * Records the database's policies after the space's signature, and only while they still read as those the run checked, so a change another process made during the run is never overridden. The signature written before stays: the run's operations have already run.
 */
export async function recordDatabasePolicies(
  prismaCollectionOps: PrismaCollectionOperations,
  policies: DatabasePolicies,
  checkedPolicies: DatabasePolicies | undefined,
): Promise<MongoMigrationRunnerFailure | undefined> {
  if (await prismaCollectionOps.recordDatabasePolicies(policies, checkedPolicies)) return undefined;
  if (checkedPolicies === undefined) return undefined;
  const comparison = compareDatabasePolicies(
    await prismaCollectionOps.readDatabaseConfig(),
    checkedPolicies,
  );
  if (comparison.kind === 'unreadable') throw policiesCorrupt(prismaCollectionOps, comparison.why);
  return databasePoliciesMovedFailure(
    checkedPolicies,
    comparison.kind === 'moved' ? comparison.found : checkedPolicies,
  );
}

/**
 * The signature once `migration` is recorded. The runner knows the profile hash of the contract the run ends at only, so that is the one a signature in between carries too; `db sign` corrects it.
 */
export function signatureAfter(
  run: SpaceApply,
  migration: MigrationStep,
  last: boolean,
): ContractSignatureInsert & { readonly invariants: readonly string[] } {
  const { plan, destinationContract } = run.options;
  const end = plan.destination.storageHash;
  return {
    storageHash: last ? end : (migration.edge?.to ?? end),
    profileHash: destinationContract.profileHash ?? end,
    invariants: last
      ? (plan.providedInvariants ?? [])
      : [
          ...new Set(
            [...run.foundDone, migration].flatMap((step) =>
              deriveProvidedInvariants(run.progress.operations.slice(step.start, step.end)),
            ),
          ),
        ].sort(),
  };
}

/**
 * Writes a ledger entry for each of `migrations`, then moves the signature to `destination`, so a signature never records a migration whose entry is missing: the Prisma contract space's commands skip the runner once its signature is at the head. The entries go with the storage hash the signature holds until then, which the adapter uses to write each migration once per starting point; see `MongoControlAdapter.writeLedgerEntries`.
 */
export async function recordMigrations(
  prismaCollectionOps: PrismaCollectionOperations,
  run: SpaceApply,
  migrations: readonly MigrationStep[],
  destination: ContractSignatureInsert & { readonly invariants: readonly string[] },
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { options, space, progress, signature } = run;
  const operationsChangedDatabase = progress.changedDatabase;
  const entries = migrations.flatMap(({ edge, start, end }) =>
    edge === undefined
      ? []
      : [
          {
            from: edge.from,
            to: edge.to,
            migrationName: edge.dirName,
            migrationHash: edge.migrationHash,
            operations: options.plan.operations.slice(start, end),
          },
        ],
  );
  progress.recordWriteUnresolved = true;
  if (entries.length > 0) {
    await prismaCollectionOps.writeLedgerEntries(space, signature?.storageHash ?? null, entries);
    progress.changedDatabase = true;
  }
  const failure =
    signature === null
      ? await initSignature(prismaCollectionOps, space, destination, operationsChangedDatabase)
      : await updateSignature(
          prismaCollectionOps,
          space,
          signature.storageHash,
          destination,
          operationsChangedDatabase,
        );
  progress.recordWriteUnresolved = false;
  if (failure !== undefined) return failure;
  progress.changedDatabase = true;
  progress.recorded = [...progress.recorded, ...migrations];
  run.signature = {
    ...destination,
    invariants: [...new Set([...(signature?.invariants ?? []), ...destination.invariants])],
  };
  run.foundDone = [];
  return undefined;
}
