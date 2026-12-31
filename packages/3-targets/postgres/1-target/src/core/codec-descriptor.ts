import type { JsonValue } from '@internal/contract/types';
import {
  type AnyCodecDescriptor,
  type AnyCodecDescriptorTemplate,
  type Codec,
  type CodecDescriptor,
  CodecDescriptorImpl,
  type CodecDescriptorTemplate,
  type CodecInstanceContext,
  type CodecRef,
  type CodecTrait,
  type DataType,
  type DataTypeId,
  validateCodecTypeParams,
} from '@internal/framework-components/codec';
import { isJsonType, type JsonType } from '@internal/sql-contract/codec-json-type';
import {
  CaseExpr,
  ColumnRef,
  DerivedTableSource,
  FunctionSource,
  JsonArrayAggExpr,
  LiteralExpr,
  NativeJsonValueProjection,
  NullCheckExpr,
  OrderByItem,
  type ProjectionExpr,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
} from '@internal/sql-relational-core/ast';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import { structuredError } from '@internal/utils/structured-error';
import type { StandardSchemaV1 } from '@standard-schema/spec';

const POSTGRES_CODEC_DESCRIPTOR_KIND = 'postgres-codec' as const;
const ARRAY_INPUT_ALIAS = 'array_input';
const ARRAY_ELEMENT_ALIAS = 'array_element';
const ARRAY_VALUE_COLUMN = 'value';
const ARRAY_ORDINALITY_COLUMN = 'ordinality';

export interface AnyPostgresCodecDescriptor extends AnyCodecDescriptor {
  readonly descriptorKind: typeof POSTGRES_CODEC_DESCRIPTOR_KIND;
  /** The JSON type the codec's value is written as inside a JSON document. `PostgresCodecDescriptor` and `postgresCodec` require it; a registry may still hold a descriptor built without it. */
  readonly jsonType?: JsonType;
  projectJson(expression: ProjectionExpr, ref: CodecRef): ProjectionExpr;
}

/** The reference with a copy of its parameters. A codec's schema may write to its input, for example to fill in a default, but the original parameters are frozen, and every query shares them. */
function withCopiedParams(ref: CodecRef): CodecRef {
  return ref.typeParams === undefined
    ? ref
    : { ...ref, typeParams: structuredClone(ref.typeParams) };
}

export abstract class PostgresCodecDescriptor<P = void>
  extends CodecDescriptorImpl<P>
  implements AnyPostgresCodecDescriptor
{
  readonly descriptorKind = POSTGRES_CODEC_DESCRIPTOR_KIND;
  abstract readonly jsonType: JsonType;

  protected abstract jsonProjection(expression: ProjectionExpr, params: P): ProjectionExpr;

  protected jsonArrayProjection(expression: ProjectionExpr, params: P): ProjectionExpr {
    const boundArray = ColumnRef.of(ARRAY_INPUT_ALIAS, ARRAY_VALUE_COLUMN);
    const element = ColumnRef.of(ARRAY_ELEMENT_ALIAS, ARRAY_VALUE_COLUMN);
    const ordinality = ColumnRef.of(ARRAY_ELEMENT_ALIAS, ARRAY_ORDINALITY_COLUMN);
    const projectedElement = CaseExpr.of(
      [{ condition: NullCheckExpr.isNull(element), value: LiteralExpr.of(null) }],
      this.jsonProjection(element, params),
    );
    const aggregate = JsonArrayAggExpr.of(
      new NativeJsonValueProjection(projectedElement),
      'emptyArray',
      [OrderByItem.asc(ordinality)],
    );
    const aggregateQuery = SelectAst.from(
      FunctionSource.of('unnest', [boundArray], {
        alias: ARRAY_ELEMENT_ALIAS,
        columnAliases: [ARRAY_VALUE_COLUMN, ARRAY_ORDINALITY_COLUMN],
      }).withOrdinality(),
    ).withProjection([ProjectionItem.of(ARRAY_VALUE_COLUMN, aggregate)]);
    const arrayResult = CaseExpr.of(
      [{ condition: NullCheckExpr.isNull(boundArray), value: LiteralExpr.of(null) }],
      SubqueryExpr.of(aggregateQuery),
    );
    const inputBinding = SelectAst.noFrom().withProjection([
      ProjectionItem.of(ARRAY_VALUE_COLUMN, expression),
    ]);

    return SubqueryExpr.of(
      SelectAst.from(DerivedTableSource.as(ARRAY_INPUT_ALIAS, inputBinding)).withProjection([
        ProjectionItem.of(ARRAY_VALUE_COLUMN, arrayResult),
      ]),
    );
  }

  projectJson(expression: ProjectionExpr, ref: CodecRef): ProjectionExpr {
    const params = this.validateParams(ref);
    return ref.many === true
      ? this.jsonArrayProjection(expression, params)
      : this.jsonProjection(expression, params);
  }

  private validateParams(ref: CodecRef): P {
    return blindCast<
      P,
      'validateCodecTypeParams synchronously validates this descriptor schema before the typed hook'
    >(validateCodecTypeParams(this, withCopiedParams(ref)));
  }
}

type DescriptorParams<D extends AnyCodecDescriptorTemplate> =
  D extends CodecDescriptorTemplate<infer P> ? P : never;

/** The codec the family descriptor's factory builds, which a `factory` option's codec extends. */
type DescriptorCodec<D extends AnyCodecDescriptorTemplate> = ReturnType<ReturnType<D['factory']>>;

export interface PostgresCodecOptions<
  P,
  C extends Codec<string, readonly CodecTrait[], unknown, unknown> = Codec<
    string,
    readonly CodecTrait[],
    unknown,
    unknown
  >,
> {
  /**
   * The data type the adapted codec represents here. A template names none; this target does. The
   * adapted codec's parameter schema is this data type's, not the template's.
   */
  readonly dataType: DataType;
  /** Renders the literal of the value the codec reads from a stored value of `dataType`. A family template renders no literal, because only the target knows the form its data type stores a value in, so the adapted codec renders with this and never with a renderer on the template. */
  readonly renderValueLiteral?: (value: JsonValue, side: 'output' | 'input') => string | undefined;
  readonly jsonProjection: (expression: ProjectionExpr, params: P) => ProjectionExpr;
  readonly jsonArrayProjection?: (expression: ProjectionExpr, params: P) => ProjectionExpr;
  /**
   * Builds the codec: the family codec, or a subclass with PostgreSQL's own wire rules, constructed with `dataType` and the column's parameters, because a family template names no data type and so builds no codec of its own.
   */
  readonly factory: (
    descriptor: PostgresCodecDescriptor<P>,
    dataType: DataType,
    params: P,
  ) => (ctx: CodecInstanceContext) => C;
}

export type AdaptedPostgresCodecDescriptor<D extends AnyCodecDescriptorTemplate> = Pick<
  D,
  keyof CodecDescriptorTemplate<DescriptorParams<D>>
> &
  Pick<CodecDescriptor, 'dataType'> &
  Pick<AnyPostgresCodecDescriptor, 'descriptorKind' | 'projectJson'> & {
    readonly jsonType: JsonType;
  };

class PostgresCodecDescriptorAdapter<
  D extends AnyCodecDescriptorTemplate & { readonly jsonType: JsonType },
> extends PostgresCodecDescriptor<DescriptorParams<D>> {
  override readonly dataType: DataTypeId;
  override readonly jsonType: JsonType;
  override readonly codecId: string;
  override readonly traits: readonly CodecTrait[];
  override readonly paramsSchema: StandardSchemaV1<DescriptorParams<D>> | undefined;
  override readonly renderOutputType?: (params: DescriptorParams<D>) => string | undefined;
  override readonly renderInputType?: (params: DescriptorParams<D>) => string | undefined;
  override readonly renderValueLiteral?: (
    value: JsonValue,
    side: 'output' | 'input',
  ) => string | undefined;
  declare readonly enumRefusal?: string;
  override readonly factory: (
    params: DescriptorParams<D>,
  ) => (ctx: CodecInstanceContext) => Codec<string, readonly CodecTrait[], unknown, unknown>;

  constructor(
    descriptor: D,
    private readonly options: PostgresCodecOptions<DescriptorParams<D>>,
  ) {
    super();
    this.dataType = options.dataType.id;
    this.jsonType = descriptor.jsonType;
    this.codecId = descriptor.codecId;
    this.traits = descriptor.traits;
    this.paramsSchema = blindCast<
      StandardSchemaV1<DescriptorParams<D>> | undefined,
      'the data type the codec represents declares the parameters the codec takes'
    >(options.dataType.params);
    this.factory = (params) => options.factory(this, options.dataType, params);

    const renderOutputType = descriptor.renderOutputType;
    if (renderOutputType !== undefined) {
      this.renderOutputType = (params) => renderOutputType.call(descriptor, params);
    }

    const renderInputType = descriptor.renderInputType;
    if (renderInputType !== undefined) {
      this.renderInputType = (params) => renderInputType.call(descriptor, params);
    }

    if (descriptor.renderValueLiteral !== undefined) {
      throw new InvariantError(
        `${descriptor.codecId} is a family codec template with its own renderValueLiteral. A family template renders no literal, because only the target knows the form its data type stores a value in; pass renderValueLiteral in the options instead.`,
      );
    }
    if (options.renderValueLiteral !== undefined) {
      this.renderValueLiteral = options.renderValueLiteral;
    }

    if (descriptor.enumRefusal !== undefined) {
      this.enumRefusal = descriptor.enumRefusal;
    }
  }

  protected override jsonProjection(
    expression: ProjectionExpr,
    params: DescriptorParams<D>,
  ): ProjectionExpr {
    return this.options.jsonProjection(expression, params);
  }

  protected override jsonArrayProjection(
    expression: ProjectionExpr,
    params: DescriptorParams<D>,
  ): ProjectionExpr {
    return this.options.jsonArrayProjection === undefined
      ? super.jsonArrayProjection(expression, params)
      : this.options.jsonArrayProjection(expression, params);
  }
}

export function postgresCodec<
  D extends AnyCodecDescriptorTemplate & { readonly jsonType: JsonType },
>(
  descriptor: D,
  options: PostgresCodecOptions<DescriptorParams<D>, DescriptorCodec<D>>,
): AdaptedPostgresCodecDescriptor<D> {
  return blindCast<
    AdaptedPostgresCodecDescriptor<D>,
    'the adapter delegates every ordinary descriptor member while adding the validated PostgreSQL protocol'
  >(new PostgresCodecDescriptorAdapter(descriptor, options));
}

export function definePostgresCodecs<
  const Descriptors extends readonly AnyPostgresCodecDescriptor[],
>(descriptors: Descriptors): Descriptors {
  return descriptors;
}

export function isPostgresCodecDescriptor(value: unknown): value is AnyPostgresCodecDescriptor {
  return (
    typeof value === 'object' &&
    value !== null &&
    'descriptorKind' in value &&
    value.descriptorKind === POSTGRES_CODEC_DESCRIPTOR_KIND &&
    'codecId' in value &&
    typeof value.codecId === 'string' &&
    'traits' in value &&
    Array.isArray(value.traits) &&
    'paramsSchema' in value &&
    (value.paramsSchema === undefined ||
      (isObjectLike(value.paramsSchema) &&
        '~standard' in value.paramsSchema &&
        isObjectLike(value.paramsSchema['~standard']) &&
        'validate' in value.paramsSchema['~standard'] &&
        typeof value.paramsSchema['~standard'].validate === 'function')) &&
    'isParameterized' in value &&
    typeof value.isParameterized === 'boolean' &&
    'factory' in value &&
    typeof value.factory === 'function' &&
    'projectJson' in value &&
    typeof value.projectJson === 'function' &&
    (!('jsonType' in value) || isJsonType(value.jsonType))
  );
}

function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

export interface PostgresCodecDescriptorRegistry {
  descriptorFor(codecId: string): AnyPostgresCodecDescriptor | undefined;
  values(): IterableIterator<AnyPostgresCodecDescriptor>;
}

class PostgresCodecDescriptorRegistryImpl implements PostgresCodecDescriptorRegistry {
  readonly #descriptors: ReadonlyMap<string, AnyPostgresCodecDescriptor>;

  constructor(descriptors: ReadonlyMap<string, AnyPostgresCodecDescriptor>) {
    this.#descriptors = descriptors;
    Object.freeze(this);
  }

  descriptorFor(codecId: string): AnyPostgresCodecDescriptor | undefined {
    return this.#descriptors.get(codecId);
  }

  *values(): IterableIterator<AnyPostgresCodecDescriptor> {
    yield* this.#descriptors.values();
  }
}

export function buildPostgresCodecDescriptorRegistry(
  descriptors: ReadonlyArray<unknown>,
): PostgresCodecDescriptorRegistry {
  const byId = new Map<string, AnyPostgresCodecDescriptor>();

  for (const descriptor of descriptors) {
    if (!isPostgresCodecDescriptor(descriptor)) {
      const codecId = candidateCodecId(descriptor);
      throw structuredError(
        'RUNTIME.CODEC_DESCRIPTOR_INVALID',
        `Codec descriptor '${codecId}' is not a valid PostgreSQL codec descriptor.`,
        {
          why: 'PostgreSQL codec registries require the postgres-codec discriminant and complete target descriptor methods.',
          fix: 'Extend PostgresCodecDescriptor or adapt a generic descriptor with postgresCodec().',
          meta: { codecId },
        },
      );
    }

    if (byId.has(descriptor.codecId)) {
      throw structuredError(
        'RUNTIME.DUPLICATE_CODEC',
        `Duplicate PostgreSQL codec descriptor id '${descriptor.codecId}'.`,
        {
          why: 'Each codecId must resolve to exactly one PostgreSQL descriptor during registry composition.',
          fix: 'Remove the duplicate target, adapter, or extension contribution.',
          meta: { codecId: descriptor.codecId, target: 'postgres' },
        },
      );
    }

    byId.set(descriptor.codecId, descriptor);
  }

  return new PostgresCodecDescriptorRegistryImpl(byId);
}

function candidateCodecId(value: unknown): string {
  return typeof value === 'object' &&
    value !== null &&
    'codecId' in value &&
    typeof value.codecId === 'string'
    ? value.codecId
    : '<unknown>';
}
