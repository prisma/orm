import type { Contract, ContractFieldType, ScalarFieldType } from '@internal/contract/types';
import type {
  AnyCodecDescriptor,
  CodecDescriptor,
  CodecRef,
} from '@internal/framework-components/codec';
import type {
  ComponentDescriptor,
  ComponentMetadata,
} from '@internal/framework-components/components';
import {
  assertAggregateOverloadsDoNotClash,
  checkContractComponentRequirements,
} from '@internal/framework-components/components';
import {
  createExecutionStack,
  type RuntimeAdapterDescriptor,
  type RuntimeAdapterInstance,
  type RuntimeDriverDescriptor,
  type RuntimeDriverInstance,
  type RuntimeExtensionDescriptor,
  type RuntimeExtensionInstance,
  type RuntimeTargetDescriptor,
  type RuntimeTargetInstance,
} from '@internal/framework-components/execution';
import {
  applyMutationDefaults,
  assertMutationDefaultGeneratorsAvailable,
  collectMutationDefaultGenerators,
  type MutationDefaultGeneratorContributor,
  runtimeError,
} from '@internal/framework-components/runtime';
import { canonicalizeJson } from '@internal/framework-components/utils';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  assertExtensionAggregatesBesideQueryOperations,
  type ContributedName,
  createSqlOperationRegistry,
  type SqlOperationDescriptors,
} from '@internal/sql-operations';
import { buildSqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import type {
  Adapter,
  AnyQueryAst,
  ContractCodecRegistry,
  LoweredStatement,
  SqlDriver,
} from '@internal/sql-relational-core/ast';
import { buildCodecDescriptorRegistry } from '@internal/sql-relational-core/codec-descriptor-registry';
import type { CollectionMethodContribution } from '@internal/sql-relational-core/collection-methods';
import type { RawCodecInferer } from '@internal/sql-relational-core/expression';
import type {
  CodecDescriptorRegistry,
  ExecutionContext,
} from '@internal/sql-relational-core/query-lane-context';
import { blindCast } from '@internal/utils/casts';
import { createAstCodecResolver } from './codecs/ast-codec-resolver';

/**
 * Runtime parameterized codec descriptor.
 *
 * The unified `CodecDescriptor<P>` shape applied to parameterized codecs — `paramsSchema: StandardSchemaV1<P>` for JSON-boundary validation, `factory: (P) => (CodecInstanceContext) => Codec` for the curried higher-order codec. The factory is called once per distinct `(codecId, typeParams)` of the contract columns; per-instance state lives in the closure.
 *
 * Codec-registry-unification spec § Decision.
 */
export type RuntimeParameterizedCodecDescriptor<P = Record<string, unknown>> =
  CodecDescriptor<P> & {
    readonly paramsSchema: NonNullable<CodecDescriptor<P>['paramsSchema']>;
  };

/**
 * Contributor protocol for SQL components (target, adapter, extension pack). The unified `codecs:` slot returns the full {@link CodecDescriptor} list — non-parameterized and parameterized descriptors live side-by-side in the same array. The framework dispatches every codec id through the unified descriptor map without branching on parameterization.
 */
export interface SqlStaticContributions
  extends Pick<MutationDefaultGeneratorContributor, 'mutationDefaultGenerators'> {
  readonly codecs: () => ReadonlyArray<AnyCodecDescriptor>;
  readonly queryOperations?: () => SqlOperationDescriptors;
  readonly collectionMethods?: () => ReadonlyArray<CollectionMethodContribution>;
}

export interface SqlRuntimeTargetDescriptor<
  TTargetId extends string = string,
  TTargetInstance extends RuntimeTargetInstance<'sql', TTargetId> = RuntimeTargetInstance<
    'sql',
    TTargetId
  >,
> extends RuntimeTargetDescriptor<'sql', TTargetId, TTargetInstance>,
    SqlStaticContributions {}

export interface SqlRuntimeAdapterDescriptor<
  TTargetId extends string = string,
  TAdapterInstance extends RuntimeAdapterInstance<
    'sql',
    TTargetId
  > = SqlRuntimeAdapterInstance<TTargetId>,
> extends RuntimeAdapterDescriptor<'sql', TTargetId, TAdapterInstance>,
    SqlStaticContributions {
  /**
   * Codec inferer used by `fns.raw` to look up the codec id for a bare-literal interpolation. Required on every SQL adapter descriptor — the facade reads it off the descriptor at client-construction time without instantiating the runtime adapter.
   */
  readonly rawCodecInferer: RawCodecInferer;
}

export interface SqlRuntimeExtensionDescriptor<TTargetId extends string = string>
  extends RuntimeExtensionDescriptor<'sql', TTargetId, SqlRuntimeExtensionInstance<TTargetId>>,
    SqlStaticContributions {
  create(): SqlRuntimeExtensionInstance<TTargetId>;
}

export interface SqlExecutionStack<TTargetId extends string = string> {
  readonly target: SqlRuntimeTargetDescriptor<TTargetId>;
  readonly adapter: SqlRuntimeAdapterDescriptor<TTargetId>;
  readonly extensions: readonly SqlRuntimeExtensionDescriptor<TTargetId>[];
}

export type SqlExecutionStackWithDriver<TTargetId extends string = string> =
  SqlExecutionStack<TTargetId> & {
    readonly driver: RuntimeDriverDescriptor<
      'sql',
      TTargetId,
      unknown,
      SqlRuntimeDriverInstance<TTargetId>
    >;
  };

export interface SqlRuntimeExtensionInstance<TTargetId extends string>
  extends RuntimeExtensionInstance<'sql', TTargetId> {}

export type SqlRuntimeAdapterInstance<TTargetId extends string = string> = RuntimeAdapterInstance<
  'sql',
  TTargetId
> &
  Adapter<AnyQueryAst, Contract<SqlStorage>, LoweredStatement>;

/**
 * NOTE: Binding type is intentionally erased to unknown at this shared runtime layer. Target clients (for example `postgres()`) validate and construct the concrete binding before calling `driver.connect(binding)`, which keeps runtime behavior safe today. A future follow-up can preserve TBinding through stack/context generics end-to-end.
 */
export type SqlRuntimeDriverInstance<TTargetId extends string = string> = RuntimeDriverInstance<
  'sql',
  TTargetId
> &
  SqlDriver<unknown>;

interface SqlExecutionStackOptions<TTargetId extends string> {
  readonly target: SqlRuntimeTargetDescriptor<TTargetId>;
  readonly adapter: SqlRuntimeAdapterDescriptor<TTargetId>;
  readonly extensions?: readonly SqlRuntimeExtensionDescriptor<TTargetId>[] | undefined;
}

/** Builds the stack a client connects with when given a driver, and the stack that builds the query surface and `toSql` without one. */
export function createSqlExecutionStack<TTargetId extends string>(
  options: SqlExecutionStackOptions<TTargetId> & {
    readonly driver: SqlExecutionStackWithDriver<TTargetId>['driver'];
  },
): SqlExecutionStackWithDriver<TTargetId>;
export function createSqlExecutionStack<TTargetId extends string>(
  options: SqlExecutionStackOptions<TTargetId>,
): SqlExecutionStack<TTargetId>;
export function createSqlExecutionStack<TTargetId extends string>(
  options: SqlExecutionStackOptions<TTargetId> & {
    readonly driver?: SqlExecutionStackWithDriver<TTargetId>['driver'];
  },
): SqlExecutionStack<TTargetId> | SqlExecutionStackWithDriver<TTargetId> {
  const stack = createExecutionStack({
    target: options.target,
    adapter: options.adapter,
    driver: options.driver,
    extensions: options.extensions,
  });
  const { driver } = stack;
  return driver === undefined ? stack : { ...stack, driver };
}

export type { ExecutionContext };

export function assertExecutionStackContractRequirements(
  contract: Contract<SqlStorage>,
  stack: SqlExecutionStack,
): void {
  const providedComponentIds = new Set<string>([
    stack.target.id,
    stack.adapter.id,
    ...stack.extensions.map((pack) => pack.id),
  ]);

  const result = checkContractComponentRequirements({
    contract,
    expectedTargetFamily: 'sql',
    expectedTargetId: stack.target.targetId,
    providedComponentIds,
  });

  if (result.familyMismatch) {
    throw runtimeError(
      'RUNTIME.CONTRACT_FAMILY_MISMATCH',
      `Contract target family '${result.familyMismatch.actual}' does not match runtime family '${result.familyMismatch.expected}'.`,
      {
        actual: result.familyMismatch.actual,
        expected: result.familyMismatch.expected,
      },
    );
  }

  if (result.targetMismatch) {
    throw runtimeError(
      'RUNTIME.CONTRACT_TARGET_MISMATCH',
      `Contract target '${result.targetMismatch.actual}' does not match runtime target descriptor '${result.targetMismatch.expected}'.`,
      {
        actual: result.targetMismatch.actual,
        expected: result.targetMismatch.expected,
      },
    );
  }

  if (result.missingExtensionPackIds.length > 0) {
    const packIds = result.missingExtensionPackIds;
    const packList = packIds.map((id) => `'${id}'`).join(', ');
    throw runtimeError(
      'RUNTIME.MISSING_EXTENSION_PACK',
      `Contract requires extension pack(s) ${packList}, but runtime descriptors do not provide matching component(s).`,
      { packIds },
    );
  }
}

function validateTypeParams(
  typeParams: Record<string, unknown>,
  descriptor: RuntimeParameterizedCodecDescriptor,
  context:
    | { readonly tableName: string; readonly columnName: string }
    | { readonly model: string; readonly field: string },
): Record<string, unknown> {
  const result = descriptor.paramsSchema['~standard'].validate(typeParams);
  if (result instanceof Promise) {
    throw runtimeError(
      'RUNTIME.TYPE_PARAMS_INVALID',
      `paramsSchema for codec '${descriptor.codecId}' returned a Promise; runtime validation requires a synchronous Standard Schema validator.`,
      { ...context, codecId: descriptor.codecId, typeParams },
    );
  }
  if (result.issues) {
    const messages = result.issues.map((issue) => issue.message).join('; ');
    throw runtimeError(
      'RUNTIME.TYPE_PARAMS_INVALID',
      `Invalid typeParams for ${'model' in context ? `field '${context.model}.${context.field}'` : `column '${context.tableName}.${context.columnName}'`} (codecId: ${descriptor.codecId}): ${messages}`,
      { ...context, codecId: descriptor.codecId, typeParams },
    );
  }
  return blindCast<
    Record<string, unknown>,
    'a codec paramsSchema validates an object of type params'
  >(result.value);
}

/**
 * Collect every {@link CodecDescriptor} contributed by the SQL stack and partition into "parameterized" vs "non-parameterized" via the descriptor's own {@link CodecDescriptorImpl.isParameterized} getter: a descriptor is parameterized when it has a `paramsSchema`.
 *
 * The unified descriptor list collapses the legacy split (a separate slot used to register parameterized codecs) — every codec id resolves through the same map (codec-registry-unification spec § Decision).
 */
function collectCodecDescriptors(contributors: ReadonlyArray<SqlStaticContributions>): {
  readonly all: ReadonlyArray<AnyCodecDescriptor>;
  readonly parameterized: Map<string, RuntimeParameterizedCodecDescriptor>;
} {
  const all: AnyCodecDescriptor[] = [];
  const parameterized = new Map<string, RuntimeParameterizedCodecDescriptor>();
  const seen = new Set<string>();

  for (const contributor of contributors) {
    for (const descriptor of contributor.codecs()) {
      if (seen.has(descriptor.codecId)) {
        throw runtimeError(
          'RUNTIME.DUPLICATE_CODEC',
          `Duplicate codec descriptor for codecId '${descriptor.codecId}'.`,
          { codecId: descriptor.codecId },
        );
      }
      seen.add(descriptor.codecId);
      all.push(descriptor);

      if (descriptor.isParameterized) {
        parameterized.set(
          descriptor.codecId,
          blindCast<
            RuntimeParameterizedCodecDescriptor,
            "widens the descriptor's own params type to the runtime alias; each consumer narrows per codec id, and the descriptor's paramsSchema validates params before its factory runs"
          >(descriptor),
        );
      }
    }
  }

  return { all, parameterized };
}

/**
 * Flatten every aggregate descriptor the SQL stack contributes. Shape validation, single-ownership of each `(operation, input)` pair, and trait-overlap resolution all happen inside {@link buildSqlAggregateDescriptorRegistry}, so contributions reach it unchecked and fail there — at composition, never mid-query.
 */
function collectAggregateDescriptorContributions(
  contributors: ReadonlyArray<ComponentMetadata>,
): ReadonlyArray<unknown> {
  return contributors.flatMap((contributor) => contributor.types?.aggregateDescriptors ?? []);
}

function scalarTypesOf(type: ContractFieldType): readonly ScalarFieldType[] {
  if (type.kind === 'scalar') return [type];
  if (type.kind === 'union') return type.members.flatMap((member) => scalarTypesOf(member));
  return [];
}

/** The type parameters of each model field, which reach only the types the client exposes, are checked against the codec's parameter schema as a column's are. */
function validateFieldTypeParams(
  contract: Contract<SqlStorage>,
  codecDescriptors: Map<string, RuntimeParameterizedCodecDescriptor>,
): void {
  for (const namespace of Object.values(contract.domain.namespaces)) {
    for (const [model, { fields }] of Object.entries(namespace.models)) {
      for (const [field, { type }] of Object.entries(fields)) {
        for (const scalar of scalarTypesOf(type)) {
          const descriptor = codecDescriptors.get(scalar.codecId);
          if (scalar.typeParams && descriptor) {
            validateTypeParams(scalar.typeParams, descriptor, { model, field });
          }
        }
      }
    }
  }
}

function validateColumnTypeParams(
  storage: SqlStorage,
  codecDescriptors: Map<string, RuntimeParameterizedCodecDescriptor>,
): void {
  for (const ns of Object.values(storage.namespaces)) {
    for (const [tableName, table] of Object.entries(ns.entries.table ?? {})) {
      for (const [columnName, column] of Object.entries(table.columns)) {
        if (column.typeParams) {
          const descriptor = codecDescriptors.get(column.codecId);
          if (descriptor) {
            validateTypeParams(column.typeParams, descriptor, { tableName, columnName });
          }
        }
      }
    }
  }
}

/**
 * Build-time contract-integrity check: every `(table, column)` resolves to a {@link CodecRef} whose `codecId` is registered and whose `typeParams` presence matches the descriptor's `isParameterized` flag.
 *
 * Surfaces three classes of malformed contract that AST-bound codec resolution would otherwise mask silently:
 *
 * - column references a codecId no contributor registered → `RUNTIME.CODEC_DESCRIPTOR_MISSING`.
 * - parameterized codec, no `typeParams` (legacy "tolerate refs without params" shape) → `RUNTIME.CODEC_PARAMETERIZATION_MISMATCH`.
 * - non-parameterized codec, `typeParams` supplied → `RUNTIME.CODEC_PARAMETERIZATION_MISMATCH`.
 *
 * Runs unconditionally from `createExecutionContext` so contract bugs fail fast at construction time instead of silently skipping affected columns in the codec registry's pre-population walk.
 */
function assertColumnCodecIntegrity(
  storage: SqlStorage,
  codecDescriptors: CodecDescriptorRegistry,
): void {
  for (const [namespaceId, ns] of Object.entries(storage.namespaces)) {
    for (const [tableName, table] of Object.entries(ns.entries.table ?? {})) {
      for (const columnName of Object.keys(table.columns)) {
        const ref = codecDescriptors.codecRefForColumn(namespaceId, tableName, columnName);
        if (!ref) continue;

        const descriptor = codecDescriptors.descriptorFor(ref.codecId);
        if (!descriptor) {
          throw runtimeError(
            'RUNTIME.CODEC_DESCRIPTOR_MISSING',
            `Column '${tableName}.${columnName}' references codec '${ref.codecId}' but no contributor registered a codec descriptor for that codecId. Add the extension pack that owns the codec to the runtime stack.`,
            { table: tableName, column: columnName, codecId: ref.codecId },
          );
        }

        const paramsSchema = descriptor.paramsSchema;
        if (paramsSchema !== undefined && ref.typeParams === undefined) {
          // Some parameterized codecs declare every paramsSchema field as optional
          // (e.g. `pg/timestamptz-temporal@1` precision). Defer to the descriptor's own
          // schema rather than rejecting purely on structural absence: probe the
          // schema with an empty params object and only fail when the schema
          // rejects it (i.e. at least one field is required).
          const probe = paramsSchema['~standard'].validate({});
          if (probe instanceof Promise) {
            // Swallow the probe Promise's rejection so Node doesn't warn about an
            // unhandled rejection once we throw synchronously below.
            probe.catch(() => {});
            throw runtimeError(
              'RUNTIME.TYPE_PARAMS_INVALID',
              `Column '${tableName}.${columnName}' uses parameterized codec '${ref.codecId}' whose paramsSchema returned a Promise; paramsSchema must be a synchronous Standard Schema validator. Return a value/issues result directly instead of a Promise.`,
              { table: tableName, column: columnName, codecId: ref.codecId },
            );
          }
          const rejects = 'issues' in probe && !!probe.issues;
          if (rejects) {
            throw runtimeError(
              'RUNTIME.CODEC_PARAMETERIZATION_MISMATCH',
              `Column '${tableName}.${columnName}' uses parameterized codec '${ref.codecId}' but no typeParams are supplied. Provide typeParams on the column.`,
              {
                table: tableName,
                column: columnName,
                codecId: ref.codecId,
                expected: 'parameterized',
                actual: 'no typeParams',
              },
            );
          }
        }

        // An object-typed field's empty state is canonical at every boundary
        // that compares them: `typeParams: {}` and missing `typeParams` are
        // equivalent — both mean "no parameters were supplied". A
        // non-parameterized codec only conflicts with typeParams that carry
        // at least one key. The PSL interpreter emits `typeParams: {}` for
        // bare native-type aliases with no arguments; treating that as
        // a mismatch would reject every such alias against its codec.
        const refTypeParams = ref.typeParams;
        const refHasTypeParamKeys =
          refTypeParams !== undefined &&
          refTypeParams !== null &&
          typeof refTypeParams === 'object' &&
          !Array.isArray(refTypeParams) &&
          Object.keys(refTypeParams).length > 0;
        if (!descriptor.isParameterized && refHasTypeParamKeys) {
          throw runtimeError(
            'RUNTIME.CODEC_PARAMETERIZATION_MISMATCH',
            `Column '${tableName}.${columnName}' supplies typeParams to non-parameterized codec '${ref.codecId}'. Remove the typeParams or switch to a parameterized codec id.`,
            {
              table: tableName,
              column: columnName,
              codecId: ref.codecId,
              expected: 'non-parameterized',
              actual: 'has typeParams',
            },
          );
        }
      }
    }
  }
}

/**
 * Build a {@link ContractCodecRegistry} that resolves codecs exclusively through the `forCodecRef` content-keyed cache.
 *
 * One pre-population pass walks `storage.tables[].columns[]` to seed the resolver's per-ref instance context with the *aggregated* `usedAt` set for each canonical `(codecId, typeParams)` key. The same codec materialised through `forColumn` or `forCodecRef` is therefore one instance with one `SqlCodecInstanceContext` — stateful codecs reading `usedAt` see the full column set regardless of which surface the caller used.
 *
 * Per-key instance-name policy:
 *
 * - columns with `typeParams` use `<col:Table.column>` (the first column observed at that key; additional columns sharing the key extend `usedAt`).
 * - non-parameterized codec ids use `<codec:codecId>`, aggregating every column on that codec id into one `usedAt` set.
 * - ad-hoc refs the contract walk did not pre-populate (e.g. AST-supplied refs from deserialised migration ops) fall back to the canonical cache key `${codecId}:${canonicalizeJson(typeParams)}` — the only structurally honest identity for an ad-hoc ref, distinct per `(codecId, typeParams)`.
 *
 * Contract integrity is enforced upstream by {@link assertColumnCodecIntegrity}: every column must reference a registered `codecId` whose `descriptor.isParameterized` flag matches the presence of `typeParams` (via `codecRefForColumn`). The pre-population walk and `forColumn` therefore make no defensive checks — malformed columns fail fast at `createExecutionContext` construction with `RUNTIME.CODEC_DESCRIPTOR_MISSING` or `RUNTIME.CODEC_PARAMETERIZATION_MISMATCH` rather than being silently skipped here.
 *
 * `forColumn(ns, t, c)` is a thin delegate over `forCodecRef(codecRefForColumn(ns, t, c))`; encode/decode hot paths read the resolver directly via `forCodecRef`. The only `undefined` `forColumn` returns is the legitimate "no such column in the contract" case.
 */
function buildContractCodecRegistry(
  contract: Contract<SqlStorage>,
  codecDescriptors: CodecDescriptorRegistry,
): ContractCodecRegistry {
  const refKeyOf = (ref: CodecRef): string => `${ref.codecId}:${canonicalizeJson(ref.typeParams)}`;

  const usedAtByKey = new Map<string, Array<{ readonly table: string; readonly column: string }>>();
  const nameByKey = new Map<string, string>();

  for (const [namespaceId, ns] of Object.entries(contract.storage.namespaces)) {
    for (const [tableName, table] of Object.entries(ns.entries.table ?? {})) {
      for (const columnName of Object.keys(table.columns)) {
        const ref = codecDescriptors.codecRefForColumn(namespaceId, tableName, columnName);
        if (!ref) continue;
        const key = refKeyOf(ref);
        const site = { table: tableName, column: columnName };
        const existing = usedAtByKey.get(key);
        if (existing) {
          existing.push(site);
        } else {
          usedAtByKey.set(key, [site]);
          const name =
            ref.typeParams !== undefined
              ? `<col:${tableName}.${columnName}>`
              : `<codec:${ref.codecId}>`;
          nameByKey.set(key, name);
        }
      }
    }
  }

  const resolver = createAstCodecResolver(codecDescriptors, (ref) => {
    const key = refKeyOf(ref);
    // Fallback uses the canonical cache key as the instance name. Two ad-hoc refs with the same `codecId` but different `typeParams` resolve to distinct codecs (different cache keys) and must therefore expose distinct `name`s; a `codecId`-only fallback would collide and break stateful codecs that key per-instance state on `name`.
    return {
      name: nameByKey.get(key) ?? key,
      usedAt: usedAtByKey.get(key) ?? [],
    };
  });

  for (const [namespaceId, ns] of Object.entries(contract.storage.namespaces)) {
    for (const [tableName, table] of Object.entries(ns.entries.table ?? {})) {
      for (const columnName of Object.keys(table.columns)) {
        const ref = codecDescriptors.codecRefForColumn(namespaceId, tableName, columnName);
        if (!ref) continue;
        resolver.forCodecRef(ref);
      }
    }
  }

  const registry: ContractCodecRegistry = {
    forColumn(namespaceId, table, column) {
      const ref = codecDescriptors.codecRefForColumn(namespaceId, table, column);
      return ref ? resolver.forCodecRef(ref) : undefined;
    },
    forCodecRef(ref) {
      return resolver.forCodecRef(ref);
    },
  };

  return registry;
}

export function createExecutionContext<
  TContract extends Contract<SqlStorage> = Contract<SqlStorage>,
  TTargetId extends string = string,
>(options: {
  readonly contract: TContract;
  readonly stack: SqlExecutionStack<TTargetId>;
  /** Ignored. Prisma 8.0 removes this option. */
  readonly driver?: RuntimeDriverDescriptor<
    'sql',
    TTargetId,
    unknown,
    SqlRuntimeDriverInstance<TTargetId>
  >;
}): ExecutionContext<TContract> {
  const { contract, stack } = options;

  assertExecutionStackContractRequirements(contract, stack);

  const contributors: Array<SqlStaticContributions & ComponentDescriptor<string>> = [
    stack.target,
    stack.adapter,
    ...stack.extensions,
  ];

  const { all: allCodecDescriptors, parameterized: parameterizedCodecDescriptors } =
    collectCodecDescriptors(contributors);

  const queryOperationRegistry = createSqlOperationRegistry();
  const queryOperationNames: ContributedName[] = [];
  for (const contributor of contributors) {
    const ops = contributor.queryOperations?.() ?? {};
    for (const [name, op] of Object.entries(ops)) {
      queryOperationRegistry.register(name, op, contributor.id);
      queryOperationNames.push({ name, contributorId: contributor.id });
    }
  }

  const codecDescriptors = buildCodecDescriptorRegistry(allCodecDescriptors, contract.storage);
  const queryOperations = queryOperationRegistry.settle(codecDescriptors.values());
  assertColumnCodecIntegrity(contract.storage, codecDescriptors);
  const aggregateDescriptors = buildSqlAggregateDescriptorRegistry(
    collectAggregateDescriptorContributions(contributors),
    codecDescriptors,
  );
  assertExtensionAggregatesBesideQueryOperations(
    stack.extensions.flatMap((extension) =>
      (extension.types?.aggregateDescriptors ?? []).map(({ operation }) => ({
        name: operation,
        contributorId: extension.id,
      })),
    ),
    queryOperationNames,
  );
  assertAggregateOverloadsDoNotClash(
    contributors.flatMap((contributor) =>
      (contributor.types?.aggregateDescriptors ?? []).map((descriptor) => ({
        contributorId: contributor.id,
        descriptor,
      })),
    ),
    codecDescriptors.values(),
  );
  const mutationDefaultGeneratorRegistry = collectMutationDefaultGenerators(contributors);
  assertMutationDefaultGeneratorsAvailable(contract.execution, mutationDefaultGeneratorRegistry);

  if (parameterizedCodecDescriptors.size > 0) {
    validateColumnTypeParams(contract.storage, parameterizedCodecDescriptors);
    validateFieldTypeParams(contract, parameterizedCodecDescriptors);
  }

  const contractCodecs = buildContractCodecRegistry(contract, codecDescriptors);

  return {
    contract,
    contractCodecs,
    codecDescriptors,
    aggregateDescriptors,
    queryOperations,
    rawCodecInferer: stack.adapter.rawCodecInferer,
    collectionMethods: contributors.flatMap(
      (contributor) => contributor.collectionMethods?.() ?? [],
    ),
    applyMutationDefaults: (options) =>
      applyMutationDefaults(contract.execution, mutationDefaultGeneratorRegistry, options),
  };
}
