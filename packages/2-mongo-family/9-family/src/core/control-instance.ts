import type {
  Contract,
  ContractSignatureRecord,
  LedgerEntryRecord,
} from '@internal/contract/types';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ContractSignatureHashes,
  ControlDriverInstance,
  ControlFamilyInstance,
  ControlStack,
  CoreSchemaView,
  DatabaseConfigRecord,
  LeftoverSignature,
  MigrationAccessChange,
  MigrationPlanOperation,
  OperationPreview,
  OperationPreviewCapable,
  SchemaViewCapable,
  SignSpacesResult,
  SpaceDatabasePoliciesConflict,
  SpaceSignOutcome,
  SpaceToSign,
  VerifyDatabaseResult,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import {
  APP_SPACE_ID,
  compareDatabasePolicies,
  type DatabasePolicies,
  isPrismaContractSpace,
  sameContractSignatureHashes,
  VERIFY_CODE_SIGNATURE_MISMATCH,
  VERIFY_CODE_SIGNATURE_MISSING,
  VERIFY_CODE_TARGET_MISMATCH,
} from '@internal/framework-components/control';
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import { assertDescriptorSelfConsistency } from '@internal/migration-tools/spaces';
import type { MongoContract } from '@internal/mongo-contract';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import { structuredError } from '@internal/utils/structured-error';
import { assertFieldTypeParams } from './contract-type-params';
import type {
  MongoControlAdapter,
  MongoControlAdapterDescriptor,
  MongoRunnerDependencies,
} from './control-adapter';
import type { MongoControlExtensionDescriptor } from './control-types';
import { MongoContractSerializer } from './ir/mongo-contract-serializer';
import { mongoOperationsToPreview } from './operation-preview';
import { mongoStorageNameOf } from './operation-storage-name';
import { mongoSchemaToView } from './schema-to-view';
import { verifyMongoSchema } from './schema-verify/verify-mongo-schema';
import { errorUnfinishedMigration, unfinishedMigrationSummary } from './unfinished-migration-error';

export interface MongoControlFamilyInstance
  extends ControlFamilyInstance<'mongo', MongoSchemaIR>,
    SchemaViewCapable<MongoSchemaIR>,
    OperationPreviewCapable {
  /**
   * The family seam-of-record for on-disk contract reads. Structurally
   * validates the JSON envelope, then casts to the framework `Contract`
   * shape; the per-target serializer (held on the Mongo target
   * descriptor) does the class-form wrap for downstream consumers, so
   * the family only needs the validated data. The single named entry
   * point every CLI on-disk read crosses (TML-2536) — `as Contract`
   * casts in production package sources are a serializer-bypass smell
   * guarded by `pnpm lint:no-contract-cast`.
   */
  deserializeContract(contractJson: unknown): Contract;

  /**
   * Builds the migration runner's dependencies through the control adapter on the stack, so the target never names the adapter package (ADR 198).
   */
  createRunnerDependencies(options: {
    readonly driver: ControlDriverInstance<'mongo', string>;
  }): MongoRunnerDependencies;
}

function deserializeMongoContract(contractJson: unknown): MongoContract {
  // Structural validation only — the per-target serializer wraps the
  // result in a class-form `MongoTargetContract` for downstream
  // consumers (CLI, runner). The family-instance methods only read
  // hash/target fields off the validated shape, so the unwrapped
  // `MongoContract` is sufficient here and avoids a family→target
  // runtime dep.
  return new MongoContractSerializer().deserializeContract(contractJson);
}

/**
 * Family-method contract input. By the time control-plane methods
 * (`verify`, `verifySchema`, `sign`, …) are invoked through the CLI
 * control client (`client.ts`), the input has already been threaded
 * through `familyInstance.deserializeContract`. The value is therefore a
 * class-form `MongoTargetContract` (or a structurally-equivalent
 * envelope post-deserialization) and must NOT be re-fed through
 * structural validation (arktype rejects extra keys like `namespaces`).
 *
 * The parameter type on the framework SPI is `unknown` for variance
 * reasons (so the family can express its own contract type without
 * leaking it to the framework). This helper recovers the validated
 * shape with a single narrow cast.
 */
function asValidatedMongoContract(contract: unknown): MongoContract {
  return blindCast<
    MongoContract,
    'the framework SPI passes the family its own validated contract as unknown'
  >(contract);
}

function buildVerifyResult(opts: {
  ok: boolean;
  code?: string;
  summary: string;
  contractStorageHash: string;
  contractProfileHash?: string;
  signature?: ContractSignatureRecord;
  expectedTargetId: string;
  actualTargetId?: string;
  contractPath: string;
  configPath?: string;
  totalTime: number;
}): VerifyDatabaseResult {
  return {
    ok: opts.ok,
    ...ifDefined('code', opts.code),
    summary: opts.summary,
    contract: {
      storageHash: opts.contractStorageHash,
      ...ifDefined('profileHash', opts.contractProfileHash),
    },
    ...ifDefined(
      'signature',
      opts.signature
        ? { storageHash: opts.signature.storageHash, profileHash: opts.signature.profileHash }
        : undefined,
    ),
    target: {
      expected: opts.expectedTargetId,
      ...ifDefined('actual', opts.actualTargetId),
    },
    meta: {
      contractPath: opts.contractPath,
      ...ifDefined('configPath', opts.configPath),
    },
    timings: { total: opts.totalTime },
  };
}

export function createMongoFamilyInstance(controlStack: ControlStack): MongoControlFamilyInstance {
  // Descriptor self-consistency check.
  // Each extension that exposes a `contractSpace` must publish a
  // `headRef.hash` that matches the canonical hash recomputed from its
  // `contractJson`. A stale value would silently corrupt every downstream
  // boundary that trusts `headRef.hash` as the canonical identity (drift
  // detection, on-disk artefact emission, runner signature writes). Failing
  // fast at descriptor-load time turns "extension author shipped an
  // inconsistent descriptor" into an explicit, actionable error
  // (`MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH`) rather than a confusing
  // mismatch surfacing several layers downstream. Mirrors the SQL family.
  const extensions = blindCast<
    readonly MongoControlExtensionDescriptor[],
    'a Mongo control stack composes only Mongo extension descriptors'
  >(controlStack.extensions ?? []);
  for (const extension of extensions) {
    if (extension.contractSpace) {
      const { contractJson, headRef } = extension.contractSpace;
      assertDescriptorSelfConsistency({
        extensionId: extension.id,
        contractJson,
        headRefHash: headRef.hash,
        normalizeStorage: normalizeMongoStorage,
      });
    }
  }

  // Mongo dispatch surface. Every wire-level operation routes through
  // the adapter resolved from the control stack; the family carries no
  // direct imports of target/adapter/driver internals. Mirrors the SQL
  // family's `getControlAdapter()` helper.
  const adapter = blindCast<
    MongoControlAdapterDescriptor<'mongo'> | undefined,
    'a Mongo control stack composes a Mongo adapter descriptor'
  >(controlStack.adapter);
  const getControlAdapter = (): MongoControlAdapter<'mongo'> => {
    if (!adapter) {
      throw new InvariantError('Mongo family requires an adapter descriptor in ControlStack');
    }
    return adapter.create(
      blindCast<
        ControlStack<'mongo', 'mongo'>,
        'this family instance was created for the Mongo target'
      >(controlStack),
    );
  };

  // The family-level driver type is `ControlDriverInstance<'mongo', string>`,
  // but the SPI methods are typed against `<'mongo', 'mongo'>`. A type predicate
  // narrows safely based on targetId rather than casting. The family layer cannot
  // import the driver package (targets domain), so this predicate returns the
  // framework type only. The adapter's isMongoControlDriver predicate narrows to
  // a driver with .db and .execute.
  function isMongoTargetDriver(
    driver: ControlDriverInstance<'mongo', string>,
  ): driver is ControlDriverInstance<'mongo', 'mongo'> {
    return driver.targetId === 'mongo';
  }

  function asMongoDriver(
    driver: ControlDriverInstance<'mongo', string>,
  ): ControlDriverInstance<'mongo', 'mongo'> {
    if (!isMongoTargetDriver(driver)) {
      throw structuredError(
        'CONTRACT.TARGET_MISMATCH',
        `Expected Mongo control driver with targetId 'mongo', got '${driver.targetId}'`,
      );
    }
    return driver;
  }

  function contractHashesOf(contract: SpaceToSign['contract']): ContractSignatureHashes {
    return { storageHash: contract.storage.storageHash, profileHash: contract.profileHash };
  }

  function databasePoliciesConflict(
    checked: DatabasePolicies,
    comparison: SpaceDatabasePoliciesConflict['comparison'],
  ): SpaceSignOutcome {
    return {
      space: APP_SPACE_ID,
      status: 'conflict',
      reason: 'databasePolicies',
      checked,
      comparison,
    };
  }

  /** `signature`, or `null` when its document is at the empty contract: then it only holds what has finished of a first migration (ADR 190). */
  function signatureOrPlaceholder(
    signature: ContractSignatureRecord | null,
  ): ContractSignatureRecord | null {
    return ledgerOriginFromStored(signature?.storageHash ?? null) === null ? null : signature;
  }

  async function signSpace(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    { space, contract, expected }: SpaceToSign,
  ): Promise<SpaceSignOutcome> {
    const { storageHash, profileHash } = contractHashesOf(contract);
    const signed = { space, contract: { storageHash, profileHash } };
    const controlAdapter = getControlAdapter();

    const stored = await controlAdapter.readSignature(driver, space);
    const signature = signatureOrPlaceholder(stored);
    const existing: ContractSignatureHashes | null =
      signature === null
        ? null
        : { storageHash: signature.storageHash, profileHash: signature.profileHash };
    if (!sameContractSignatureHashes(existing, expected)) {
      return { ...signed, status: 'conflict', reason: 'storageHash', expected, found: existing };
    }
    if (existing === null) {
      const destination = { storageHash, profileHash };
      let written: boolean;
      if (stored === null) {
        written = await controlAdapter.initSignature(driver, space, destination);
      } else {
        const placeholder = { storageHash: stored.storageHash, recordOwner: null };
        written = await controlAdapter.updateSignature(driver, space, placeholder, destination);
      }
      if (written) {
        return { ...signed, status: 'created' };
      }
    } else if (existing.storageHash === storageHash && existing.profileHash === profileHash) {
      return { ...signed, status: 'unchanged' };
    } else if (
      await controlAdapter.updateSignature(
        driver,
        space,
        { ...existing, recordOwner: null },
        { storageHash, profileHash },
      )
    ) {
      return { ...signed, status: 'updated', previous: existing };
    }
    const found = signatureOrPlaceholder(await controlAdapter.readSignature(driver, space));
    return {
      ...signed,
      status: 'conflict',
      reason: 'storageHash',
      expected,
      found:
        found === null ? null : { storageHash: found.storageHash, profileHash: found.profileHash },
    };
  }

  /**
   * Puts back, while each still holds what this sign wrote, the signatures it moved from an earlier contract, when the policies changed between its check and its writes: under the changed policies it would have been refused. A signature it created has no earlier contract to go back to, and stays. So does one on which a migration has begun since: its record belongs to the contract signed here.
   */
  async function undoUpdatedSignatures(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    outcomes: readonly SpaceSignOutcome[],
  ): Promise<readonly SpaceSignOutcome[]> {
    const kept: SpaceSignOutcome[] = [];
    for (const outcome of outcomes) {
      if (outcome.status !== 'updated') {
        kept.push(outcome);
        continue;
      }
      const adapter = getControlAdapter();
      const restored = await adapter.updateSignature(
        driver,
        outcome.space,
        { ...outcome.contract, recordOwner: null },
        outcome.previous,
      );
      if (restored) continue;
      const found = await adapter.readSignature(driver, outcome.space);
      if (found !== null && sameContractSignatureHashes(found, outcome.contract)) {
        kept.push(outcome);
      }
    }
    return kept;
  }

  /** Removes each leftover signature after the signatures were written one by one; a delete that fails does not fail the sign, and the failing row and those after it are reported as not removed, with the cause. */
  async function removeLeftoverSignatures(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    signatures: readonly LeftoverSignature[],
  ): Promise<Pick<SignSpacesResult, 'removedSignatures' | 'signaturesNotRemoved'>> {
    const removed: LeftoverSignature[] = [];
    for (const [index, signature] of signatures.entries()) {
      if (isPrismaContractSpace(signature.space)) continue;
      try {
        if (
          await getControlAdapter().deleteSignature(driver, signature.space, signature.storageHash)
        ) {
          removed.push(signature);
        }
      } catch (error) {
        if (isInvariantError(error)) throw error;
        const reason = error instanceof Error ? error.message : String(error);
        return {
          removedSignatures: removed,
          signaturesNotRemoved: signatures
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
        };
      }
    }
    return { removedSignatures: removed };
  }

  async function databasePoliciesHeld(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    checked: DatabasePolicies,
  ): Promise<SpaceSignOutcome | undefined> {
    const comparison = compareDatabasePolicies(
      await getControlAdapter().readDatabaseConfig(driver),
      checked,
    );
    return comparison.kind === 'held' ? undefined : databasePoliciesConflict(checked, comparison);
  }

  return {
    familyId: 'mongo' as const,

    get signatureLocation(): string {
      return getControlAdapter().signatureLocation;
    },

    get databaseConfigLocation(): string {
      return getControlAdapter().databaseConfigLocation;
    },

    deserializeContract(contractJson: unknown): Contract {
      const contract = deserializeMongoContract(contractJson);
      assertFieldTypeParams(contract, {
        codecLookup: controlStack.codecLookup,
        dataTypeLookup: controlStack.dataTypes.lookup,
      });
      return blindCast<
        Contract,
        'a deserialized Mongo contract is a framework Contract whose storage is Mongo storage'
      >(contract);
    },

    async verify(options): Promise<VerifyDatabaseResult> {
      const { driver, contract: rawContract, expectedTargetId, contractPath, configPath } = options;
      const startTime = Date.now();

      const contract = asValidatedMongoContract(rawContract);

      const contractStorageHash = contract.storage.storageHash;
      const contractProfileHash = contract.profileHash;
      const contractTarget = contract.target;

      const baseOpts = {
        contractStorageHash,
        contractProfileHash,
        expectedTargetId,
        contractPath,
        ...ifDefined('configPath', configPath),
      };

      if (contractTarget !== expectedTargetId) {
        return buildVerifyResult({
          ...baseOpts,
          ok: false,
          code: VERIFY_CODE_TARGET_MISMATCH,
          summary: 'Target mismatch',
          actualTargetId: contractTarget,
          totalTime: Date.now() - startTime,
        });
      }

      const signature = signatureOrPlaceholder(
        await getControlAdapter().readSignature(asMongoDriver(driver), APP_SPACE_ID),
      );

      if (!signature) {
        return buildVerifyResult({
          ...baseOpts,
          ok: false,
          code: VERIFY_CODE_SIGNATURE_MISSING,
          summary: 'Contract signature missing',
          totalTime: Date.now() - startTime,
        });
      }

      if (signature.storageHash !== contractStorageHash) {
        return buildVerifyResult({
          ...baseOpts,
          ok: false,
          code: VERIFY_CODE_SIGNATURE_MISMATCH,
          summary: 'The database is signed with a different contract',
          signature,
          totalTime: Date.now() - startTime,
        });
      }

      if (contractProfileHash && signature.profileHash !== contractProfileHash) {
        return buildVerifyResult({
          ...baseOpts,
          ok: false,
          code: VERIFY_CODE_SIGNATURE_MISMATCH,
          summary: 'The database is signed for other capabilities',
          signature,
          totalTime: Date.now() - startTime,
        });
      }

      return buildVerifyResult({
        ...baseOpts,
        ok: true,
        summary: 'Database matches contract',
        signature,
        totalTime: Date.now() - startTime,
      });
    },

    verifySchema(options: {
      readonly contract: unknown;
      readonly schema: MongoSchemaIR;
      readonly strict: boolean;
      readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'mongo', string>>;
    }): VerifyDatabaseSchemaResult {
      const contract = asValidatedMongoContract(options.contract);
      return verifyMongoSchema({
        contract,
        schema: options.schema,
        strict: options.strict,
        frameworkComponents: options.frameworkComponents,
      });
    },

    async signSpaces(options): Promise<SignSpacesResult> {
      const mongoDriver = asMongoDriver(options.driver);
      // Every space of the database, and not only those to sign: the caller leaves out one whose schema does not fit its contract, which an unfinished migration can be the cause of.
      const adapter = getControlAdapter();
      const recorded = await adapter.readAllSignatures(mongoDriver);
      for (const space of new Set([
        ...options.spaces.map((each) => each.space),
        ...recorded.keys(),
      ])) {
        const unfinished = unfinishedMigrationSummary(
          space,
          await adapter.readUnfinishedMigration(mongoDriver, space),
        );
        if (unfinished !== undefined) {
          const byUpdate = space !== APP_SPACE_ID && unfinished.copiedOrUnchecked !== true;
          throw errorUnfinishedMigration('db sign', unfinished, byUpdate ? 'update' : 'migrate');
        }
      }
      const checked = options.expectedDatabasePolicies;
      if (checked !== undefined) {
        const conflict = await databasePoliciesHeld(mongoDriver, checked);
        if (conflict !== undefined) return { outcomes: [conflict], removedSignatures: [] };
      }
      const outcomes: SpaceSignOutcome[] = [];
      for (const space of options.spaces) {
        outcomes.push(await signSpace(mongoDriver, space));
      }
      if (checked !== undefined && outcomes.some(({ status }) => status !== 'conflict')) {
        const moved = await databasePoliciesHeld(mongoDriver, checked);
        if (moved !== undefined) {
          return {
            outcomes: [...(await undoUpdatedSignatures(mongoDriver, outcomes)), moved],
            removedSignatures: [],
          };
        }
      }
      const signedEverySpace =
        outcomes.length > 0 && outcomes.every(({ status }) => status !== 'conflict');
      return {
        outcomes,
        ...(signedEverySpace
          ? await removeLeftoverSignatures(mongoDriver, options.leftoverSignatures ?? [])
          : { removedSignatures: [] }),
      };
    },

    async readSignature(options): Promise<ContractSignatureRecord | null> {
      return signatureOrPlaceholder(
        await getControlAdapter().readSignature(asMongoDriver(options.driver), options.space),
      );
    },

    async readAllSignatures(options): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
      const stored = await getControlAdapter().readAllSignatures(asMongoDriver(options.driver));
      return new Map([...stored].filter(([, each]) => signatureOrPlaceholder(each) !== null));
    },

    async readDatabaseConfig(options): Promise<DatabaseConfigRecord> {
      return getControlAdapter().readDatabaseConfig(asMongoDriver(options.driver));
    },

    async readLedger(options): Promise<readonly LedgerEntryRecord[]> {
      return getControlAdapter().readLedger(asMongoDriver(options.driver), options.space);
    },

    async introspect(options): Promise<MongoSchemaIR> {
      return getControlAdapter().introspectSchema(asMongoDriver(options.driver));
    },

    createRunnerDependencies(options): MongoRunnerDependencies {
      return getControlAdapter().createRunnerDependencies(asMongoDriver(options.driver));
    },

    toSchemaView(schema: MongoSchemaIR): CoreSchemaView {
      return mongoSchemaToView(schema);
    },

    toOperationPreview(operations: readonly MigrationPlanOperation[]): OperationPreview {
      return mongoOperationsToPreview(operations);
    },

    storageNameOf(operation: MigrationPlanOperation): string {
      return mongoStorageNameOf(operation);
    },

    accessChangesOf(): readonly MigrationAccessChange[] {
      return [];
    },
  };
}
