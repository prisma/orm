import {
  type ApplicationDomain,
  type Contract,
  type ContractModelBase,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { CodecDescriptor, CodecTrait } from '@internal/framework-components/codec';
import { dataTypeId } from '@internal/framework-components/codec';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import type { RuntimeDriverDescriptor } from '@internal/framework-components/execution';
import type { ResultType } from '@internal/framework-components/runtime';
import { runtimeError } from '@internal/framework-components/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { builtinGeneratorIds } from '@internal/ids';
import { generateId } from '@internal/ids/runtime';
import {
  SqlStorage,
  type SqlStorageInput,
  type StorageTableInput,
} from '@internal/sql-contract/types';
import type {
  Adapter,
  AnyQueryAst,
  Codec,
  ContractCodecRegistry,
  LoweredStatement,
  SelectAst,
  SqlCodecCallContext,
} from '@internal/sql-relational-core/ast';
import { SelectAst as SelectAstCtor, TableSource } from '@internal/sql-relational-core/ast';
import type { SqlExecutionPlan, SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { type ListDecoder, recordDecoder, sqlNativeArrayListDecoder } from '../src/codecs/decoding';
import { encodeParamsWithMetadata, type ParamMetadata } from '../src/codecs/encoding';
import { createExecutionContext, createSqlExecutionStack } from '../src/exports';
import type {
  ExecutionContext,
  SqlRuntimeAdapterDescriptor,
  SqlRuntimeAdapterInstance,
  SqlRuntimeDriverInstance,
  SqlRuntimeExtensionDescriptor,
  SqlRuntimeTargetDescriptor,
} from '../src/sql-context';
import { type Runtime, type RuntimeOptions, SqlRuntimeBase } from '../src/sql-runtime';
import { defineTestCodec } from './test-codec';

function createTestMutationDefaultGenerators() {
  return builtinGeneratorIds.map((id) => ({
    id,
    generate: (params?: Record<string, unknown>) => generateId(params ? { id, params } : { id }),
    stability: 'field' as const,
  }));
}

/**
 * The slice of a SQL client the database helpers below use.
 *
 * Structural rather than `pg.Client`: this package is the target-agnostic SQL
 * runtime, so its published test surface must not name a specific driver's
 * client class — doing so put `pg` (a devDependency here) into declarations
 * consumers install. A real `pg.Client` satisfies this as-is.
 */
export interface TestSqlClient {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

/** Collects every value an async iterable yields. */
export async function collectAsync<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

/** Exhausts an async iterable without retaining its values. */
export async function drainAsyncIterable<T>(iterable: AsyncIterable<T>): Promise<void> {
  for await (const _ of iterable) {
    // exhaust iterator
  }
}

function applicationDomainOf(params: {
  readonly models?: Record<string, ContractModelBase>;
  readonly namespaceId?: string;
}): ApplicationDomain {
  return {
    namespaces: {
      [params.namespaceId ?? UNBOUND_NAMESPACE_ID]: { models: params.models ?? {} },
    },
  };
}

type TargetListDecoderContribution = { readonly listDecoder?: () => ListDecoder };

class TestSqlRuntime extends SqlRuntimeBase {
  constructor(
    options: RuntimeOptions,
    private readonly listDecoder: ListDecoder = sqlNativeArrayListDecoder,
  ) {
    super(options);
  }

  protected override getListDecoder(): ListDecoder {
    return this.listDecoder;
  }
}

type CreateTestRuntimeOptions<TContract extends Contract<SqlStorage>> = Omit<
  RuntimeOptions<TContract>,
  'adapter' | 'closeRefusal'
> & {
  readonly closeRefusal?: RuntimeOptions<TContract>['closeRefusal'];
  readonly stackInstance: {
    readonly adapter: RuntimeOptions<TContract>['adapter'];
    readonly stack: {
      readonly target: unknown;
    };
  };
};

/**
 * Test-only concrete runtime. Unpacks `stackInstance.adapter` and forwards
 * the rest into `TestSqlRuntime`, a trivial concrete leaf of the abstract
 * `SqlRuntimeBase`.
 */
export function createTestRuntime<TContract extends Contract<SqlStorage>>(
  options: CreateTestRuntimeOptions<TContract>,
): Runtime {
  const {
    stackInstance,
    context,
    driver,
    verifyContractSignature,
    middleware,
    mode,
    log,
    closeRefusal,
    reportsCapabilitiesNotProvided,
  } = options;
  const target = blindCast<
    TargetListDecoderContribution,
    'test stack target may contribute the runtime list-decoder hook structurally'
  >(stackInstance.stack.target);
  return new TestSqlRuntime(
    {
      context,
      adapter: stackInstance.adapter,
      driver,
      ...ifDefined('verifyContractSignature', verifyContractSignature),
      ...ifDefined('middleware', middleware),
      ...ifDefined('mode', mode),
      ...ifDefined('log', log),
      closeRefusal,
      reportsCapabilitiesNotProvided,
    },
    target.listDecoder?.() ?? sqlNativeArrayListDecoder,
  );
}

/**
 * Executes a plan and collects all results into an array. This helper DRYs up the common pattern of executing plans in tests. The return type is inferred from the plan's type parameter.
 */
export async function executePlanAndCollect<
  P extends SqlExecutionPlan<ResultType<P>> | SqlQueryPlan<ResultType<P>>,
>(runtime: Runtime, plan: P): Promise<ResultType<P>[]> {
  type Row = ResultType<P>;
  return collectAsync<Row>(runtime.query<Row>(plan));
}

/**
 * Drains a plan execution, consuming all results without collecting them. Useful for testing side effects without memory overhead.
 */
export async function drainPlanExecution(
  runtime: Runtime,
  plan: SqlExecutionPlan | SqlQueryPlan<unknown>,
): Promise<void> {
  return drainAsyncIterable(runtime.query(plan));
}

/**
 * Sets up database schema and data, then writes the contract signature. This helper DRYs up the common pattern of database setup in tests.
 *
 * Callers must supply `bootstrapSignatureTables` (typically
 * `bootstrapPostgresSignTables` from integration `postgres-bootstrap.ts`)
 * so this package does not depend on the postgres adapter/target packs.
 */
export async function setupTestDatabase<TClient extends TestSqlClient>(
  client: TClient,
  contract: Contract<SqlStorage>,
  setupFn: (client: TClient) => Promise<void>,
  bootstrapSignatureTables: (client: TClient) => Promise<void>,
): Promise<void> {
  await client.query('drop schema if exists prisma_contract cascade');
  await client.query('drop schema if exists prisma cascade');
  await client.query('create schema if not exists public');

  await setupFn(client);

  await bootstrapSignatureTables(client);
  await writeTestContractSignature(client, contract);
}

export interface SeedSignatureInput {
  /** Logical space for the signature row; defaults to {@link APP_SPACE_ID}. */
  readonly space?: string;
  readonly storageHash: string;
  readonly profileHash: string;
  readonly invariants?: readonly string[];
}

/**
 * Seeds a contract signature row directly via raw SQL. Test-only: the production
 * write path goes through the control adapter SPI (`initSignature`/`updateSignature`),
 * which needs a `ControlDriverInstance`; these fixtures hold a raw `pg.Client`,
 * so they perform a minimal `INSERT` over the columns the runtime reads back.
 */
export async function seedTestSignature(
  client: TestSqlClient,
  input: SeedSignatureInput,
): Promise<void> {
  await client.query(
    `insert into prisma.signatures (space, core_hash, profile_hash, invariants)
     values ($1, $2, $3, $4::text[])`,
    [input.space ?? APP_SPACE_ID, input.storageHash, input.profileHash, input.invariants ?? []],
  );
}

/**
 * Seeds the app-space signature for a contract. Thin wrapper over
 * {@link seedTestSignature} for the common "write the signature for this contract" case.
 */
export async function writeTestContractSignature(
  client: TestSqlClient,
  contract: Contract<SqlStorage>,
): Promise<void> {
  await seedTestSignature(client, {
    storageHash: contract.storage.storageHash,
    profileHash: contract.profileHash,
  });
}

/**
 * Creates a test adapter descriptor from a raw adapter. Wraps the adapter in an SqlRuntimeAdapterDescriptor with static contributions derived from the adapter's codec registry.
 */
/**
 * Build a {@link ContractCodecRegistry} from a codec array for tests that exercise `encodeParam(s)` / `decodeRow` in isolation. The production runtime builds `ContractCodecRegistry` from contract walk + descriptor list and never goes through this helper; tests use it to wire a hand-built codec set into the surface those functions consume in production.
 */
export function buildTestContractCodecs(
  codecs: ReadonlyArray<Codec<string>>,
): ContractCodecRegistry {
  const byId = new Map<string, Codec<string>>();
  for (const codec of codecs) {
    byId.set(codec.id, codec);
  }
  // Canonical-key cache: production `forCodecRef` memoizes per `(codecId, canonicalize(typeParams))`. Tests resolve by codecId, but key the cache on the canonical pair so callers passing distinct typeParams get distinct (still codec-id-templated) entries — and so this helper cannot silently coalesce them.
  const byCanonicalKey = new Map<string, Codec<string>>();
  return {
    forColumn: () => undefined,
    forCodecRef: (ref) => {
      const canonicalKey = canonicalizeJson({
        codecId: ref.codecId,
        ...(ref.typeParams !== undefined ? { typeParams: ref.typeParams } : {}),
      });
      const cached = byCanonicalKey.get(canonicalKey);
      if (cached) return cached;
      const template = byId.get(ref.codecId);
      if (!template) {
        throw runtimeError(
          'RUNTIME.CODEC_DESCRIPTOR_MISSING',
          `Test ContractCodecRegistry has no codec for codecId '${ref.codecId}'.`,
          {
            codecId: ref.codecId,
            ...(ref.typeParams !== undefined ? { typeParams: ref.typeParams } : {}),
          },
        );
      }
      byCanonicalKey.set(canonicalKey, template);
      return template;
    },
  };
}

/**
 * Synthesize `CodecDescriptor`s from a codec array of non-parameterized codec instances. Test-only: the production synthesis bridge was retired under TML-2357. Lets the existing `createTestAdapterDescriptor` pattern keep wrapping a stub `Adapter` (whose `__codecs` slot still exposes the codec set) into the descriptor-list shape that `SqlStaticContributions.codecs:` now expects. The `Codec` instances carry
 * `traits` via the SQL family extension; the structural narrow reads those fields directly.
 */
export function descriptorsFromCodecs(
  codecs: ReadonlyArray<Codec<string>>,
): ReadonlyArray<CodecDescriptor> {
  // Permissive paramsSchema for synthesized test descriptors: accepts any
  // shape (incl. undefined) and passes it through. Stubs do not encode
  // parameterization, so marking them `isParameterized: true` with this
  // schema lets the runtime integrity check tolerate columns that legitimately
  // carry typeParams (e.g. `sql/char@1` length=36) without re-introducing
  // the legacy "non-parameterized + typeParams" silent skip.
  // Permissive schema for synthesized test descriptors. `validate()` always
  // succeeds and discards input, narrowed to `void` to match the
  // `paramsSchema: StandardSchemaV1<void, void>` slot on the descriptor.
  // The factory ignores typeParams, so typing the validated output as `void`
  // is honest about what the stub does with the value.
  const acceptAnyParamsSchema = {
    '~standard': {
      version: 1 as const,
      vendor: 'sql-runtime/test-utils',
      validate: (_value: unknown) => ({ value: undefined }),
    },
  };
  const descriptors: CodecDescriptor[] = [];
  for (const instance of codecs) {
    const legacy = instance as {
      readonly traits?: readonly CodecTrait[];
    };
    descriptors.push({
      codecId: instance.id,
      dataType: dataTypeId('demo/fixture'),
      traits: legacy.traits ?? [],
      paramsSchema: acceptAnyParamsSchema,
      isParameterized: true,
      factory: () => () => instance,
    });
  }
  return descriptors;
}

export function createTestAdapterDescriptor(
  adapter: StubAdapter,
): SqlRuntimeAdapterDescriptor<'postgres'> {
  const descriptors = descriptorsFromCodecs(adapter.__codecs);
  return {
    kind: 'adapter' as const,
    rawCodecInferer: { inferCodec: () => 'pg/text' },
    id: 'test-adapter',
    version: '0.0.1',
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
    codecs: () => descriptors,
    mutationDefaultGenerators: createTestMutationDefaultGenerators,
    create(_stack): SqlRuntimeAdapterInstance<'postgres'> {
      return Object.assign({ familyId: 'sql' as const, targetId: 'postgres' as const }, adapter);
    },
  };
}

/**
 * Creates a test target descriptor with empty static contributions.
 */
export function createTestTargetDescriptor(): SqlRuntimeTargetDescriptor<'postgres'> {
  return {
    kind: 'target' as const,
    id: 'postgres',
    version: '0.0.1',
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
    codecs: () => [],
    create() {
      return { familyId: 'sql' as const, targetId: 'postgres' as const };
    },
  };
}

/**
 * Creates an ExecutionContext for testing. This helper DRYs up the common pattern of context creation in tests.
 *
 * Accepts a raw adapter and optional extension descriptors, wrapping the adapter in a descriptor internally for descriptor-first context creation.
 */
export function createTestContext<TContract extends Contract<SqlStorage>>(
  contract: TContract,
  adapter: StubAdapter,
  options?: {
    extensions?: ReadonlyArray<SqlRuntimeExtensionDescriptor<'postgres'>>;
  },
): ExecutionContext<TContract> {
  return createExecutionContext({
    contract,
    stack: {
      target: createTestTargetDescriptor(),
      adapter: createTestAdapterDescriptor(adapter),
      extensions: options?.extensions ?? [],
    },
  });
}

export function createTestStackInstance(options?: {
  extensions?: ReadonlyArray<SqlRuntimeExtensionDescriptor<'postgres'>>;
  driver?: RuntimeDriverDescriptor<
    'sql',
    'postgres',
    unknown,
    SqlRuntimeDriverInstance<'postgres'>
  >;
}) {
  const parts = {
    target: createTestTargetDescriptor(),
    adapter: createTestAdapterDescriptor(createStubAdapter()),
    extensions: options?.extensions ?? [],
  };
  const driver = options?.driver;

  return instantiateExecutionStack(
    driver === undefined
      ? createSqlExecutionStack(parts)
      : createSqlExecutionStack({ ...parts, driver }),
  );
}

/**
 * Stub-adapter type augments the public {@link Adapter} surface with a `__codecs` slot that exposes the test stub's runtime codec set to descriptor-shaping helpers (`createTestAdapterDescriptor`). Production adapters do not declare this slot — runtime codecs flow through the descriptor list from `SqlRuntimeAdapterDescriptor.codecs()` — so the augmentation is intentionally test-only.
 */
export type StubAdapter = Adapter<SelectAst, Contract<SqlStorage>, LoweredStatement> & {
  readonly __codecs: ReadonlyArray<Codec<string>>;
};

/**
 * Creates a stub adapter for testing. This helper DRYs up the common pattern of adapter creation in tests.
 *
 * The stub adapter includes simple codecs for common test types (pg/int4@1, pg/text@1, pg/timestamptz-temporal@1) to enable type inference in tests without requiring the postgres adapter package.
 */
export function createStubAdapter(): StubAdapter {
  // Stub codecs for codec IDs that test contracts may reference. The set must
  // be complete enough to satisfy `assertColumnCodecIntegrity` against any
  // emitted test contract; the encode/decode bodies are passthrough since
  // the stub adapter never executes against a real driver.
  // The encode/decode bodies pass through; widen TInput to a JSON-safe type
  // so `defineTestCodec` does not require explicit JSON round-trip helpers.
  const passthroughCodec = (typeId: string): Codec<string> =>
    defineTestCodec({
      typeId,
      toWire: (value: string | number | boolean | null) => value,
      fromWire: (wire: string | number | boolean | null) => wire,
    });
  const booleanCodec: Codec<string> & { readonly traits: readonly CodecTrait[] } = {
    ...passthroughCodec('pg/bool@1'),
    traits: ['equality', 'boolean'],
  };
  const codecs: ReadonlyArray<Codec<string>> = [
    passthroughCodec('pg/bit@1'),
    booleanCodec,
    passthroughCodec('pg/bytea@1'),
    passthroughCodec('pg/float4@1'),
    passthroughCodec('pg/float8@1'),
    passthroughCodec('pg/int2@1'),
    defineTestCodec({
      typeId: 'pg/int4@1',
      toWire: (value: number) => value,
      fromWire: (wire: number) => wire,
    }),
    passthroughCodec('pg/int8@1'),
    passthroughCodec('pg/interval@1'),
    passthroughCodec('pg/json@1'),
    passthroughCodec('pg/jsonb@1'),
    passthroughCodec('pg/numeric@1'),
    defineTestCodec({
      typeId: 'pg/text@1',
      toWire: (value: string) => value,
      fromWire: (wire: string) => wire,
    }),
    passthroughCodec('pg/time-temporal@1'),
    defineTestCodec({
      typeId: 'pg/timestamp-temporal@1',
      toWire: (value: Date) => value,
      fromWire: (wire: Date) => wire,
      toDataTypeValue: (value: Date) => value.toISOString(),
      fromDataTypeValue: (value) => {
        if (typeof value.value !== 'string') throw new Error('expected ISO date string');
        return new Date(value.value);
      },
    }),
    defineTestCodec({
      typeId: 'pg/timestamptz-temporal@1',
      toWire: (value: Date) => value,
      fromWire: (wire: Date) => wire,
      // Date is not assignable to JsonValue, so the JSON round-trip pair must be supplied explicitly.
      toDataTypeValue: (value: Date) => value.toISOString(),
      fromDataTypeValue: (value) => {
        if (typeof value.value !== 'string') throw new Error('expected ISO date string');
        return new Date(value.value);
      },
    }),
    passthroughCodec('pg/timetz@1'),
    passthroughCodec('pg/varbit@1'),
    passthroughCodec('pg/uuid@1'),
    passthroughCodec('sql/char@1'),
    passthroughCodec('sql/varchar@1'),
  ];

  return {
    __codecs: codecs,
    profile: {
      id: 'stub-profile',
      target: 'postgres',
      capabilities: [],
      readSignature: async () => ({ kind: 'absent' as const }),
    },
    lower(ast: SelectAst, _ctx: { contract: Contract<SqlStorage>; params?: readonly unknown[] }) {
      const sqlText = JSON.stringify(ast);
      const refs = ast.collectParamRefs();
      const params = refs.map((ref) =>
        ref.kind === 'prepared-param-ref'
          ? ({ kind: 'bind' as const, name: ref.name } as const)
          : ({ kind: 'literal' as const, value: ref.value } as const),
      );
      return Object.freeze({ sql: sqlText, params });
    },
  };
}

export function unboundNamespaceWithTables(
  tables: Record<string, StorageTableInput>,
): ReturnType<typeof createTestSqlNamespace> {
  return createTestSqlNamespace({ id: UNBOUND_NAMESPACE_ID, entries: { table: tables } });
}

export function emptySqlTestDomain() {
  return applicationDomainOf({ models: {} });
}

export function createTestContract(
  contract: Partial<Omit<Contract<SqlStorage>, 'profileHash' | 'storage' | 'domain'>> & {
    storageHash?: string;
    profileHash?: string;
    models?: Record<string, ContractModelBase>;
    domain?: Contract<SqlStorage>['domain'];
    storage?: Partial<Omit<SqlStorageInput, 'storageHash'>>;
  },
): Contract<SqlStorage> {
  const { execution, ...rest } = contract;
  const storageHashValue = coreHash(rest['storageHash'] ?? 'testcore');

  return {
    target: rest['target'] ?? 'postgres',
    targetFamily: rest['targetFamily'] ?? 'sql',
    storage: rest['storage']
      ? new SqlStorage({
          ...rest['storage'],
          storageHash: storageHashValue,
          namespaces: rest['storage'].namespaces ?? {
            unbound: createTestSqlNamespace({ id: 'unbound', entries: { table: {} } }),
          },
        })
      : new SqlStorage({
          storageHash: storageHashValue,
          namespaces: {
            unbound: createTestSqlNamespace({ id: 'unbound', entries: { table: {} } }),
          },
        }),
    domain: rest['domain'] ?? applicationDomainOf({ models: rest['models'] ?? {} }),
    roots: rest['roots'] ?? {},
    requiredCapabilities: rest['requiredCapabilities'] ?? [],
    extensions: rest['extensions'] ?? {},
    meta: rest['meta'] ?? {},
    ...(execution ? { execution } : {}),
    profileHash: profileHash(rest['profileHash'] ?? 'testprofile'),
  };
}

export function stubAst(): AnyQueryAst {
  return SelectAstCtor.from(TableSource.named('stub'));
}

export { buildDecodeContext, sqlNativeArrayListDecoder } from '../src/codecs/decoding';

/** Decodes one row as the runtime does, so cross-package tests can exercise a decode (e.g. RUNTIME.DECODE_FAILED for a malformed many-element) without a full query round-trip. */
export async function decodeRow(
  row: Record<string, unknown>,
  ...statement: Parameters<typeof recordDecoder>
): Promise<Record<string, unknown>> {
  return recordDecoder(...statement)(row);
}

/** Encodes one parameter as the runtime does, at `paramIndex` of its statement. */
export async function encodeParam(
  value: unknown,
  param: Partial<ParamMetadata>,
  paramIndex: number,
  ctx: SqlCodecCallContext,
  contractCodecs?: ContractCodecRegistry,
): Promise<unknown> {
  const none: ParamMetadata = { codec: undefined, name: undefined };
  const before = Array.from({ length: paramIndex });
  const encoded = await encodeParamsWithMetadata(
    [...before, value],
    [...before.map(() => none), { ...none, ...param }],
    ctx,
    contractCodecs,
  );
  return encoded[paramIndex];
}
