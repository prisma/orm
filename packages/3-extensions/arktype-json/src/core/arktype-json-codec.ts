/**
 * Arktype-json codec (TML-2357).
 *
 * Spec § Case 3: method-level generic over `S extends ArktypeJsonSchema`. The schema's TypeScript-level inferred type `StandardSchemaV1.InferOutput<S>` is only available at the column-author site (where the user passes their typed schema), not at the descriptor's factory site (where only the serialized IR is available). This drives the shape:
 *
 * 1. {@link ArktypeJsonCodecClass} extends {@link CodecImpl} and is generic over `TInferred` — the application-level JS type the schema validates to. The constructor takes both the descriptor (for `id` proxy) and the rehydrated arktype `Type` (closure-captured so the wire and value methods can validate through it). 2. {@link ArktypeJsonDescriptor} extends {@link CodecDescriptorImpl} over {@link
 * ArktypeJsonTypeParams}. Factory rehydrates the schema from `params.jsonIr` and returns `(ctx) => new ArktypeJsonCodecClass<unknown>(this, schema)` — `S` is erased to `unknown` because the descriptor only sees IR. The runtime path through `descriptor.factory(params)` always exists (e.g. for `family.deserializeContract` re-materialization); it just loses the typed inferred shape. 3. {@link arktypeJsonColumn} is the column-author
 * surface with the method-level generic over `S extends ArktypeJsonSchema`. It bypasses `descriptor.factory` because `S` is only available here, instead constructing the typed codec directly so `StandardSchemaV1.InferOutput<S>` flows through `codecFactory`'s return into the column site's resolved output type. Eager serialization at this call site captures `expression` (for the emit-path renderer) and `jsonIr` (for runtime rehydration).
 *
 * `satisfies ColumnHelperFor<ArktypeJsonDescriptor>` (coarse) is applied — the typeParams shape is verified. `ColumnHelperForStrict` is intentionally skipped: the descriptor's factory return is `ArktypeJsonCodecClass<unknown>` while the helper produces `ArktypeJsonCodecClass<StandardSchemaV1.InferOutput<S>>`, and `Codec`'s `TInput` is invariant (used contravariantly in `toWire`, covariantly in `fromWire` and `fromDataTypeValue`). Strict
 * assignment fails by design; the explicit `expectTypeOf` tests in `test/arktype-json-codec.types.test-d.ts` cover the literal-preservation property the strict variant would otherwise enforce.
 */

import type { JsonValue } from '@internal/contract/types';
import {
  type CodecCallContext,
  CodecImpl,
  type CodecInstanceContext,
  type ColumnHelperFor,
  type ColumnSpec,
  column,
  type DataTypeValue,
} from '@internal/framework-components/codec';
import { runtimeError } from '@internal/framework-components/runtime';
import { CastExpr, type ProjectionExpr } from '@internal/sql-relational-core/ast';
import {
  definePostgresCodecs,
  PostgresCodecDescriptor,
} from '@internal/target-postgres/codec-descriptor';
import { pgJsonb, pgJsonbEnumRefusal } from '@internal/target-postgres/data-types';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { ark, type } from 'arktype';

/** Codec id for arktype-backed JSON columns. Library-bound, not target-bound. */
export const ARKTYPE_JSON_CODEC_ID = 'arktype/json@1' as const;

/** Native storage type backing the codec. JSONB on Postgres; binary, indexable. */
export const ARKTYPE_JSON_NATIVE_TYPE = 'jsonb' as const;

/**
 * Eagerly serialized typeParams for the arktype-json column. Carried in the contract IR; the runtime descriptor's factory rehydrates `jsonIr` and the emitter consumes `expression`.
 */
export type ArktypeJsonTypeParams = {
  /**
   * Arktype's TypeScript-source-like rendering of the schema. Read by `renderOutputType` to emit the column's TS type into `contract.d.ts`. Stable across the serialize/rehydrate cycle: the rehydrated schema's `expression` matches the source schema's.
   */
  readonly expression: string;
  /**
   * Arktype's internal IR for the schema. Lossless; the rehydration source. Schema-shape — `ark.schema(jsonIr)` reconstructs a callable `Type`-like structurally identical to the original `type(definition)` output.
   */
  readonly jsonIr: object;
};

/**
 * An arktype `Type` as this package reads it: its Standard Schema validator, its `expression` and its `json` IR. Typed by shape so that a `Type` built by any copy of arktype is accepted.
 */
type ArktypeJsonSchema = StandardSchemaV1<unknown, unknown> & {
  readonly expression: string;
  readonly json: object;
};

function propertyOf(value: unknown, key: string): unknown {
  return (typeof value === 'object' || typeof value === 'function') && value !== null
    ? Reflect.get(value, key)
    : undefined;
}

function hasExpression(value: unknown): boolean {
  return typeof propertyOf(value, 'expression') === 'string';
}

function hasJsonIr(value: unknown): boolean {
  const json = propertyOf(value, 'json');
  return typeof json === 'object' && json !== null;
}

function hasStandardValidate(value: unknown): boolean {
  return typeof propertyOf(propertyOf(value, '~standard'), 'validate') === 'function';
}

function isArktypeJsonSchema(value: unknown): value is ArktypeJsonSchema {
  return hasExpression(value) && hasJsonIr(value) && hasStandardValidate(value);
}

/** A promise from any realm, or another thenable: `instanceof Promise` is false for a promise made in another `node:vm` context. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof propertyOf(value, 'then') === 'function';
}

/** Handles the rejection of a result that is refused for being asynchronous, so it cannot surface as an unhandled rejection. */
function ignoreRejectionOf(result: PromiseLike<unknown>): void {
  Promise.resolve(result).catch(() => undefined);
}

/**
 * Validates through the Standard Schema interface: the application's schema is built by the application's copy of arktype, which can differ from this package's, so its errors need not be instances of this package's `ArkErrors`.
 */
function validateSchema<TInferred>(schema: ArktypeJsonSchema, value: unknown): TInferred {
  const result = schema['~standard'].validate(value);
  if (isThenable(result)) {
    ignoreRejectionOf(result);
    throw runtimeError(
      'RUNTIME.JSON_SCHEMA_VALIDATION_FAILED',
      `arktype-json schema validation is asynchronous; the codec requires a synchronous schema (codecId: ${ARKTYPE_JSON_CODEC_ID})`,
      { codecId: ARKTYPE_JSON_CODEC_ID },
    );
  }
  if (result.issues !== undefined) {
    const summary = result.issues.map((issue) => issue.message).join('\n');
    throw runtimeError(
      'RUNTIME.JSON_SCHEMA_VALIDATION_FAILED',
      `arktype-json schema validation failed (decode): ${summary}`,
      { codecId: ARKTYPE_JSON_CODEC_ID, issues: summary },
    );
  }
  return result.value as TInferred;
}

function serializeWire<TInferred>(value: TInferred): string {
  let wire: string | undefined;
  try {
    wire = JSON.stringify(value);
  } catch (error) {
    throw Object.assign(
      runtimeError(
        'RUNTIME.ENCODE_FAILED',
        `arktype-json value could not be serialized to JSON (codecId: ${ARKTYPE_JSON_CODEC_ID})`,
        { codecId: ARKTYPE_JSON_CODEC_ID },
      ),
      { cause: error },
    );
  }
  if (typeof wire !== 'string') {
    throw runtimeError(
      'RUNTIME.ENCODE_FAILED',
      `arktype-json value is not representable as JSON (codecId: ${ARKTYPE_JSON_CODEC_ID})`,
      { codecId: ARKTYPE_JSON_CODEC_ID },
    );
  }
  return wire;
}

function serializeJson<TInferred>(value: TInferred): JsonValue {
  // The stringify → parse round-trip both validates JSON-representability
  // (matching `serializeWire`) and produces a deep-cloned `JsonValue` that
  // strips class prototypes / `toJSON` side effects, so callers reading
  // the in-memory `JsonValue` see exactly the shape that would round-trip
  // through the database.
  return JSON.parse(serializeWire(value)) as JsonValue;
}

function decodeWireValue<TInferred>(
  schema: ArktypeJsonSchema,
  wire: string | JsonValue,
): TInferred {
  return validateSchema<TInferred>(schema, typeof wire === 'string' ? JSON.parse(wire) : wire);
}

function rehydrateSchema(jsonIr: object): ArktypeJsonSchema {
  let rehydrated: unknown;
  try {
    rehydrated = ark.schema(jsonIr);
  } catch (error) {
    throw runtimeError(
      'RUNTIME.JSON_SCHEMA_VALIDATION_FAILED',
      /* c8 ignore next — the `String(error)` fallback covers throws of non-Error values; arktype only throws Error subclasses, so this branch is defensive only. */
      `Failed to rehydrate arktype schema from contract IR: ${error instanceof Error ? error.message : String(error)}`,
      { codecId: ARKTYPE_JSON_CODEC_ID, jsonIr },
    );
  }
  /* c8 ignore start — defensive: ark.schema either throws (handled above) or returns a Type with `expression`, `json` and `~standard`. The guard is kept so a future ark internal change can't silently slip another value past us. */
  if (!isArktypeJsonSchema(rehydrated)) {
    throw runtimeError(
      'RUNTIME.JSON_SCHEMA_VALIDATION_FAILED',
      `Rehydrated arktype schema does not have the expected 'expression: string' + 'json' + '~standard' shape (codecId: ${ARKTYPE_JSON_CODEC_ID})`,
      { codecId: ARKTYPE_JSON_CODEC_ID, jsonIr },
    );
  }
  /* c8 ignore stop */
  return rehydrated;
}

function renderArktypeJsonOutputType(params: ArktypeJsonTypeParams): string {
  const expression = params.expression.trim();
  if (!/\[[^\]\r\n]+\]\??:/.test(expression)) return expression || 'unknown';

  const literalKeys = new Map<string, string>();
  let nextKey = 0;
  const schema = ark.schema(params.jsonIr);
  const renderingSchema = schema.internal.transform(
    (kind, inner) => {
      if (
        (kind !== 'required' && kind !== 'optional') ||
        !('key' in inner) ||
        typeof inner.key !== 'string' ||
        !/^\\?\[.*\]$/.test(inner.key)
      ) {
        return inner;
      }

      // Give literal properties distinct names while ArkType renders the index signatures.
      let placeholder: string;
      do {
        placeholder = `__prisma_arktype_key_${nextKey++}__`;
      } while (expression.includes(placeholder));
      literalKeys.set(placeholder, JSON.stringify(inner.key));
      return { ...inner, key: placeholder };
    },
    { prereduced: true },
  );

  return (literalKeys.size ? renderingSchema.expression : expression).replace(
    /"(?:\\.|[^"\\])*"|\[((?:string|symbol)(?: \| (?:string|symbol))*)\](?=:)|\b__prisma_arktype_key_\d+__\b(?=\??:)/g,
    (token, keyType: string | undefined) =>
      keyType ? `[key: ${keyType}]` : (literalKeys.get(token) ?? token),
  );
}

export class ArktypeJsonCodecClass<TInferred> extends CodecImpl<
  typeof ARKTYPE_JSON_CODEC_ID,
  readonly ['equality'],
  string | JsonValue,
  TInferred
> {
  constructor(
    descriptor: ArktypeJsonDescriptor,
    private readonly schema: ArktypeJsonSchema,
  ) {
    super(descriptor, pgJsonb);
  }

  async toWire(value: TInferred, _ctx: CodecCallContext): Promise<string> {
    return serializeWire(value);
  }

  async fromWire(wire: string | JsonValue, _ctx: CodecCallContext): Promise<TInferred> {
    return decodeWireValue<TInferred>(this.schema, wire);
  }

  fromDataTypeValue(value: DataTypeValue): TInferred {
    return validateSchema<TInferred>(this.schema, value.value);
  }

  toDataTypeValue(input: TInferred): DataTypeValue {
    return this.dataTypeValueOf(serializeJson(input));
  }
}

const arktypeJsonParamsSchema = type({
  '+': 'reject',
  expression: 'string',
  jsonIr: 'object',
}) satisfies StandardSchemaV1<ArktypeJsonTypeParams>;

export class ArktypeJsonDescriptor extends PostgresCodecDescriptor<ArktypeJsonTypeParams> {
  override readonly jsonType = 'any' as const;
  /** The document's JSON text, which `fromWire` parses as it parses a row; a document that is a string would otherwise reach it unquoted. */
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return CastExpr.as(expression, 'text');
  }
  override readonly dataType = pgJsonb.id;
  override readonly codecId = ARKTYPE_JSON_CODEC_ID;
  override readonly traits = ['equality'] as const;
  override readonly enumRefusal = pgJsonbEnumRefusal;
  override readonly paramsSchema: StandardSchemaV1<ArktypeJsonTypeParams> = arktypeJsonParamsSchema;
  override renderOutputType(params: ArktypeJsonTypeParams): string {
    return renderArktypeJsonOutputType(params);
  }
  override factory(
    params: ArktypeJsonTypeParams,
  ): (ctx: CodecInstanceContext) => ArktypeJsonCodecClass<unknown> {
    const schema = rehydrateSchema(params.jsonIr);
    const rehydratedExpression = (schema as { readonly expression?: unknown }).expression;
    if (typeof rehydratedExpression === 'string' && rehydratedExpression !== params.expression) {
      throw runtimeError(
        'RUNTIME.TYPE_PARAMS_INVALID',
        `arktype-json: typeParams.expression (${params.expression}) does not match the rehydrated schema's expression (${rehydratedExpression}). The contract was likely emitted against a different arktype version or hand-edited; re-run \`pnpm emit\` to regenerate.`,
        {
          codecId: ARKTYPE_JSON_CODEC_ID,
          serializedExpression: params.expression,
          rehydratedExpression,
        },
      );
    }
    return () => new ArktypeJsonCodecClass<unknown>(this, schema);
  }
}

export const arktypeJsonDescriptor = new ArktypeJsonDescriptor();

/**
 * Per-codec column helper for `arktype/json@1`. Method-level generic over `S extends ArktypeJsonSchema` so the column site preserves the schema's inferred TS type in the resolved codec (`ArktypeJsonCodecClass<StandardSchemaV1.InferOutput<S>>`). Bypasses `descriptor.factory` because `S` is only available at the column-author site; constructs the typed codec directly with the closure-captured schema.
 *
 * Eager serialization at this call site captures `expression` (for the emit-path renderer) and `jsonIr` (for runtime rehydration via the descriptor's factory).
 *
 * @throws `CONTRACT.ARGUMENT_INVALID` if the schema doesn't expose `expression` and `json` fields (i.e. is not an arktype `Type`). Validates the schema shape at the call site so configuration errors surface during contract authoring, not at runtime.
 */
export function arktypeJsonColumn<S extends ArktypeJsonSchema>(
  schema: S,
): ColumnSpec<ArktypeJsonCodecClass<StandardSchemaV1.InferOutput<S>>, ArktypeJsonTypeParams> {
  if (!hasExpression(schema)) {
    throw runtimeError(
      'CONTRACT.ARGUMENT_INVALID',
      'arktypeJsonColumn(schema) expects an arktype Type (missing `expression: string`).',
      { helperPath: 'arktypeJsonColumn', expected: 'arktype Type', received: typeof schema },
    );
  }
  if (!hasJsonIr(schema)) {
    throw runtimeError(
      'CONTRACT.ARGUMENT_INVALID',
      'arktypeJsonColumn(schema) expects an arktype Type (missing `json` IR).',
      {
        helperPath: 'arktypeJsonColumn',
        expected: 'arktype Type',
        received: typeof propertyOf(schema, 'json'),
      },
    );
  }
  if (!hasStandardValidate(schema)) {
    throw runtimeError(
      'CONTRACT.ARGUMENT_INVALID',
      'arktypeJsonColumn(schema) expects an arktype Type (missing the `~standard` validator).',
      {
        helperPath: 'arktypeJsonColumn',
        expected: 'arktype Type',
        received: 'a value without a ~standard validator',
      },
    );
  }
  const params: ArktypeJsonTypeParams = { expression: schema.expression, jsonIr: schema.json };
  return column(
    (_ctx: CodecInstanceContext) =>
      new ArktypeJsonCodecClass<StandardSchemaV1.InferOutput<S>>(arktypeJsonDescriptor, schema),
    arktypeJsonDescriptor.codecId,
    params,
  );
}

arktypeJsonColumn satisfies ColumnHelperFor<ArktypeJsonDescriptor>;
// Note: `ColumnHelperForStrict` is intentionally not applied — `Codec` is invariant in `TInput` (`toWire` contravariant, `fromWire` covariant), so `ArktypeJsonCodecClass<StandardSchemaV1.InferOutput<S>>` is not assignable to `ArktypeJsonCodecClass<unknown>` (the descriptor.factory return). `expectTypeOf` tests cover the literal-preservation property strict satisfies would otherwise enforce.

/**
 * Codec instance returned by `arktypeJsonColumn(schema).codecFactory(ctx)` and by `arktypeJsonDescriptor.factory(typeParams)(ctx)`. The `TInferred` slot carries the arktype schema's inferred output type at the column-author site; descriptor-side factories erase to `unknown`.
 */
export type ArktypeJsonCodec<TInferred> = ArktypeJsonCodecClass<TInferred>;

export const codecDescriptors = definePostgresCodecs([arktypeJsonDescriptor]);
