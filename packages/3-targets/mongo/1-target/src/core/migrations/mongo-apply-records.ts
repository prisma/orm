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
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import type { MongoContract } from '@internal/mongo-contract';
import {
  type Advice,
  adviceOfSteps,
  choice,
  FLAGS,
  type MongoMigrationRunnerErrorCode,
} from '../mongo-target-errors';
import type { ApplyProgress } from './mongo-apply-progress';
import { quotedList } from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';

/** A failure of the Mongo runner: one of the codes it returns. */
export interface MongoMigrationRunnerFailure extends MigrationRunnerFailure {
  readonly code: MongoMigrationRunnerErrorCode;
}

/** A space's apply while it runs. */
export interface SpaceApply {
  readonly options: {
    readonly plan: MigrationPlan;
    readonly destinationContract: Pick<MongoContract, 'profileHash'>;
    readonly policiesInForce?: DatabasePolicies;
  };
  readonly space: string;
  readonly progress: ApplyProgress;
  /** The space's signature as this run last read or wrote it. */
  signature: Pick<ContractSignatureRecord, 'storageHash' | 'profileHash' | 'invariants'> | null;
  /** Migrations of a database without a signature whose every operation was found done, to be recorded once an operation of a later one changes the database. Until then the database may be one whose schema is already ahead, which `db sign` adopts. */
  foundDone: readonly PlannedMigration[];
}

const PLANNED_ELSEWHERE_WHY =
  'This run was planned for a database in another state, so it stopped before the first operation of this contract space. Another command may have applied migrations since. The next run plans from where the database is now.';

/** What to do before a command runs again after another one: that one may have stopped at an operation that is not safe to repeat, and only its own error says so. */
const IF_OTHER_STOPPED = 'If the other command stopped with an error, first do what its error says';

/** The steps when another command changed the database before this one began. */
const AFTER_CHANGE_ELSEWHERE = adviceOfSteps([
  choice(
    `If another command is still running on this database, wait until it has ended. ${IF_OTHER_STOPPED}. Then run the command again, which plans from where the database is now`,
  ),
]);

/** The steps when another command moved a signature while this run recorded the database's policies. */
export const AFTER_POLICIES_RECORDED = adviceOfSteps([
  choice(
    `Wait until the other command has ended, and see then with migration status and db verify where the database is, ${FLAGS}`,
  ),
  choice(
    `${IF_OTHER_STOPPED}. Only once it has ended, and the database is at the contract you expect, run another command on this database`,
  ),
]);

/** The steps when two commands ran at the same time. Somebody may read only one, so each says to wait for the other command. */
function afterOtherCommand(operationsChangedDatabase: boolean): Advice {
  return adviceOfSteps(
    operationsChangedDatabase
      ? [
          choice(
            `Wait until the other command has ended, and see then with db verify how the database differs from the contract, ${FLAGS}`,
          ),
          choice(
            'Once the other command has ended, look at the data that the data transforms of this run change, and correct what one of them has changed twice, if it is not safe to run twice',
          ),
          choice(
            `${IF_OTHER_STOPPED}. Only once it has ended, and the schema and the data are as they should be, run the command again`,
          ),
        ]
      : [
          choice(
            `Wait until the other command has ended. ${IF_OTHER_STOPPED}. Then run the command again, which goes on from where that one left the database`,
          ),
        ],
  );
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
  const change =
    expectedFrom === found
      ? `recorded migrations that lead back to contract ${found} in the contract signature of space "${space}"`
      : `moved the contract signature of space "${space}" from ${expectedFrom ?? 'nothing'} to ${found ?? 'nothing'}`;
  const moved = `Another command ${change} while this run was applying migrations.`;
  return operationsChangedDatabase
    ? `${moved} Both ran operations at the same time, so this run may have undone part of the other's work, which db verify shows once the other command has ended. A data transform that is not safe to run twice may have run twice, with or without a check, which only the data shows.`
    : `${moved} None of this run's operations had changed anything. Once the other command has ended, the next run goes on from where it left the database.`;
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
      ...(isPrismaContractSpace(space) ? {} : afterOtherCommand(operationsChangedDatabase)),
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
  operationsChangedDatabase: boolean,
): MongoMigrationRunnerFailure & { readonly code: 'MIGRATION.CONCURRENT_CHANGE' } {
  return migrationRunnerFailure(
    'MIGRATION.CONCURRENT_CHANGE',
    'The contract signature was modified by another process during migration execution.',
    {
      why: 'Another process changed the contract signature and changed it back while this run was writing it.',
      ...afterOtherCommand(operationsChangedDatabase),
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
 * Refuses, before the first operation, a run that was planned from another contract than the one the signature records: another command may have applied migrations in between, and running them again could undo what a later one did. A plan states where it starts as its origin or, when it has none, as the start of its first migration, which is the empty contract for a database without a signature. A route that comes back to the contract it starts from leaves the storage hash as it was. It is planned only for an invariant the signature lacks, so a signature that has all of them up to there shows that another command has applied it. The same holds for each single migration that starts and ends at one contract, wherever it stands in the route. It does not hold for a longer loop later in the route, which the planner can need only to get back to a contract.
 */
export function signatureNotAtPlanStart(
  signature: ContractSignatureRecord | null,
  plan: MigrationPlan,
  progress: Readonly<ApplyProgress>,
): MongoMigrationRunnerFailure | undefined {
  const edge = progress.migrations[0]?.edge;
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
      ...AFTER_CHANGE_ELSEWHERE,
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
  if (edge === undefined) return undefined;
  const start = ledgerOriginFromStored(edge.from);
  const recorded = progress.migrations
    .flatMap((migration, index) => [
      ...(ledgerOriginFromStored(migration.edge?.to ?? null) === start
        ? [progress.migrations.slice(0, index + 1)]
        : []),
      ...(migration.edge?.from === migration.edge?.to ? [[migration]] : []),
    ])
    .find((migrations) => {
      const provided = invariantsOf(migrations, progress);
      return provided.length > 0 && provided.every((id) => signature?.invariants.includes(id));
    });
  return recorded === undefined
    ? undefined
    : refusal(
        `The contract signature already records what ${quotedList(recorded.flatMap((migration) => migrationNameOf(migration) ?? []))} in this run ${recorded.length === 1 ? 'provides' : 'provide'} (${invariantsOf(recorded, progress).join(', ')}).`,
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
 * Whether another run moved the signature since this one last read or wrote it, to another contract or by adding an invariant, as a migration that starts and ends at one contract does. MongoDB has no lock to hold, so two runs can work at once. Read before each operation, this stops the one that is behind early, before it undoes more of what the other did. Read again before a migration that starts and ends at one contract is recorded, it finds two runs inside the same transform, which the swap can't.
 */
export async function signatureMovedSinceRead(
  prismaCollectionOps: PrismaCollectionOperations,
  run: SpaceApply,
  migration: PlannedMigration,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { space, options, progress } = run;
  const expected = run.signature?.storageHash ?? null;
  const known = run.signature?.invariants ?? [];
  const found = await prismaCollectionOps.readSignature(space);
  const sameInvariants = (found?.invariants ?? []).every((id) => known.includes(id));
  if ((found?.storageHash ?? null) === expected && sameInvariants) return undefined;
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
    return signatureChangedFailure(space, expectedFrom, destination, operationsChangedDatabase);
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
      why: `This run recorded the database's policies with the signature of space "${space}" at ${expected}, and another process has since moved it to ${found?.storageHash ?? 'nothing'}, under the policies it read before this run changed them. The policies and the signature stand as written.`,
      ...AFTER_POLICIES_RECORDED,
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
  const { options, space, progress, signature } = run;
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
    await prismaCollectionOps.writeLedgerEntries(space, signature?.storageHash ?? null, entries);
    progress.changedDatabase = true;
  }
  const failure =
    signature === null
      ? await initSignature(prismaCollectionOps, space, destination, changedDatabase)
      : await updateSignature(
          prismaCollectionOps,
          space,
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
