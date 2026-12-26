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
  type MigrationOperationPolicy,
  type MigrationPlan,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import { deriveProvidedInvariants } from '@internal/migration-tools/invariants';
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import type { MongoContract } from '@internal/mongo-contract';
import type { MongoMigrationRunnerErrorCode } from '../mongo-target-errors';
import { type ApplyProgress, beforeChange } from './mongo-apply-progress';
import type { PlannedMigration } from './mongo-planned-migrations';

/** A failure of the Mongo runner: one of the codes it returns. */
export interface MongoMigrationRunnerFailure extends MigrationRunnerFailure {
  readonly code: MongoMigrationRunnerErrorCode;
}

/** A space's apply while it runs. */
export interface SpaceApply {
  readonly options: {
    readonly plan: MigrationPlan;
    readonly destinationContract: Pick<MongoContract, 'profileHash'>;
    readonly policy: MigrationOperationPolicy;
    readonly policiesInForce?: DatabasePolicies;
  };
  readonly space: string;
  readonly progress: ApplyProgress;
  /** The space's signature as this run last read or wrote it. */
  signature: Pick<ContractSignatureRecord, 'storageHash' | 'profileHash' | 'invariants'> | null;
  /** Migrations of a database without a signature whose every operation was found done, to be recorded once an operation of a later one changes the database. Until then the database may be one whose schema is already ahead, which `db sign` adopts. */
  foundDone: readonly PlannedMigration[];
  /** This run's hold on the record of the unfinished migration; see `mongo-unfinished-migration.ts`. */
  readonly unfinished: UnfinishedMigrationState;
}

export interface UnfinishedMigrationState {
  /** The id by which the record names this run as its owner. */
  readonly runId: string;
  /** The run that owns the record as far as this one knows, `null` when there is none. Another owner in the database means that another run has taken over. */
  owner: string | null;
  /** Whether this run has written the record of the migration it is applying. */
  written: boolean;
  /** The operations of that migration, by their position in it, that have finished in this run or an earlier one. */
  finished: Set<number>;
  /** Those of them that an earlier run finished and that do not run again, whatever their checks say. */
  skipped: ReadonlySet<number>;
  /** The copies among them that run again, whatever their checks say. */
  repeated: ReadonlySet<number>;
}

const PLANNED_ELSEWHERE_WHY =
  'This run was planned for a database in another state, so it stopped before the first operation of this contract space. Another command may have applied migrations since. Run the command again: it plans from where the database is now.';

const CHECK_AFTER_OVERLAP =
  "When the other command has ended, run db verify, and look at the data that the data transforms without a check change: both ran operations at the same time, so this run may have undone part of the other's work, and such a transform may have run twice.";

const NOTHING_CHANGED =
  "None of this run's operations had changed anything. When the other command has ended, run this one again.";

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
  if (expectedFrom === null && ledgerOriginFromStored(found) === null) {
    return `Another command started to apply migrations to space "${space}" at the same time. ${operationsChangedDatabase ? CHECK_AFTER_OVERLAP : NOTHING_CHANGED}`;
  }
  const change =
    expectedFrom === found
      ? `recorded a migration that starts and ends at contract ${found} in the contract signature of space "${space}"`
      : `moved the contract signature of space "${space}" from ${ledgerOriginFromStored(expectedFrom) ?? 'nothing'} to ${ledgerOriginFromStored(found) ?? 'nothing'}`;
  const moved = `Another command ${change} while this run was applying migrations.`;
  return `${moved} ${operationsChangedDatabase ? CHECK_AFTER_OVERLAP : NOTHING_CHANGED}`;
}

/** The failure of a run that another one took the migration over from, or was first to write the record of. */
export function takenOverFailure({
  space,
  signature,
  options,
  progress,
}: SpaceApply): MongoMigrationRunnerFailure {
  return migrationRunnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    'Another command is applying the same migration.',
    {
      why: `Another command started to apply migrations to space "${space}" while this run was applying them. ${progress.operationsChangedDatabase ? CHECK_AFTER_OVERLAP : NOTHING_CHANGED}`,
      meta: {
        reason: 'unfinishedMigration',
        spaceId: space,
        expectedStorageHash: ledgerOriginFromStored(signature?.storageHash ?? null),
        destinationStorageHash: options.plan.destination.storageHash,
      },
    },
  );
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

/**
 * Refuses, before the first operation, a run that was planned from another contract than the one the signature records: another command may have applied migrations in between, and running them again could undo what a later one did. A plan states where it starts as its origin or, when it has none, as the start of its first migration, which is the empty contract for a database without a signature. A first migration that starts and ends at one contract is planned only for an invariant the signature lacks, so a signature that has them all shows that another command has applied it.
 */
export function signatureNotAtPlanStart(
  signature: ContractSignatureRecord | null,
  plan: MigrationPlan,
  progress: Readonly<ApplyProgress>,
): MongoMigrationRunnerFailure | undefined {
  const [first] = progress.migrations;
  const edge = first?.edge;
  const origin = plan.origin?.storageHash;
  if (origin === undefined && edge === undefined) return undefined;
  const expected = origin ?? ledgerOriginFromStored(edge?.from ?? null);
  const found =
    origin === undefined
      ? ledgerOriginFromStored(signature?.storageHash ?? null)
      : (signature?.storageHash ?? null);
  const refusal = (message: string) =>
    migrationRunnerFailure('MIGRATION.SIGNATURE_ORIGIN_MISMATCH', message, {
      why: PLANNED_ELSEWHERE_WHY,
      meta: {
        ...(found === null ? {} : { signature: { storageHash: found } }),
        expectedOriginStorageHash: expected,
      },
    });
  if (found !== expected) {
    return refusal(
      found === null
        ? `Missing contract signature: expected origin storage hash ${expected}.`
        : expected === null
          ? `The database has a contract signature (${found}), but the plan starts from a database without one.`
          : `Existing contract signature (${found}) does not match plan origin (${expected}).`,
    );
  }
  if (first === undefined || edge === undefined || edge.from !== edge.to) return undefined;
  const provided = invariantsOf([first], progress);
  return provided.length > 0 && provided.every((id) => signature?.invariants.includes(id))
    ? refusal(
        `The contract signature already records what the first migration provides (${provided.join(', ')}).`,
      )
    : undefined;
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
 * Whether another run moved the signature since this one last read or wrote it, to another contract or by adding an invariant, as a migration that starts and ends at one contract does, or took over the record of the unfinished migration. MongoDB has no lock to hold, so two runs can work at once. Read before each operation, this stops the one that is behind early, before it undoes more of what the other did. Read again before a migration that starts and ends at one contract is recorded, it finds two runs inside the same transform, which the swap can't.
 */
export async function signatureMovedSinceRead(
  prismaCollectionOps: PrismaCollectionOperations,
  run: SpaceApply,
  migration: PlannedMigration,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { space, options, progress } = run;
  const expected = run.signature?.storageHash ?? null;
  const known = run.signature?.invariants ?? [];
  const { signature: found, recordOwner } =
    await prismaCollectionOps.readSignatureWithRecordOwner(space);
  const sameInvariants = (found?.invariants ?? []).every((id) => known.includes(id));
  if ((found?.storageHash ?? null) === expected && sameInvariants) {
    return recordOwner === run.unfinished.owner ? undefined : takenOverFailure(run);
  }
  return storageHashMovedFailure(
    space,
    expected,
    found,
    migration.edge?.to ?? options.plan.destination.storageHash,
    progress.operationsChangedDatabase,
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
  run: SpaceApply,
  expectedFrom: string,
  destination: ContractSignatureInsert,
  operationsChangedDatabase: boolean,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { space, unfinished } = run;
  const expected = { storageHash: expectedFrom, recordOwner: unfinished.owner };
  if (await prismaCollectionOps.updateSignature(space, expected, destination)) return undefined;
  const { signature: found, recordOwner } =
    await prismaCollectionOps.readSignatureWithRecordOwner(space);
  if (found?.storageHash === expectedFrom && recordOwner !== unfinished.owner) {
    return takenOverFailure(run);
  }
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

/** The invariants `migrations` provide, sorted. The plan carries only those of all its migrations together. */
function invariantsOf(
  migrations: readonly PlannedMigration[],
  { operations }: Readonly<ApplyProgress>,
): readonly string[] {
  const ids = migrations.flatMap(({ start, end }) =>
    deriveProvidedInvariants(operations.slice(start, end)),
  );
  return [...new Set(ids)].sort();
}

/**
 * The signature once `migrations` are recorded. The runner knows the profile hash of the contract the run ends at only, so that is the one a signature in between carries too; the next run that finishes corrects it.
 */
export function signatureAfter(
  run: SpaceApply,
  migrations: readonly PlannedMigration[],
): ContractSignatureInsert & { readonly invariants: readonly string[] } {
  const { plan, destinationContract } = run.options;
  const end = plan.destination.storageHash;
  const last = migrations.at(-1);
  const endsRun = last === run.progress.migrations.at(-1);
  return {
    storageHash: endsRun ? end : (last?.edge?.to ?? end),
    profileHash: destinationContract.profileHash ?? end,
    invariants:
      last?.edge === undefined
        ? (plan.providedInvariants ?? [])
        : invariantsOf(migrations, run.progress),
  };
}

/**
 * Writes a ledger entry for each of `migrations`, then moves the signature past the last of them, so a signature never records a migration whose entry is missing: the Prisma contract space's commands skip the runner once its signature is at the head. The entries go with the storage hash the signature holds until then, which the adapter uses to write each migration once per starting point; see `MongoControlAdapter.writeLedgerEntries`.
 */
export async function recordMigrations(
  prismaCollectionOps: PrismaCollectionOperations,
  run: SpaceApply,
  migrations: readonly PlannedMigration[],
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { options, space, progress, signature, unfinished } = run;
  const stopped = await beforeChange(progress);
  if (stopped !== undefined) return stopped;
  const changedDatabase =
    progress.operationsChangedDatabase || (progress.inFlight && progress.inFlightMayHaveWritten);
  const destination = signatureAfter(run, migrations);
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
  progress.recording = migrations;
  if (entries.length > 0) {
    await prismaCollectionOps.writeLedgerEntries(
      space,
      ledgerOriginFromStored(signature?.storageHash ?? null),
      entries,
    );
    progress.changedDatabase = true;
  }
  const failure =
    signature === null
      ? await initSignature(prismaCollectionOps, space, destination, changedDatabase)
      : await updateSignature(
          prismaCollectionOps,
          run,
          signature.storageHash,
          destination,
          changedDatabase,
        );
  progress.recordWriteUnresolved = false;
  progress.recording = [];
  if (failure !== undefined) return failure;
  progress.changedDatabase = true;
  progress.recorded = [...progress.recorded, ...migrations];
  run.signature = {
    ...destination,
    invariants: [...new Set([...(signature?.invariants ?? []), ...destination.invariants])],
  };
  run.foundDone = [];
  unfinished.owner = null;
  unfinished.written = false;
  unfinished.finished = new Set();
  unfinished.skipped = new Set();
  unfinished.repeated = new Set();
  return undefined;
}

/**
 * Records the migrations found done on a database without a signature, once an operation of a later one has changed the database: their checks may not hold any more, so the next run must not start at them again.
 */
export async function recordFoundDone(
  prismaCollectionOps: PrismaCollectionOperations,
  run: SpaceApply,
): Promise<MongoMigrationRunnerFailure | undefined> {
  if (run.foundDone.length === 0) return undefined;
  const failure = await recordMigrations(prismaCollectionOps, run, run.foundDone);
  if (failure !== undefined || run.options.policiesInForce === undefined) return failure;
  return policiesMovedAfterSignature(prismaCollectionOps, run.options.policiesInForce);
}
