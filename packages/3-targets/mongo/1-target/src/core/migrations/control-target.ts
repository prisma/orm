import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type {
  MongoControlFamilyInstance,
  MongoControlTargetDescriptor,
} from '@internal/family-mongo/control';
import { contractToMongoSchemaIR } from '@internal/family-mongo/control';
import type {
  MongoControlAdapter,
  MongoRunnerDependencies,
  PrismaCollectionOperations,
} from '@internal/family-mongo/control-adapter';
import {
  isPrismaContractSpace,
  type LeftoverSignature,
  type LeftoverSignatureNotRemoved,
  type MigrationRunner,
  type MigrationRunnerFailure,
  type MigrationRunnerPerSpaceSuccessValue,
  type MigrationRunnerResult,
  migrationRunnerFailure,
  PRISMA_CONTRACT_SPACE_ID,
  type VerifyDatabaseSchemaResult,
  withDatabaseUnchanged,
  withFailingSpace,
} from '@internal/framework-components/control';
import { contractSpaceFromJson } from '@internal/migration-tools/spaces';
import type { MongoContract } from '@internal/mongo-contract';
import { setFallbackTemporal } from '@internal/type-implementations/temporal';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import { notOk, ok } from '@internal/utils/result';
import { Temporal as fallbackTemporal } from 'temporal-polyfill/full/implementation';
import createCollectionsMetadata from '../../../migrations/20261214T1200_create_prisma_collections/migration.json' with {
  type: 'json',
};
import createCollectionsOps from '../../../migrations/20261214T1200_create_prisma_collections/ops.json' with {
  type: 'json',
};
import addUnfinishedMigrationMetadata from '../../../migrations/20261225T1900_add_unfinished_migration/migration.json' with {
  type: 'json',
};
import addUnfinishedMigrationOps from '../../../migrations/20261225T1900_add_unfinished_migration/ops.json' with {
  type: 'json',
};
import headRef from '../../../migrations/refs/head.json' with { type: 'json' };
import contractJson from '../../contract.json' with { type: 'json' };
import { mongoTargetDescriptorMeta } from '../descriptor-meta';
import type { MongoTargetContract } from '../mongo-target-contract';
import { MongoTargetContractSerializer } from '../mongo-target-contract-serializer';
import { mongoTargetError } from '../mongo-target-errors';
import { plannedMigrationsOf } from './mongo-planned-migrations';
import { MongoMigrationPlanner } from './mongo-planner';
import {
  checkDatabasePolicies,
  MongoMigrationRunner,
  type MongoMigrationRunnerExecuteOptions,
  readPlanOperations,
} from './mongo-runner';
import { MongoTargetSchemaVerifier } from './mongo-target-schema-verifier';
import { cannotFinishMigration } from './mongo-unfinished-migration';
import {
  reservedCollectionSummary,
  reservedCollectionUses,
  reservedCollectionWhy,
} from './reserved-collections';
import { entityNamesDeclaredBy, scopeVerifyResultToSpace } from './scope-verify-result';

export type { MongoControlTargetDescriptor };

setFallbackTemporal(fallbackTemporal);

/** The contract space of Prisma's own collections. */
const prismaCollectionsSpace = contractSpaceFromJson<MongoContract>({
  spaceId: PRISMA_CONTRACT_SPACE_ID,
  contractJson,
  migrations: [
    {
      dirName: '20261214T1200_create_prisma_collections',
      metadata: createCollectionsMetadata,
      ops: createCollectionsOps,
    },
    {
      dirName: '20261225T1900_add_unfinished_migration',
      metadata: addUnfinishedMigrationMetadata,
      ops: addUnfinishedMigrationOps,
    },
  ],
  headRef,
});

/**
 * After a run that wrote the database's policies: a space whose signature is not where this run left it. A space the run applied is at its plan's destination, whether its step wrote the signature or found it there; a space whose leftover signature the run removed has none; any other space is where the run found it. Another command moved it under the policies it read before this run changed them, and would have been refused under them, so the run reports a concurrent change; the records written stand. The Prisma contract space is left out: the user's policies do not govern its migrations.
 */
function signaturesMovedAfterPolicies(
  before: ReadonlyMap<string, ContractSignatureRecord>,
  after: ReadonlyMap<string, ContractSignatureRecord>,
  leftAt: ReadonlyMap<string, string | null>,
): MigrationRunnerFailure | undefined {
  for (const space of new Set([...before.keys(), ...after.keys()])) {
    if (isPrismaContractSpace(space)) continue;
    const left = leftAt.get(space);
    const expected = left === undefined ? (before.get(space)?.storageHash ?? null) : left;
    const found = after.get(space)?.storageHash ?? null;
    if (expected === found) continue;
    return migrationRunnerFailure(
      'MIGRATION.CONCURRENT_CHANGE',
      "The contract signature was changed by another process while this run recorded the database's policies.",
      {
        why: `The signature of space "${space}" moved from ${expected ?? 'nothing'} to ${found ?? 'nothing'} while this run recorded the database's policies, under the policies the other process read before this run changed them. The policies and the signatures stand as written. Check the database's state with db verify and migration status before you run anything else.`,
        meta: {
          reason: 'storageHash',
          spaceId: space,
          expectedStorageHash: expected,
          foundStorageHash: found,
        },
      },
    );
  }
  return undefined;
}

const UNFINISHED_LEFTOVER =
  'A migration of this extension is unfinished, and the signature holds which of its operations have finished. Add the extension to the project again, and run db migrate to finish the migration.';

/**
 * Removes each leftover signature, while it holds the hash given, after the last space; never the Prisma contract space's, nor one that holds the record of an unfinished migration. Every space has written its signature by then, so a delete that fails does not fail the run: the removal stops there, and the failing row and those after it are reported as not removed, with the cause.
 */
async function removeLeftoverSignatures(
  prismaCollectionOps: PrismaCollectionOperations,
  signatures: readonly LeftoverSignature[],
): Promise<{
  readonly removedSignatures: readonly LeftoverSignature[];
  readonly signaturesNotRemoved?: readonly LeftoverSignatureNotRemoved[];
}> {
  const removed: LeftoverSignature[] = [];
  const kept: LeftoverSignatureNotRemoved[] = [];
  for (const [index, signature] of signatures.entries()) {
    if (isPrismaContractSpace(signature.space)) continue;
    try {
      if (await prismaCollectionOps.deleteSignature(signature.space, signature.storageHash)) {
        removed.push(signature);
        continue;
      }
      const { kind } = await prismaCollectionOps.readUnfinishedMigration(signature.space);
      if (kind !== 'none') kept.push({ ...signature, reason: UNFINISHED_LEFTOVER });
    } catch (error) {
      if (isInvariantError(error)) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      return {
        removedSignatures: removed,
        signaturesNotRemoved: [
          ...kept,
          ...signatures
            .slice(index)
            .filter(({ space }) => !isPrismaContractSpace(space))
            .map((left, position) =>
              position === 0
                ? { ...left, reason }
                : {
                    ...left,
                    reason: `Not attempted: removing the signature of space "${signature.space}" failed first.`,
                  },
            ),
        ],
      };
    }
  }
  return {
    removedSignatures: removed,
    ...(kept.length === 0 ? {} : { signaturesNotRemoved: kept }),
  };
}

/** Refuses, before any space runs, a space other than `_prisma` whose destination contract declares a collection reserved for Prisma's own records; the planner refuses such a contract too, so this stops only migrations planned before that, or written by hand. */
function ensureNoSpaceDeclaresReservedCollection(
  perSpaceOptions: ReadonlyArray<{ readonly space: string; readonly destinationContract: unknown }>,
): void {
  for (const { space, destinationContract } of perSpaceOptions) {
    const [collection] = reservedCollectionUses(
      space,
      blindCast<Contract, 'destinationContract validated at aggregate boundary'>(
        destinationContract,
      ),
    );
    if (collection === undefined) continue;
    throw mongoTargetError(
      'MIGRATION.CONTRACT_SPACE_VIOLATION',
      reservedCollectionSummary(collection),
      { why: reservedCollectionWhy(collection, undefined), meta: { spaceId: space, collection } },
    );
  }
}

/**
 * `migration.ts` default-exports a `Migration` subclass whose `operations`
 * getter returns the ordered list of operations and whose `describe()`
 * returns the manifest identity metadata. `MongoMigrationPlanner.plan()`
 * returns a `MigrationPlanWithAuthoringSurface` that knows how to render
 * itself back to such a file; `MongoMigrationPlanner.emptyMigration()`
 * returns the same shape for `migration new`. Users run the scaffolded
 * `migration.ts` directly (via `node migration.ts`) to self-emit
 * `ops.json` and attest the `migrationHash`.
 */
export const mongoTargetDescriptor: MongoControlTargetDescriptor<MongoTargetContract> = {
  ...mongoTargetDescriptorMeta,
  contractSerializer: new MongoTargetContractSerializer(),
  contractSpace: prismaCollectionsSpace,
  schemaVerifier: new MongoTargetSchemaVerifier(),
  migrations: {
    createPlanner(_adapter: MongoControlAdapter<'mongo'>) {
      return new MongoMigrationPlanner();
    },
    createRunner(family: MongoControlFamilyInstance) {
      // Deps are bound to the first driver passed to execute() and cached for
      // subsequent calls. Callers must not change the driver between calls.
      let cachedDeps: MongoRunnerDependencies | undefined;

      const runMongo = async (
        driver: Parameters<MigrationRunner<'mongo', 'mongo'>['execute']>[0]['driver'],
        runnerOptions: Omit<MongoMigrationRunnerExecuteOptions, 'destinationContract'> & {
          readonly destinationContract: unknown;
        },
      ) => {
        cachedDeps ??= family.createRunnerDependencies({ driver });
        // The framework `MigrationRunner` interface types `destinationContract`
        // as `unknown`; the Mongo runner narrows to `MongoContract`. Validation
        // happens upstream — `migrate` calls
        // `familyInstance.deserializeContract(contract)` on the project-root
        // contract loaded from disk before routing it here, so this cast
        // preserves the framework signature without weakening the runner's
        // typed surface.
        return new MongoMigrationRunner(cachedDeps).execute({
          ...runnerOptions,
          destinationContract: blindCast<
            MongoContract,
            'framework MigrationRunner types destinationContract as unknown; deserializeContract validated it upstream'
          >(runnerOptions.destinationContract),
        });
      };

      const runner: MigrationRunner<'mongo', 'mongo'> = {
        // Mongo cannot wrap DDL ops in a session transaction (createCollection,
        // createIndex, collMod, setValidation all bypass transactions even on
        // replica sets), so the cross-space envelope is *resumable* rather than
        // transactional. `MongoMigrationRunner.execute` records each migration of a
        // space when its operations have run, and verifies the schema before it
        // records the last one. This loop composes that across spaces: signatures
        // already written are not rolled back when a later space fails. Re-running
        // reads each signature, finds spaces 1..N−1 at-head (no-op skip), and goes on
        // at the migration of space N that stopped.
        //
        // Per-space verify is scoped by `scopeVerifyResultToSpace`: the live DB
        // holds collections owned by sibling contract spaces, so each space
        // verifies the full schema and then drops the `extra` findings for the
        // collections a sibling space claims. Without the scoping an aggregate
        // of two spaces could not pass strict verify (every other-space
        // collection would look like an extra).
        //
        // See `docs/architecture docs/subsystems/10. MongoDB Family.md` §
        // Contract spaces and ADR 212 — Contract spaces.
        async execute({
          driver,
          perSpaceOptions,
          expectedDatabasePolicies,
          leftoverSignatures,
        }): Promise<MigrationRunnerResult> {
          ensureNoSpaceDeclaresReservedCollection(perSpaceOptions);
          // A refused operation stops the run before any space changes the database.
          const operationsOf = new Map(
            perSpaceOptions.map((each) => [each.space, readPlanOperations(each)]),
          );
          const writesPolicies = perSpaceOptions.some(
            ({ databasePolicies }) => databasePolicies !== undefined,
          );
          const signaturesBefore = writesPolicies
            ? await family.readAllSignatures({ driver })
            : undefined;
          if (expectedDatabasePolicies !== undefined) {
            cachedDeps ??= family.createRunnerDependencies({ driver });
            const checked = await checkDatabasePolicies(
              cachedDeps.prismaCollectionOps,
              expectedDatabasePolicies,
            );
            if (!checked.ok) return notOk(checked.failure);
          }
          for (const { space, plan, policy, migrationEdges } of perSpaceOptions) {
            cachedDeps ??= family.createRunnerDependencies({ driver });
            const failure = await cannotFinishMigration(
              cachedDeps.prismaCollectionOps,
              space,
              policy,
              plannedMigrationsOf(plan, migrationEdges)[0],
              operationsOf.get(space) ?? [],
            );
            if (failure !== undefined) {
              return notOk(withFailingSpace(withDatabaseUnchanged(failure, true), space));
            }
          }
          const contracts = perSpaceOptions.map((opts) =>
            blindCast<Contract, 'destinationContract validated at aggregate boundary'>(
              opts.destinationContract,
            ),
          );
          const perSpaceResults: Array<{
            space: string;
            value: MigrationRunnerPerSpaceSuccessValue;
          }> = [];
          let changedDatabase = false;
          let policiesInForce = expectedDatabasePolicies;
          for (let i = 0; i < perSpaceOptions.length; i++) {
            const spaceOptions = perSpaceOptions[i];
            if (!spaceOptions) continue;
            // The runner verifies the destination contract against the full
            // introspected schema; scope the result to this space, dropping the
            // `extra` findings for collections a sibling space claims.
            const ownedByOtherSpaces = entityNamesDeclaredBy(contracts.filter((_, j) => j !== i));
            const scopeVerifyResult = (
              result: VerifyDatabaseSchemaResult,
            ): VerifyDatabaseSchemaResult => scopeVerifyResultToSpace(result, ownedByOtherSpaces);
            const { space, ...runnerOptions } = spaceOptions;
            const result = await runMongo(driver, {
              ...runnerOptions,
              scopeVerifyResult,
              databaseChangedBefore: changedDatabase,
              ...ifDefined('policiesInForce', policiesInForce),
            });
            if (!result.ok) {
              return notOk(withFailingSpace(result.failure, space));
            }
            policiesInForce = spaceOptions.databasePolicies ?? policiesInForce;
            const { changedDatabase: spaceChanged, ...value } = result.value;
            changedDatabase ||= spaceChanged;
            perSpaceResults.push({ space, value });
          }
          let removal: Awaited<ReturnType<typeof removeLeftoverSignatures>> = {
            removedSignatures: [],
          };
          if (perSpaceOptions.length > 0 && leftoverSignatures !== undefined) {
            cachedDeps ??= family.createRunnerDependencies({ driver });
            removal = await removeLeftoverSignatures(
              cachedDeps.prismaCollectionOps,
              leftoverSignatures,
            );
          }
          const { removedSignatures } = removal;
          if (signaturesBefore !== undefined) {
            const moved = signaturesMovedAfterPolicies(
              signaturesBefore,
              await family.readAllSignatures({ driver }),
              new Map<string, string | null>([
                ...perSpaceOptions.map(
                  ({ space, plan }) => [space, plan.destination.storageHash] as const,
                ),
                ...removedSignatures.map(({ space }) => [space, null] as const),
              ]),
            );
            if (moved !== undefined) return notOk(withDatabaseUnchanged(moved, false));
          }
          return ok({ perSpaceResults, ...removal });
        },
      };
      return runner;
    },
    contractToSchema(contract: Contract | null) {
      return contractToMongoSchemaIR(
        blindCast<
          MongoContract | null,
          'framework contractToSchema types contract as the generic Contract; any contract reaching the mongo target is MongoContract by construction'
        >(contract),
      );
    },
  },
  create() {
    return { familyId: 'mongo' as const, targetId: 'mongo' as const };
  },
};
