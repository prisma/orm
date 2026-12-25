import { isContractBuiltInMemory } from '@internal/contract/stored-format';
import type {
  Contract,
  ContractSignatureRecord,
  LedgerEntryRecord,
} from '@internal/contract/types';
import {
  type AuthoringEntityTypeNamespace,
  isAuthoringEntityTypeDescriptor,
} from '@internal/framework-components/authoring';
import type {
  TargetBoundComponentDescriptor,
  TargetDescriptor,
} from '@internal/framework-components/components';
import type {
  ContractSignatureDestination,
  ContractSignatureHashes,
  ControlFamilyInstance,
  ControlStack,
  CoreSchemaView,
  DatabaseConfigRecord,
  DiffSubjectGranularity,
  MigrationAccessChange,
  MigrationPlanOperation,
  OperationPreview,
  OperationPreviewCapable,
  PslContractBuildCapable,
  PslContractDocument,
  PslContractInferCapable,
  PslContractInferOptions,
  SchemaDiffIssue,
  SchemaViewCapable,
  SignSpacesResult,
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
  type LeftoverSignature,
  SchemaTreeNode,
  sameContractSignatureHashes,
  VERIFY_CODE_SIGNATURE_MISMATCH,
  VERIFY_CODE_SIGNATURE_MISSING,
  VERIFY_CODE_TARGET_MISMATCH,
} from '@internal/framework-components/control';
import type { TypesImportSpec } from '@internal/framework-components/emission';
import type { PslDocumentAst } from '@internal/framework-components/psl-ast';
import { assertDescriptorSelfConsistency } from '@internal/migration-tools/spaces';
import { requiresNameUniqueAcrossNamespaces } from '@internal/sql-contract/family-wiring';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { componentWithViewAttribute } from '@internal/sql-contract-psl/attribute-specs';
import { settleSqlQueryOperations } from '@internal/sql-operations/query-operation-settlement';
import type {
  AnyQueryAst,
  DdlNode,
  LowererContext,
  SqlExecuteRequest,
} from '@internal/sql-relational-core/ast';
import type { SqlSchemaIRNode, SqlTableIR } from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { JsonObject } from '@internal/utils/json';
import type { StructuredError } from '@internal/utils/structured-error';
import { enforceSqlDataTypeInvariants } from './assembly';
import { assertContractMatchesStack } from './contract-stack-checks';
import type { SqlContractStore, SqlControlAdapter } from './control-adapter';
import type {
  SqlControlTargetDescriptor,
  SqlDescribedContractSpace,
} from './control-target-descriptor';
import {
  classifyDiffEntityKind,
  classifyDiffSubjectGranularity,
  verifySqlSchemaByDiff,
} from './diff/schema-verify';
import { sqlFamilyError } from './errors';
import { SqlContractSerializer } from './ir/sql-contract-serializer';
import { storageNameOfOperation } from './migrations/operation-storage-name';
import type { SqlOperationsReader } from './migrations/operations-reader';
import type { SqlSchemaDiffFn } from './migrations/schema-differ';
import type {
  SqlControlAdapterDescriptor,
  SqlControlExtensionDescriptor,
} from './migrations/types';
import { sqlOperationsToPreview } from './operation-preview';
import type { SqlPslBuildContext } from './psl-build/psl-build-context';
import { collectSupportedCodecTypeIds } from './verify';

function missingDescriptorOperationError(targetId: string, operation: string): StructuredError {
  return sqlFamilyError(
    'CONTRACT.PACK_CONTRIBUTION_INVALID',
    `SQL target "${targetId}" is missing the required ${operation} descriptor operation`,
    {
      why: `The target descriptor does not contribute the ${operation} operation the SQL family requires for this call.`,
      fix: `Use a target package whose control descriptor implements ${operation}.`,
      meta: { targetId, operation },
    },
  );
}

function extractCodecTypeIdsFromContract(contract: unknown): readonly string[] {
  const typeIds = new Set<string>();

  // Type guard for SQL contract structure
  if (
    typeof contract === 'object' &&
    contract !== null &&
    'storage' in contract &&
    typeof contract.storage === 'object' &&
    contract.storage !== null &&
    'namespaces' in contract.storage &&
    typeof contract.storage.namespaces === 'object' &&
    contract.storage.namespaces !== null
  ) {
    const namespaces = blindCast<
      Record<
        string,
        { readonly entries: Readonly<Record<string, Readonly<Record<string, unknown>>>> }
      >,
      'runtime checks above proved storage.namespaces is a non-null object; this function only reads nested fields defensively'
    >(contract.storage.namespaces);
    for (const ns of Object.values(namespaces)) {
      const tablesAndViews = [ns.entries['table'], ns.entries['view']].flatMap((slot) =>
        typeof slot === 'object' && slot !== null ? Object.values(slot) : [],
      );
      for (const table of tablesAndViews) {
        if (
          typeof table === 'object' &&
          table !== null &&
          'columns' in table &&
          typeof table.columns === 'object' &&
          table.columns !== null
        ) {
          const columns = blindCast<
            Record<string, { codecId: string } | undefined>,
            'runtime checks above proved table.columns is a non-null object; each column is validated before reading codecId'
          >(table.columns);
          for (const column of Object.values(columns)) {
            if (
              column &&
              typeof column === 'object' &&
              'codecId' in column &&
              typeof column.codecId === 'string'
            ) {
              typeIds.add(column.codecId);
            }
          }
        }
      }
    }
  }

  return Array.from(typeIds).sort();
}

function createVerifyResult(options: {
  ok: boolean;
  code?: string;
  summary: string;
  contractStorageHash: string;
  contractProfileHash?: string;
  signature?: ContractSignatureRecord;
  expectedTargetId: string;
  actualTargetId?: string;
  missingCodecs?: readonly string[];
  codecCoverageSkipped?: boolean;
  configPath?: string;
  contractPath: string;
  totalTime: number;
}): VerifyDatabaseResult {
  const contract: { storageHash: string; profileHash?: string } = {
    storageHash: options.contractStorageHash,
  };
  if (options.contractProfileHash) {
    contract.profileHash = options.contractProfileHash;
  }

  const target: { expected: string; actual?: string } = {
    expected: options.expectedTargetId,
  };
  if (options.actualTargetId) {
    target.actual = options.actualTargetId;
  }

  const meta: { contractPath: string; configPath?: string } = {
    contractPath: options.contractPath,
  };
  if (options.configPath) {
    meta.configPath = options.configPath;
  }

  return {
    ok: options.ok,
    summary: options.summary,
    contract,
    target,
    meta,
    timings: {
      total: options.totalTime,
    },
    ...ifDefined('code', options.code),
    ...(options.signature
      ? {
          signature: {
            storageHash: options.signature.storageHash,
            profileHash: options.signature.profileHash,
          },
        }
      : {}),
    ...ifDefined('missingCodecs', options.missingCodecs),
    ...ifDefined('codecCoverageSkipped', options.codecCoverageSkipped),
  };
}

interface SqlFamilyInstanceState {
  readonly codecTypeImports: ReadonlyArray<TypesImportSpec>;
  readonly extensionIds: ReadonlyArray<string>;
}

export interface SqlControlFamilyInstance
  extends ControlFamilyInstance<'sql', SqlSchemaIRNode>,
    SchemaViewCapable<SqlSchemaIRNode>,
    PslContractInferCapable<SqlSchemaIRNode>,
    PslContractBuildCapable<Contract<SqlStorage>>,
    OperationPreviewCapable,
    SqlFamilyInstanceState {
  /**
   * The family seam-of-record for on-disk contract reads. Structurally
   * validates the JSON envelope, then hydrates IR-class instances via
   * the per-target ContractSerializer. The single named entry point
   * every CLI on-disk read crosses (TML-2536) — `as Contract` casts
   * in production package sources are a serializer-bypass smell guarded
   * by `pnpm lint:no-contract-cast`.
   */
  deserializeContract(contractJson: unknown): Contract;

  verify(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly contract: unknown;
    readonly expectedTargetId: string;
    readonly contractPath: string;
    readonly configPath?: string;
  }): Promise<VerifyDatabaseResult>;

  /**
   * Verify a contract against an already-introspected schema.
   *
   * Callers that need to verify against the live database compose
   * `introspect({ driver })` + `verifySchema({ contract, schema, ... })`.
   * The aggregate verifier hands in the full introspected schema and scopes
   * the returned result to each member's contract space afterwards — so
   * sibling-space tables never survive as `extras`.
   */
  verifySchema(options: {
    readonly contract: unknown;
    readonly schema: SqlSchemaIRNode;
    readonly strict: boolean;
    readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
  }): VerifyDatabaseSchemaResult;

  /**
   * Classifies a diff issue's subject granularity on demand, resolved from
   * its node's `nodeKind` via the target's classifier. Satisfies the
   * {@link import('@internal/framework-components/control').SchemaSubjectClassifierCapable}
   * capability that framework consumers spanning contract spaces (the
   * migration aggregate's unclaimed-elements sweep) detect via
   * `hasSchemaSubjectClassifier` and call instead of reading family/target
   * node vocabulary. Nothing is stamped on the issue or the node.
   */
  classifySubjectGranularity(issue: SchemaDiffIssue): DiffSubjectGranularity | undefined;

  /**
   * Classifies a diff issue's subject storage `entityKind` on demand,
   * resolved from its node's `nodeKind` via the target's classifier —
   * sibling of `classifySubjectGranularity` above, part of the same
   * {@link import('@internal/framework-components/control').SchemaSubjectClassifierCapable}
   * capability. Nothing is stamped on the issue or the node.
   */
  classifyEntityKind(issue: SchemaDiffIssue): string | undefined;

  introspect(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly contract?: unknown;
  }): Promise<SqlSchemaIRNode>;

  inferPslContract(
    schemaIR: SqlSchemaIRNode,
    options?: PslContractInferOptions,
  ): Promise<PslDocumentAst>;

  lowerAst(
    ast: AnyQueryAst | DdlNode,
    context: LowererContext<unknown>,
  ): Promise<SqlExecuteRequest>;

  /**
   * Inserts the initial signature row for `space` (upsert on `space`).
   * Delegates to the target control adapter's write SPI; see
   * `SqlControlAdapter.initSignature`.
   */
  initSignature(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly space: string;
    readonly destination: ContractSignatureDestination;
  }): Promise<void>;

  /**
   * Compare-and-swap advance of the signature row for `space`. Returns `true`
   * when the swap matched a row; see `SqlControlAdapter.updateSignature`.
   */
  updateSignature(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly space: string;
    readonly expectedFrom: string;
    readonly destination: ContractSignatureDestination;
  }): Promise<boolean>;

  /**
   * Removes each of `signatures` while it still holds the storage hash given, and never the Prisma contract space's, and returns those it removed. A migration runner calls it after the last signature it writes, under its signature lock and in that write's transaction. See `SqlControlAdapter.deleteSignature`.
   */
  removeLeftoverSignatures(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly signatures: readonly LeftoverSignature[];
  }): Promise<readonly LeftoverSignature[]>;

  /**
   * Records the database's policies without signing any space, as a run that changes only the policies does. See `SqlControlAdapter.recordDatabasePolicies`.
   */
  recordDatabasePolicies(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly policies: DatabasePolicies;
  }): Promise<void>;

  /**
   * Appends a ledger entry for `space`. When `entry.destinationContractJson` is present and the target's adapter descriptor declares a contract store, the contract is stored first, on the same driver, so a failed store leaves no ledger row. See `SqlControlAdapter.writeLedgerEntry`.
   */
  writeLedgerEntry(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly space: string;
    readonly entry: {
      readonly edgeId: string;
      readonly from: string;
      readonly to: string;
      readonly migrationName: string;
      readonly migrationHash: string;
      readonly operations: readonly unknown[];
      readonly destinationContractJson: unknown;
    };
  }): Promise<void>;

  toOperationPreview(operations: readonly MigrationPlanOperation[]): OperationPreview;

  storageNameOf(operation: MigrationPlanOperation): string;

  /** Present only when the target's adapter descriptor declares a contract store; see `ContractStoreCapable`. */
  readContract?(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly storageHash: string;
  }): Promise<unknown>;
}

export type SqlFamilyInstance = SqlControlFamilyInstance;

/** A composed extension pack's id, version and the JSON of its contract space, as the configuration-load checks read them. */
interface ComposedPackView {
  readonly id: string;
  readonly version: string;
  readonly contractSpace?: {
    readonly contractJson?: {
      readonly extensions?: Readonly<Record<string, unknown>>;
      readonly storage?: {
        readonly namespaces?: Readonly<Record<string, unknown>>;
      };
    };
  };
}

/**
 * Builds a map from each extension id to the set of extension ids it
 * transitively depends on. Uses the same declared-dependency data that
 * `buildExtensionLoadOrder` in control-stack uses.
 */
function buildTransitiveDependsOnMap(
  extensions: readonly ComposedPackView[],
): Map<string, Set<string>> {
  const directDeps = new Map<string, readonly string[]>();
  for (const ext of extensions) {
    const packs = ext.contractSpace?.contractJson?.extensions;
    const deps = packs !== null && typeof packs === 'object' ? Object.keys(packs) : [];
    directDeps.set(ext.id, deps);
  }

  const result = new Map<string, Set<string>>();
  const resolve = (id: string, visiting: Set<string>): Set<string> => {
    const cached = result.get(id);
    if (cached !== undefined) return cached;
    const set = new Set<string>();
    result.set(id, set);
    for (const depId of directDeps.get(id) ?? []) {
      set.add(depId);
      if (!visiting.has(depId)) {
        visiting.add(depId);
        for (const transitive of resolve(depId, visiting)) {
          set.add(transitive);
        }
        visiting.delete(depId);
      }
    }
    return set;
  };

  for (const ext of extensions) {
    resolve(ext.id, new Set([ext.id]));
  }
  return result;
}

/**
 * Asserts that no cross-space FK in any extension points against the
 * dependency direction.
 *
 * A cross-space FK (target.spaceId present) from extension A pointing at
 * space B is a violation when B depends on A (directly or transitively),
 * because that means A is pointing "upward" against the dependency arrows
 * established by the extension load order.
 *
 * Throws with a diagnostic naming the violating extension (source), the
 * target space, and the direction violation.
 */
function isObjectRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

export function assertNoCrossSpaceFkReverseReferences(
  extensions: readonly ComposedPackView[],
): void {
  const dependsOnMap = buildTransitiveDependsOnMap(extensions);

  for (const ext of extensions) {
    const namespaces = ext.contractSpace?.contractJson?.storage?.namespaces;
    if (!isObjectRecord(namespaces)) continue;
    for (const ns of Object.values(namespaces)) {
      if (!isObjectRecord(ns)) continue;
      const entries = ns['entries'];
      if (!isObjectRecord(entries)) continue;
      for (const slot of Object.values(entries)) {
        if (!isObjectRecord(slot)) continue;
        for (const table of Object.values(slot)) {
          if (!isObjectRecord(table)) continue;
          const foreignKeys = table['foreignKeys'];
          if (!Array.isArray(foreignKeys)) continue;
          for (const fk of foreignKeys) {
            if (!isObjectRecord(fk)) continue;
            const target = fk['target'];
            if (!isObjectRecord(target)) continue;
            if (target['spaceId'] === undefined) continue;
            const targetSpaceId = target['spaceId'];
            if (typeof targetSpaceId !== 'string') continue;
            // Check if targetSpaceId depends on ext.id (directly or transitively)
            const targetDeps = dependsOnMap.get(targetSpaceId);
            if (targetDeps?.has(ext.id)) {
              throw sqlFamilyError(
                'CONTRACT.FOREIGN_KEY_INVALID',
                `Cross-space FK reverse-reference detected: extension "${ext.id}" has a cross-space FK targeting space "${targetSpaceId}", but "${targetSpaceId}" depends on "${ext.id}". Cross-space FKs must follow the dependency direction (a space can only reference spaces it depends on, not spaces that depend on it).`,
                {
                  why: 'The foreign key points against the contract-space dependency direction.',
                  fix: 'Move the foreign key to the depending space, or restructure the extension dependencies so the referencing space depends on the referenced one.',
                  meta: { extensionId: ext.id, targetSpaceId },
                },
              );
            }
          }
        }
      }
    }
  }
}

/** The discriminators of the composed entity types whose names are unique across namespaces. */
function entityKindsNamedOnce(entityTypes: AuthoringEntityTypeNamespace): readonly string[] {
  return Object.values(entityTypes).flatMap((value) => {
    if (!isAuthoringEntityTypeDescriptor(value)) return entityKindsNamedOnce(value);
    return requiresNameUniqueAcrossNamespaces(value.output) ? [value.discriminator] : [];
  });
}

/**
 * Refuses a pack whose contract declares an entity of a kind whose name is unique across the database's namespaces, such as a Postgres extension: the application declares each one in its own contract. Stops at the first such declaration.
 */
export function refusePackDeclarationsOfDatabaseWideEntities(
  extensions: readonly ComposedPackView[],
  entityTypes: AuthoringEntityTypeNamespace,
): void {
  const kinds = entityKindsNamedOnce(entityTypes);
  for (const ext of extensions) {
    const namespaces = ext.contractSpace?.contractJson?.storage?.namespaces;
    if (!isObjectRecord(namespaces)) continue;
    for (const [namespaceId, ns] of Object.entries(namespaces)) {
      if (!isObjectRecord(ns) || !isObjectRecord(ns['entries'])) continue;
      for (const kind of kinds) {
        const declared = ns['entries'][kind];
        if (!isObjectRecord(declared)) continue;
        const [name] = Object.keys(declared);
        if (name === undefined) continue;
        throw sqlFamilyError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `The extension package "${ext.id}" (version ${ext.version}) in your extensions list declares the database ${kind} "${name}" in its contract, but Prisma expects your contract to declare each database ${kind} and an extension package to declare none. Upgrade the package that provides "${ext.id}" to a version that does not declare it, such as the one released with your prisma version, and add \`namespace unbound { ${kind} ${name} {} }\` to your contract, which keeps the ${kind} wherever the search path finds it, as the package did, or \`${kind} ${name} {}\` to put it in your default namespace.`,
          { meta: { entityKind: kind, entityName: name, packId: ext.id, namespaceId } },
        );
      }
    }
  }
}

export function createSqlFamilyInstance<TTargetId extends string>(
  stack: ControlStack<'sql', TTargetId>,
): SqlFamilyInstance {
  enforceSqlDataTypeInvariants(stack.declaredDataTypes, stack.codecDescriptors);
  if (!stack.adapter) {
    throw new InvariantError('SQL family requires an adapter descriptor in ControlStack');
  }

  const target = blindCast<
    TargetDescriptor<'sql', TTargetId>,
    'ControlStack is parameterized by this SQL target id'
  >(stack.target);
  const adapter = blindCast<
    SqlControlAdapterDescriptor<TTargetId>,
    'adapter descriptor comes from the same SQL control stack target id'
  >(stack.adapter);
  const extensions = blindCast<
    readonly SqlControlExtensionDescriptor<TTargetId>[],
    'extension descriptors come from the same SQL control stack target id'
  >(stack.extensions);

  // Descriptor self-consistency check.
  // Each extension that exposes a `contractSpace` must publish a
  // `headRef.hash` that matches the canonical hash recomputed from its
  // `contractJson`. A stale value would silently corrupt every downstream
  // boundary that trusts `headRef.hash` as the canonical identity (drift
  // detection, on-disk artefact emission, runner signature writes). Failing
  // fast at descriptor-load time turns "extension author shipped an
  // inconsistent descriptor" into an explicit, actionable error
  // (`MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH`) rather than a confusing
  // mismatch surfacing several layers downstream.
  for (const extension of extensions) {
    if (extension.contractSpace) {
      const { contractJson, headRef } = extension.contractSpace;
      assertDescriptorSelfConsistency({
        extensionId: extension.id,
        contractJson,
        headRefHash: headRef.hash,
        normalizeStorage: normalizeSqlStorage,
      });
    }
  }

  assertNoCrossSpaceFkReverseReferences(extensions);
  refusePackDeclarationsOfDatabaseWideEntities(
    extensions,
    stack.authoringContributions.entityTypes,
  );
  settleSqlQueryOperations(
    {
      target: blindCast<
        SqlControlTargetDescriptor<TTargetId, unknown>,
        'reading the optional target-descriptor queryOperations hook'
      >(target),
      adapter,
      extensions,
    },
    stack.codecDescriptors,
  );

  const { codecTypeImports, extensionIds } = stack;

  // Lazily construct the control adapter on first use, then memoize it.
  // Merely building a family instance must not instantiate the adapter —
  // that would change the load/instantiate semantics of the whole stack
  // wherever a family is created (every CLI command, emit, verify, …), not
  // just the migration paths that actually need it. Memoizing also avoids
  // the previous per-operation re-instantiation (a fresh adapter on every
  // call). Family-instance methods accept `SqlControlDriverInstance<string>`
  // (the family API isn't generic on the target id); the adapter
  // descriptor's `create` returns the concrete `SqlControlAdapter<TTargetId>`,
  // widened to `string` to match the family-level driver type without a
  // per-method probe.
  let controlAdapter: SqlControlAdapter<string> | undefined;
  const getControlAdapter = (): SqlControlAdapter<string> =>
    (controlAdapter ??= adapter.create(stack));
  const contractStore = blindCast<
    SqlContractStore<string> | undefined,
    'the adapter descriptor contract store works on the same adapter and driver as getControlAdapter, widened to string'
  >(adapter.contractStore);

  const targetSerializer = blindCast<
    {
      contractSerializer?: {
        deserializeContract(json: unknown): Contract<SqlStorage>;
        serializeContract(contract: Contract<SqlStorage>): JsonObject;
      };
    },
    'target descriptors may expose the optional SQL contractSerializer hook; absent hooks are handled below'
  >(target).contractSerializer;
  // Database→PSL inference is target logic (it owns the dialect type/default
  // maps and walks its own schema tree), so it is read off the descriptor like
  // `contractSerializer`. Absent for targets without `contract infer` (Mongo).
  const targetInferPslContract = blindCast<
    SqlControlTargetDescriptor<TTargetId, unknown>,
    'reading the optional target-descriptor inferPslContract hook'
  >(target).inferPslContract;
  // The stack parts `contract emit` reads a PSL document with, which `contract infer` and
  // `contract print` write one with.
  const pslBuildContext: SqlPslBuildContext = {
    authoringContributions: stack.authoringContributions,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    generatorFunctions: stack.generatorFunctions,
    componentIdsByGenerator: stack.controlMutationDefaults.componentIdsByGenerator,
  };
  // The hook that builds the PSL document of a contract is read off the descriptor the same way.
  // Absent for targets without `contract print`.
  const targetBuildPslContract = blindCast<
    SqlControlTargetDescriptor<TTargetId, unknown>,
    'reading the optional target-descriptor buildPslContract hook'
  >(target).buildPslContract;
  // The full-tree node diff the verify VERDICT derives from. Read lazily so
  // construction-only stub descriptors (schema-view tests) keep working; the
  // throw happens at verify time.
  const diffSchema = blindCast<
    { readonly diffSchema?: SqlSchemaDiffFn },
    'reading the target-descriptor diffSchema hook'
  >(target).diffSchema;
  // The target's check of the database's capabilities. Optional: a target that declares none of its
  // database's capabilities omits it.
  const targetDatabaseCapabilitiesNotProvided = blindCast<
    SqlControlTargetDescriptor<TTargetId, unknown>,
    'reading the optional target-descriptor databaseCapabilitiesNotProvided hook'
  >(target).databaseCapabilitiesNotProvided;
  // The target's nodeKind → granularity classifier, resolved on demand by the
  // verdict and by the instance's `classifySubjectGranularity` method below —
  // never stamped onto an issue. Read lazily for the same
  // construction-only-stub reason as `diffSchema`; the throw happens at call
  // time.
  const targetGranularityOf = blindCast<
    { readonly classifySubjectGranularity?: (nodeKind: string) => DiffSubjectGranularity },
    'reading the target-descriptor classifySubjectGranularity hook'
  >(target).classifySubjectGranularity;
  // The target's nodeKind → storage entityKind classifier — sibling of
  // `targetGranularityOf` above, read the same lazy way for the same
  // construction-only-stub reason.
  const targetEntityKindOf = blindCast<
    { readonly classifyEntityKind?: (nodeKind: string) => string | undefined },
    'reading the target-descriptor classifyEntityKind hook'
  >(target).classifyEntityKind;
  // Read lazily, like `diffSchema`: construction-only stub descriptors omit it, and the throw
  // happens at call time.
  const targetAccessChangesOf = blindCast<
    {
      readonly accessChangesOf?: SqlControlTargetDescriptor<TTargetId, unknown>['accessChangesOf'];
    },
    'the stack target is this SQL target descriptor, whose accessChangesOf a construction-only stub may omit'
  >(target).accessChangesOf;
  // Read lazily, like `accessChangesOf`: construction-only stub descriptors omit it.
  const targetReadOperations = blindCast<
    { readonly readOperations?: SqlOperationsReader<unknown> },
    'the stack target is this SQL target descriptor, whose readOperations a construction-only stub may omit'
  >(target).readOperations;
  const readOperations = (
    operations: readonly MigrationPlanOperation[],
  ): readonly MigrationPlanOperation[] => {
    if (targetReadOperations === undefined) {
      throw missingDescriptorOperationError(target.targetId, 'readOperations');
    }
    return targetReadOperations(operations);
  };
  // `contract infer` needs each extension pack's already-assembled contract,
  // carried as-is (no merging — that is the contract-spaces machinery's
  // concern), paired with the `spaceId` its descriptor was registered under
  // (neither the contract JSON nor `ContractSpace` self-declares it), so the
  // target hook can omit elements those contracts describe and qualify a
  // cross-space relation with the owning pack's space id.
  const describedContracts: readonly SqlDescribedContractSpace[] = extensions.flatMap(
    (extension) =>
      extension.contractSpace
        ? [{ spaceId: extension.id, contract: extension.contractSpace.contractJson }]
        : [],
  );
  const contractSerializer = targetSerializer ?? new SqlContractSerializer();
  const loadContract = (json: unknown): Contract<SqlStorage> => {
    const contract = contractSerializer.deserializeContract(json);
    assertContractMatchesStack(contract, stack);
    return contract;
  };
  /** A contract Prisma built in memory is validated again from what it prints; anything else is a stored document, read through its format version. */
  const loadContractOrDocument = (contractOrJson: unknown): Contract<SqlStorage> =>
    loadContract(
      isContractBuiltInMemory(contractOrJson)
        ? contractSerializer.serializeContract(
            blindCast<
              Contract<SqlStorage>,
              'isContractBuiltInMemory accepted it as a contract Prisma built'
            >(contractOrJson),
          )
        : contractOrJson,
    );

  const contractHashesOf = (contract: SpaceToSign['contract']): ContractSignatureHashes => {
    const storageHash = contract.storage.storageHash;
    const profileHash =
      'profileHash' in contract && typeof contract.profileHash === 'string'
        ? contract.profileHash
        : storageHash;
    return { storageHash, profileHash };
  };

  const signSpace = async (
    controlAdapter: SqlControlAdapter<string>,
    driver: SqlControlDriverInstance<string>,
    { space, contract, expected }: SpaceToSign,
  ): Promise<SpaceSignOutcome> => {
    const { storageHash, profileHash } = contractHashesOf(contract);
    const signed = { space, contract: { storageHash, profileHash } };

    const readHashes = async (): Promise<ContractSignatureHashes | null> => {
      const signature = await controlAdapter.readSignature(driver, space);
      return signature === null
        ? null
        : { storageHash: signature.storageHash, profileHash: signature.profileHash };
    };
    const existing = await readHashes();
    if (!sameContractSignatureHashes(existing, expected)) {
      return { ...signed, status: 'conflict', reason: 'storageHash', expected, found: existing };
    }
    if (existing === null) {
      await controlAdapter.insertSignature(driver, space, { storageHash, profileHash });
      return { ...signed, status: 'created' };
    }
    if (existing.storageHash === storageHash && existing.profileHash === profileHash) {
      return { ...signed, status: 'unchanged' };
    }
    const updated = await controlAdapter.updateSignature(driver, space, existing.storageHash, {
      storageHash,
      profileHash,
    });
    if (!updated) {
      return {
        ...signed,
        status: 'conflict',
        reason: 'storageHash',
        expected,
        found: await readHashes(),
      };
    }
    return { ...signed, status: 'updated', previous: existing };
  };

  const databasePoliciesConflict = async (
    controlAdapter: SqlControlAdapter<string>,
    driver: SqlControlDriverInstance<string>,
    checked: DatabasePolicies,
  ): Promise<SpaceSignOutcome | undefined> => {
    const comparison = compareDatabasePolicies(
      await controlAdapter.readDatabaseConfig(driver),
      checked,
    );
    if (comparison.kind === 'held') return undefined;
    return {
      space: APP_SPACE_ID,
      status: 'conflict',
      reason: 'databasePolicies',
      checked,
      comparison,
    };
  };

  const removeLeftoverSignatures = async (
    controlAdapter: SqlControlAdapter<string>,
    driver: SqlControlDriverInstance<string>,
    signatures: readonly LeftoverSignature[],
  ): Promise<readonly LeftoverSignature[]> => {
    const removed: LeftoverSignature[] = [];
    for (const signature of signatures) {
      if (isPrismaContractSpace(signature.space)) continue;
      if (await controlAdapter.deleteSignature(driver, signature.space, signature.storageHash)) {
        removed.push(signature);
      }
    }
    return removed;
  };

  const signSpaces = async (
    driver: SqlControlDriverInstance<string>,
    spaces: readonly SpaceToSign[],
    expectedDatabasePolicies: DatabasePolicies | undefined,
    leftoverSignatures: readonly LeftoverSignature[],
  ): Promise<SignSpacesResult> => {
    if (spaces.length === 0) {
      return { outcomes: [], removedSignatures: [] };
    }
    const controlAdapter = getControlAdapter();
    const writeSignatures = async (): Promise<SignSpacesResult> => {
      if (expectedDatabasePolicies !== undefined) {
        const conflict = await databasePoliciesConflict(
          controlAdapter,
          driver,
          expectedDatabasePolicies,
        );
        if (conflict !== undefined) return { outcomes: [conflict], removedSignatures: [] };
      }
      const outcomes: SpaceSignOutcome[] = [];
      for (const space of spaces) {
        outcomes.push(await signSpace(controlAdapter, driver, space));
      }
      const removedSignatures = outcomes.some((outcome) => outcome.status === 'conflict')
        ? []
        : await removeLeftoverSignatures(controlAdapter, driver, leftoverSignatures);
      return { outcomes, removedSignatures };
    };
    if (controlAdapter.holdSignatureLock === undefined) {
      return controlAdapter.withTransaction(driver, async () => {
        await controlAdapter.lockSignature(driver);
        return writeSignatures();
      });
    }
    return controlAdapter.holdSignatureLock(driver, () =>
      controlAdapter.withTransaction(driver, writeSignatures),
    );
  };

  return {
    familyId: 'sql',
    codecTypeImports,
    extensionIds,

    get signatureLocation(): string {
      return getControlAdapter().signatureLocation;
    },

    get databaseConfigLocation(): string {
      return getControlAdapter().databaseConfigLocation;
    },

    deserializeContract(contractJson: unknown): Contract {
      return loadContract(contractJson);
    },

    async verify(verifyOptions: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly contract: unknown;
      readonly expectedTargetId: string;
      readonly contractPath: string;
      readonly configPath?: string;
    }): Promise<VerifyDatabaseResult> {
      const {
        driver,
        contract: rawContract,
        expectedTargetId,
        contractPath,
        configPath,
      } = verifyOptions;
      const startTime = Date.now();

      const contract = loadContractOrDocument(rawContract);

      const contractStorageHash = contract.storage.storageHash;
      const contractProfileHash = contract.profileHash;
      const contractTarget = contract.target;

      const signature = await getControlAdapter().readSignature(driver, APP_SPACE_ID);

      let missingCodecs: readonly string[] | undefined;
      let codecCoverageSkipped = false;
      const supportedTypeIds = collectSupportedCodecTypeIds([adapter, target, ...extensions]);
      if (supportedTypeIds.length === 0) {
        codecCoverageSkipped = true;
      } else {
        const supportedSet = new Set(supportedTypeIds);
        const usedTypeIds = extractCodecTypeIdsFromContract(contract);
        const missing = usedTypeIds.filter((id) => !supportedSet.has(id));
        if (missing.length > 0) {
          missingCodecs = missing;
        }
      }

      if (!signature) {
        const totalTime = Date.now() - startTime;
        return createVerifyResult({
          ok: false,
          code: VERIFY_CODE_SIGNATURE_MISSING,
          summary: 'Contract signature missing',
          contractStorageHash,
          expectedTargetId,
          contractPath,
          totalTime,
          ...(contractProfileHash ? { contractProfileHash } : {}),
          ...(missingCodecs ? { missingCodecs } : {}),
          ...(codecCoverageSkipped ? { codecCoverageSkipped } : {}),
          ...(configPath ? { configPath } : {}),
        });
      }

      if (contractTarget !== expectedTargetId) {
        const totalTime = Date.now() - startTime;
        return createVerifyResult({
          ok: false,
          code: VERIFY_CODE_TARGET_MISMATCH,
          summary: 'Target mismatch',
          contractStorageHash,
          signature,
          expectedTargetId,
          actualTargetId: contractTarget,
          contractPath,
          totalTime,
          ...(contractProfileHash ? { contractProfileHash } : {}),
          ...(missingCodecs ? { missingCodecs } : {}),
          ...(codecCoverageSkipped ? { codecCoverageSkipped } : {}),
          ...(configPath ? { configPath } : {}),
        });
      }

      if (signature.storageHash !== contractStorageHash) {
        const totalTime = Date.now() - startTime;
        return createVerifyResult({
          ok: false,
          code: VERIFY_CODE_SIGNATURE_MISMATCH,
          summary: 'The database is signed with a different contract',
          contractStorageHash,
          signature,
          expectedTargetId,
          contractPath,
          totalTime,
          ...(contractProfileHash ? { contractProfileHash } : {}),
          ...(missingCodecs ? { missingCodecs } : {}),
          ...(codecCoverageSkipped ? { codecCoverageSkipped } : {}),
          ...(configPath ? { configPath } : {}),
        });
      }

      if (contractProfileHash && signature.profileHash !== contractProfileHash) {
        const totalTime = Date.now() - startTime;
        return createVerifyResult({
          ok: false,
          code: VERIFY_CODE_SIGNATURE_MISMATCH,
          summary: 'The database is signed for other capabilities',
          contractStorageHash,
          contractProfileHash,
          signature,
          expectedTargetId,
          contractPath,
          totalTime,
          ...(missingCodecs ? { missingCodecs } : {}),
          ...(codecCoverageSkipped ? { codecCoverageSkipped } : {}),
          ...(configPath ? { configPath } : {}),
        });
      }

      const totalTime = Date.now() - startTime;
      return createVerifyResult({
        ok: true,
        summary: 'Database matches contract',
        contractStorageHash,
        signature,
        expectedTargetId,
        contractPath,
        totalTime,
        ...(contractProfileHash ? { contractProfileHash } : {}),
        ...(missingCodecs ? { missingCodecs } : {}),
        ...(codecCoverageSkipped ? { codecCoverageSkipped } : {}),
        ...(configPath ? { configPath } : {}),
      });
    },

    verifySchema(options: {
      readonly contract: unknown;
      readonly schema: SqlSchemaIRNode;
      readonly strict: boolean;
      readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
    }): VerifyDatabaseSchemaResult {
      const contract = loadContractOrDocument(options.contract);
      if (!diffSchema) {
        throw missingDescriptorOperationError(target.targetId, 'diffSchema');
      }
      if (!targetGranularityOf) {
        throw missingDescriptorOperationError(target.targetId, 'classifySubjectGranularity');
      }
      // THE VERDICT: the target's full-tree node diff, graded by the
      // family's post-diff filters (strict gating + control-policy
      // disposition), plus the codec verifyType hook findings. The result
      // is issue-based — `ok` holds exactly when both issue lists are empty.
      return verifySqlSchemaByDiff({
        contract,
        schema: options.schema,
        strict: options.strict,
        frameworkComponents: options.frameworkComponents,
        diffSchema,
        granularityOf: targetGranularityOf,
        databaseCapabilitiesNotProvided: targetDatabaseCapabilitiesNotProvided,
        pslContext: pslBuildContext,
      });
    },

    /**
     * Classifies a diff issue's subject granularity on demand, by resolving
     * its node's `nodeKind` through the target's classifier — the
     * {@link import('@internal/framework-components/control').SchemaSubjectClassifierCapable}
     * capability. Framework consumers spanning contract spaces (the
     * migration aggregate's unclaimed-elements sweep) detect and call this
     * instead of reaching into the concrete schema-IR node, which they
     * cannot read; nothing is stamped on the issue or the node.
     */
    classifySubjectGranularity(issue: SchemaDiffIssue): DiffSubjectGranularity | undefined {
      if (!targetGranularityOf) {
        throw missingDescriptorOperationError(target.targetId, 'classifySubjectGranularity');
      }
      return classifyDiffSubjectGranularity(issue, targetGranularityOf);
    },
    /**
     * Classifies a diff issue's subject storage `entityKind` on demand, by
     * resolving its node's `nodeKind` through the target's classifier —
     * the sibling of `classifySubjectGranularity` above, and part of the
     * same {@link import('@internal/framework-components/control').SchemaSubjectClassifierCapable}
     * capability.
     */
    classifyEntityKind(issue: SchemaDiffIssue): string | undefined {
      if (!targetEntityKindOf) {
        throw missingDescriptorOperationError(target.targetId, 'classifyEntityKind');
      }
      return classifyDiffEntityKind(issue, targetEntityKindOf);
    },
    async signSpaces(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly spaces: readonly SpaceToSign[];
      readonly expectedDatabasePolicies?: DatabasePolicies;
      readonly leftoverSignatures?: readonly LeftoverSignature[];
    }): Promise<SignSpacesResult> {
      return signSpaces(
        options.driver,
        options.spaces,
        options.expectedDatabasePolicies,
        options.leftoverSignatures ?? [],
      );
    },
    async removeLeftoverSignatures(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly signatures: readonly LeftoverSignature[];
    }): Promise<readonly LeftoverSignature[]> {
      return removeLeftoverSignatures(getControlAdapter(), options.driver, options.signatures);
    },
    async readSignature(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly space: string;
    }): Promise<ContractSignatureRecord | null> {
      return getControlAdapter().readSignature(options.driver, options.space);
    },
    async readAllSignatures(options: {
      readonly driver: SqlControlDriverInstance<string>;
    }): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
      return getControlAdapter().readAllSignatures(options.driver);
    },
    async readDatabaseConfig(options: {
      readonly driver: SqlControlDriverInstance<string>;
    }): Promise<DatabaseConfigRecord> {
      return getControlAdapter().readDatabaseConfig(options.driver);
    },
    async recordDatabasePolicies(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly policies: DatabasePolicies;
    }): Promise<void> {
      await getControlAdapter().recordDatabasePolicies(options.driver, options.policies);
    },
    async readLedger(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly space?: string;
    }): Promise<readonly LedgerEntryRecord[]> {
      return getControlAdapter().readLedger(options.driver, options.space);
    },
    async initSignature(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly space: string;
      readonly destination: ContractSignatureDestination;
    }): Promise<void> {
      return getControlAdapter().initSignature(options.driver, options.space, options.destination);
    },
    async updateSignature(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly space: string;
      readonly expectedFrom: string;
      readonly destination: ContractSignatureDestination;
    }): Promise<boolean> {
      return getControlAdapter().updateSignature(
        options.driver,
        options.space,
        options.expectedFrom,
        options.destination,
      );
    },
    async writeLedgerEntry(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly space: string;
      readonly entry: {
        readonly edgeId: string;
        readonly from: string;
        readonly to: string;
        readonly migrationName: string;
        readonly migrationHash: string;
        readonly operations: readonly unknown[];
        readonly destinationContractJson: unknown;
      };
    }): Promise<void> {
      const { destinationContractJson, ...ledgerEntry } = options.entry;
      if (destinationContractJson !== undefined && contractStore !== undefined) {
        await contractStore.storeContract({
          adapter: getControlAdapter(),
          driver: options.driver,
          storageHash: ledgerEntry.to,
          contractJson: destinationContractJson,
        });
      }
      return getControlAdapter().writeLedgerEntry(options.driver, options.space, ledgerEntry);
    },
    async introspect(options: {
      readonly driver: SqlControlDriverInstance<string>;
      readonly contract?: unknown;
    }): Promise<SqlSchemaIRNode> {
      return getControlAdapter().introspect(options.driver, options.contract);
    },

    async inferPslContract(
      schemaIR: SqlSchemaIRNode,
      options?: PslContractInferOptions,
    ): Promise<PslDocumentAst> {
      if (!targetInferPslContract) {
        throw sqlFamilyError(
          'CONTRACT.INFER_UNSUPPORTED',
          `Target "${target.targetId}" does not support contract infer (no inferPslContract on its descriptor).`,
          {
            why: 'The target descriptor does not provide the inferPslContract hook, so a PSL contract cannot be inferred from the database schema.',
            fix: 'Use a target package that supports contract infer, or author the contract instead of inferring it.',
            meta: { targetId: target.targetId },
          },
        );
      }
      return targetInferPslContract(schemaIR, pslBuildContext, describedContracts, options);
    },

    buildPslContract(contract: Contract<SqlStorage>): PslContractDocument {
      if (!targetBuildPslContract) {
        throw sqlFamilyError(
          'CONTRACT.PRINT_UNSUPPORTED',
          `Target "${target.targetId}" does not support contract print (no buildPslContract on its descriptor).`,
          {
            why: 'The target descriptor does not provide the buildPslContract hook, so the contract cannot be printed as a Prisma 8 PSL file.',
            fix: 'Use a target whose descriptor provides buildPslContract, or write the Prisma 8 PSL file by hand.',
            meta: { targetId: target.targetId },
          },
        );
      }
      const viewOwner = componentWithViewAttribute([target, adapter, ...extensions]);
      const viewName =
        viewOwner === undefined
          ? undefined
          : Object.values(contract.storage.namespaces)
              .flatMap(({ entries }) => Object.keys(entries.view ?? {}))
              .at(0);
      if (viewOwner !== undefined && viewName !== undefined) {
        throw sqlFamilyError(
          'CONTRACT.PRINT_UNSUPPORTED',
          `contract print: the view "${viewName}" cannot be written in a Prisma schema of this project, because "@@view" is an attribute of "${viewOwner.id}" here.`,
          {
            why: 'A Prisma schema declares a database view with `@@view`. Where an extension, or the package of the database, has an attribute of that name, the schema is read with that one.',
            fix: 'Keep declaring the view in a TypeScript contract.',
            meta: { view: viewName, component: viewOwner.id },
          },
        );
      }
      return {
        document: targetBuildPslContract(contract, pslBuildContext),
        sourceSettings: ifDefined('defaultControlPolicy', contract.defaultControlPolicy),
      };
    },

    lowerAst(
      ast: AnyQueryAst | DdlNode,
      context: LowererContext<unknown>,
    ): Promise<SqlExecuteRequest> {
      return getControlAdapter().lowerToExecuteRequest(ast, context);
    },

    toOperationPreview(operations: readonly MigrationPlanOperation[]): OperationPreview {
      return sqlOperationsToPreview(readOperations(operations));
    },

    storageNameOf(operation: MigrationPlanOperation): string {
      const [read = operation] = readOperations([operation]);
      return storageNameOfOperation(read);
    },

    accessChangesOf(
      operations: readonly MigrationPlanOperation[],
    ): readonly MigrationAccessChange[] {
      if (targetAccessChangesOf === undefined) {
        throw missingDescriptorOperationError(target.targetId, 'accessChangesOf');
      }
      return targetAccessChangesOf(readOperations(operations));
    },

    toSchemaView(schema: SqlSchemaIRNode): CoreSchemaView {
      // Walk the schema-IR tree's own structure (root → namespaces → tables)
      // into one flat list of table nodes. A root that exposes a `namespaces`
      // record (Postgres) contributes each namespace's tables; a flat root
      // (SQLite) is its own single namespace. The single-schema common case
      // renders the same table-level view as today — no synthetic namespace
      // level.
      const root = blindCast<
        {
          readonly namespaces?: Readonly<
            Record<string, { readonly tables: Record<string, SqlTableIR> }>
          >;
          readonly tables?: Record<string, SqlTableIR>;
        },
        'structural read of the schema-IR tree own namespaces/tables records'
      >(schema);
      // A multi-namespace root qualifies every table's display name with its
      // namespace key, so same-named tables in different namespaces (e.g.
      // public.thing and auth.thing) render distinct ids and labels. The
      // single-namespace case (and a flat SQLite root) keeps today's bare
      // names. Synthesized constraint/index fallback names keep the bare table
      // name — that is the name the database derives them from.
      const namespaceEntries: ReadonlyArray<[string | undefined, Record<string, SqlTableIR>]> =
        root.namespaces !== undefined
          ? Object.entries(root.namespaces).map(
              ([namespaceKey, namespace]): [string, Record<string, SqlTableIR>] => [
                namespaceKey,
                namespace.tables,
              ],
            )
          : [[undefined, root.tables ?? {}]];
      const qualify = namespaceEntries.length > 1;
      const tableEntries: ReadonlyArray<[string, string, SqlTableIR]> = namespaceEntries.flatMap(
        ([namespaceKey, tables]) =>
          Object.entries(tables).map(([tableName, table]): [string, string, SqlTableIR] => [
            qualify && namespaceKey !== undefined ? `${namespaceKey}.${tableName}` : tableName,
            tableName,
            table,
          ]),
      );
      const tableNodes: readonly SchemaTreeNode[] = tableEntries.map(
        ([displayName, tableName, table]: [string, string, SqlTableIR]) => {
          const children: SchemaTreeNode[] = [];

          const columnNodes: SchemaTreeNode[] = [];
          for (const [columnName, column] of Object.entries(table.columns)) {
            const typeDisplay = column.typeText;
            const nullability = column.nullable ? 'nullable' : 'not nullable';
            columnNodes.push(
              new SchemaTreeNode({
                kind: 'field',
                id: `column-${displayName}-${columnName}`,
                labelParts: [
                  { text: columnName, role: 'name' },
                  { text: ': ' },
                  { text: typeDisplay },
                  { text: ' ' },
                  { text: `(${nullability})`, role: 'detail' },
                ],
                meta: {
                  typeText: column.typeText,
                  nullable: column.nullable,
                  ...ifDefined('default', column.default),
                },
              }),
            );
          }

          if (columnNodes.length > 0) {
            children.push(
              new SchemaTreeNode({
                kind: 'collection',
                id: `columns-${displayName}`,
                labelParts: [{ text: 'columns', role: 'keyword' }],
                children: columnNodes,
              }),
            );
          }

          if (table.primaryKey) {
            const pkColumns = table.primaryKey.columns.join(', ');
            children.push(
              new SchemaTreeNode({
                kind: 'index',
                id: `primary-key-${displayName}`,
                labelParts: [
                  { text: 'primary key', role: 'keyword' },
                  { text: ': ' },
                  { text: pkColumns, role: 'name' },
                ],
                meta: {
                  columns: table.primaryKey.columns,
                  ...(table.primaryKey.name ? { name: table.primaryKey.name } : {}),
                },
              }),
            );
          }

          for (const unique of table.uniques) {
            const name = unique.name ?? `${tableName}_${unique.columns.join('_')}_unique`;
            children.push(
              new SchemaTreeNode({
                kind: 'index',
                id: `unique-${displayName}-${name}`,
                labelParts: [
                  { text: 'unique', role: 'keyword' },
                  { text: ' ' },
                  { text: name, role: 'name' },
                ],
                meta: {
                  columns: unique.columns,
                  unique: true,
                },
              }),
            );
          }

          for (const index of table.indexes) {
            const name = index.name;
            children.push(
              new SchemaTreeNode({
                kind: 'index',
                id: `index-${displayName}-${name}`,
                labelParts: [
                  { text: index.unique ? 'unique index' : 'index', role: 'keyword' },
                  { text: ' ' },
                  { text: name, role: 'name' },
                ],
                meta: {
                  columns: index.columns,
                  unique: index.unique,
                },
              }),
            );
          }

          const tableMeta: Record<string, unknown> = {};
          if (table.primaryKey) {
            tableMeta['primaryKey'] = table.primaryKey.columns;
            if (table.primaryKey.name) {
              tableMeta['primaryKeyName'] = table.primaryKey.name;
            }
          }
          if (table.foreignKeys.length > 0) {
            tableMeta['foreignKeys'] = table.foreignKeys.map((fk) => ({
              columns: fk.columns,
              referencedTable: fk.referencedTable,
              referencedColumns: fk.referencedColumns,
              ...(fk.name ? { name: fk.name } : {}),
            }));
          }

          return new SchemaTreeNode({
            kind: 'entity',
            id: `table-${displayName}`,
            labelParts: [
              { text: 'table', role: 'keyword' },
              { text: ' ' },
              { text: displayName, role: 'name' },
            ],
            ...(Object.keys(tableMeta).length > 0 ? { meta: tableMeta } : {}),
            ...(children.length > 0 ? { children } : {}),
          });
        },
      );

      return {
        root: new SchemaTreeNode({
          kind: 'root',
          id: 'sql-schema',
          labelParts: [{ text: 'database', role: 'title' }],
          ...(tableNodes.length > 0 ? { children: tableNodes } : {}),
        }),
      };
    },

    ...(contractStore === undefined
      ? {}
      : {
          readContract(options: {
            readonly driver: SqlControlDriverInstance<string>;
            readonly storageHash: string;
          }): Promise<unknown> {
            return contractStore.readContract({
              adapter: getControlAdapter(),
              driver: options.driver,
              storageHash: options.storageHash,
            });
          },
        }),
  };
}
