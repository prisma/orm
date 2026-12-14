import type { Contract } from '@internal/contract/types';
import type {
  MongoControlFamilyInstance,
  MongoControlTargetDescriptor,
} from '@internal/family-mongo/control';
import { contractToMongoSchemaIR } from '@internal/family-mongo/control';
import type {
  MongoControlAdapter,
  MongoRunnerDependencies,
} from '@internal/family-mongo/control-adapter';
import {
  type MigrationRunner,
  type MigrationRunnerPerSpaceSuccessValue,
  type MigrationRunnerResult,
  PRISMA_SPACE_ID,
  type VerifyDatabaseSchemaResult,
  withFailingSpace,
} from '@internal/framework-components/control';
import { contractSpaceFromJson } from '@internal/migration-tools/spaces';
import type { MongoContract } from '@internal/mongo-contract';
import { setFallbackTemporal } from '@internal/type-implementations/temporal';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok } from '@internal/utils/result';
import { Temporal as fallbackTemporal } from 'temporal-polyfill/full/implementation';
import createCollectionsMetadata from '../../../migrations/20261214T1200_create_prisma_collections/migration.json' with {
  type: 'json',
};
import createCollectionsOps from '../../../migrations/20261214T1200_create_prisma_collections/ops.json' with {
  type: 'json',
};
import headRef from '../../../migrations/refs/head.json' with { type: 'json' };
import contractJson from '../../contract.json' with { type: 'json' };
import { mongoTargetDescriptorMeta } from '../descriptor-meta';
import type { MongoTargetContract } from '../mongo-target-contract';
import { MongoTargetContractSerializer } from '../mongo-target-contract-serializer';
import { mongoTargetError } from '../mongo-target-errors';
import { MongoMigrationPlanner } from './mongo-planner';
import {
  checkDatabasePolicies,
  MongoMigrationRunner,
  type MongoMigrationRunnerExecuteOptions,
} from './mongo-runner';
import { MongoTargetSchemaVerifier } from './mongo-target-schema-verifier';
import {
  RESERVED_COLLECTION_WHY,
  reservedCollectionSummary,
  reservedCollectionUses,
} from './reserved-collections';
import { entityNamesDeclaredBy, scopeVerifyResultToSpace } from './scope-verify-result';

export type { MongoControlTargetDescriptor };

setFallbackTemporal(fallbackTemporal);

/** The contract space of Prisma's own collections. */
const prismaCollectionsSpace = contractSpaceFromJson<MongoContract>({
  spaceId: PRISMA_SPACE_ID,
  contractJson,
  migrations: [
    {
      dirName: '20261214T1200_create_prisma_collections',
      metadata: createCollectionsMetadata,
      ops: createCollectionsOps,
    },
  ],
  headRef,
});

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
      { why: RESERVED_COLLECTION_WHY, meta: { space, collection } },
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
        // transactional. Per-space-internal verify-gated signature atomicity
        // already lives in `MongoMigrationRunner.execute`: ops apply, schema is
        // introspected and verified, and the signature advances only on verify-pass.
        // This loop composes that guarantee across spaces — earlier-advanced
        // signatures are not rolled back when a later space fails. Re-running reads
        // each signature, finds spaces 1..N−1 at-head (no-op skip), retries N onward.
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
        }): Promise<MigrationRunnerResult> {
          ensureNoSpaceDeclaresReservedCollection(perSpaceOptions);
          if (expectedDatabasePolicies !== undefined) {
            cachedDeps ??= family.createRunnerDependencies({ driver });
            const checked = await checkDatabasePolicies(
              cachedDeps.signatureOps,
              expectedDatabasePolicies,
            );
            if (!checked.ok) return notOk(checked.failure);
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
              ...ifDefined('policiesInForce', expectedDatabasePolicies),
            });
            if (!result.ok) {
              return notOk(withFailingSpace(result.failure, space));
            }
            const { changedDatabase: spaceChanged, ...value } = result.value;
            changedDatabase ||= spaceChanged;
            perSpaceResults.push({ space, value });
          }
          return ok({ perSpaceResults });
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
