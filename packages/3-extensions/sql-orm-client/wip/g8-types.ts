import type { Contract } from '@internal/contract/types';
import type { CodecRef, CodecTrait } from '@internal/framework-components/codec';
import type {
  ExtractAggregateTypes,
  ExtractCodecTypes,
  ExtractFieldInputTypes,
  ExtractFieldOutputTypes,
  ExtractQueryOperationTypes,
  HasExecutionCreateDefault,
  IsOptionalCreateColumn,
  QueryOperationNames,
  QueryOperationOverloads,
  QueryOperationsNamed,
  QueryOperationTypesBase,
  SqlStorage,
  StorageColumn,
} from '@internal/sql-contract/types';
import {
  type AnyExpression,
  type BinaryOp,
  type ColumnRef,
  type LimitOffsetValue,
  ListExpression,
  type LockingClause,
  NullCheckExpr,
  type OrderByItem,
  type OrderByNulls,
  ParamRef,
  type AggregateFn as SqlAggregateFn,
  type SqlTransactionOptions,
  type WhereArg,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import {
  type CodecExpression,
  type CodecTypesBase,
  type Expression,
  isExpression,
  type ListScopeField,
  type RawSqlInterpolation,
} from '@internal/sql-relational-core/expression';
import type {
  BooleanCodecId,
  BuiltinFunctions,
  FunctionCondition,
} from '@internal/sql-relational-core/functions';
import type {
  IndexReference,
  TableIndexReferences,
} from '@internal/sql-relational-core/index-reference';
import type { NumericOperationEntry } from '@internal/sql-relational-core/query-operations';
import type { ComputeColumnJsType, RuntimeScope } from '@internal/sql-relational-core/types';
import type { ActivitySourceTarget } from '@internal/sql-runtime';
import { listParameterElementsMayBeNull } from '@internal/sql-runtime/family-wiring';
import { ifDefined } from '@internal/utils/defined';
import type { NonExhaustive } from '@internal/utils/types';
import type { CollectionTables } from './collection-tables';
import type { HasRow, TypeState } from './collection-types';
import { checkedOrderByItem } from './order-by-guards';
import { ormError } from './orm-errors';
import { predicateComparison } from './predicate-comparison';
import { predicateExpression } from './predicate-expression';
import type { AliasedTable } from './table-scope';

export interface IncludeScalar<Result> extends HasRow<Result> {
  readonly kind: 'includeScalar';
  /** An operation name from the contract's emitted aggregate map — an open vocabulary. */
  readonly fn: string;
  /** The column reduced, with the alias of the table that holds it, such as the own table of the variant the related collection is narrowed to. */
  readonly column?: ColumnRef;
  readonly state: CollectionState;
}

export interface IncludeRowsBranch {
  readonly kind: 'rows';
  readonly state: CollectionState;
}

export interface IncludeScalarBranch {
  readonly kind: 'scalar';
  readonly selector: IncludeScalar<unknown>;
}

export type IncludeCombineBranch = NonExhaustive<IncludeRowsBranch | IncludeScalarBranch, 'kind'>;

export interface IncludeCombine<ResultShape extends Record<string, unknown>>
  extends HasRow<ResultShape> {
  readonly kind: 'includeCombine';
  readonly branches: Readonly<Record<string, IncludeCombineBranch>>;
}

export interface IncludeThroughDescriptor {
  readonly table: string;
  /** Namespace the junction table lives in, as declared in the contract. */
  readonly namespaceId: string;
  /** FK columns in the junction table that point to the parent. */
  readonly parentColumns: readonly string[];
  /** FK columns in the junction table that point to the target (child). */
  readonly childColumns: readonly string[];
  /** PK columns in the target table that the junction's childColumns reference. */
  readonly targetColumns: readonly string[];
  /** Resolved column names in the parent table that junction.parentColumns reference. */
  readonly parentLocalColumns: readonly string[];
}

export interface IncludeExpr {
  readonly relationName: string;
  /** The name the include's value has in a storage row: `relationName` shortened to 63 bytes, and numbered when a column of the table, a variant column's label or another include has that name in any case. */
  readonly alias: string;
  readonly relatedModelName: string;
  readonly relatedNamespaceId: string;
  readonly relatedTableName: string;
  readonly localVariantValue?: string;
  /** The variant whose own table holds `targetColumns`; the related model's table does when absent. */
  readonly targetVariantValue?: string;
  /** Target-side join columns, positionally paired with `localColumns`. */
  readonly targetColumns: readonly string[];
  /** Local-side join columns, positionally paired with `targetColumns`. */
  readonly localColumns: readonly string[];
  readonly cardinality: RelationCardinalityTag | undefined;
  readonly through?: IncludeThroughDescriptor;
  readonly junction?: AliasedTable;
  readonly nested: CollectionState;
  readonly scalar: IncludeScalar<unknown> | undefined;
  readonly combine: Readonly<Record<string, IncludeCombineBranch>> | undefined;
}

export interface CollectionState {
  readonly tables: CollectionTables;
  readonly filters: readonly AnyExpression[];
  readonly includes: readonly IncludeExpr[];
  readonly orderBy: readonly OrderByItem[] | undefined;
  readonly cursor: Readonly<Record<string, unknown>> | undefined;
  readonly distinct: readonly ColumnRef[] | undefined;
  readonly distinctOn: readonly ColumnRef[] | undefined;
  readonly selectedFields: readonly string[] | undefined;
  readonly limit: LimitOffsetValue | undefined;
  readonly offset: LimitOffsetValue | undefined;
  readonly variantValue: string | undefined;
  /** The discriminator filter `variant()` added to `filters`, which the contract implies, apart from the caller's own filters. */
  readonly variantFilter: AnyExpression | undefined;
  readonly locking: ReadonlyArray<LockingClause> | undefined;
  /** Whether `where(all())` said that a write covers every row. */
  readonly whereAll: boolean;
  /** Whether `where` was called, also when it added no condition, as `where({})` does. */
  readonly whereCalled: boolean;
}

export function emptyState(tables: CollectionTables): CollectionState {
  return {
    tables,
    filters: [],
    includes: [],
    orderBy: undefined,
    cursor: undefined,
    distinct: undefined,
    distinctOn: undefined,
    selectedFields: undefined,
    limit: undefined,
    offset: undefined,
    variantValue: undefined,
    variantFilter: undefined,
    locking: undefined,
    whereAll: false,
    whereCalled: false,
  };
}

/**
 * `GroupedCollection`'s own post-group chain — orders/pages the grouped rows
 * themselves. Kept separate from {@link CollectionState}: pre-group and
 * post-group clauses are different clauses at different levels, and merging
 * them into one state is the defect this shape exists to prevent.
 */
export interface GroupPagingState {
  readonly orderBy: readonly OrderByItem[];
  readonly limit: LimitOffsetValue | undefined;
  readonly offset: LimitOffsetValue | undefined;
}

export function emptyGroupPagingState(): GroupPagingState {
  return { orderBy: [], limit: undefined, offset: undefined };
}

export interface CollectionTypeState {
  readonly hasOrderBy: boolean;
  readonly hasWhere: boolean;
  readonly variantValue: string | undefined;
  /**
   * The namespace coordinate this collection resolves at — set by the
   * `orm.<ns>.<Model>` facet so the create/update/where input types (and the
   * read row) resolve the model's fields within its namespace. `never` for a
   * directly-constructed collection (resolution falls back to the model's own
   * `storage.namespaceId`). Carried in the type state so it survives chaining
   * (`.where(...)`, `.variant(...)`, …) automatically.
   */
  readonly nsId: string;
}

export type RelationCardinalityTag = '1:1' | 'N:1' | '1:N' | 'N:M';

export type DefaultCollectionTypeState = {
  readonly hasOrderBy: boolean;
  readonly hasWhere: boolean;
  readonly variantValue: undefined;
  readonly nsId: never;
};

export type WithNsId<State extends CollectionTypeState, NsId extends string> = Omit<
  State,
  'nsId'
> & { readonly nsId: NsId };

export interface RuntimeConnection extends RuntimeScope {
  release(): Promise<void>;
  transaction(options?: SqlTransactionOptions): Promise<RuntimeTransaction>;
}

export interface RuntimeTransaction extends RuntimeScope {
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

/** What the ORM sends its statements to. It must carry an `activitySource` member, as the SQL runtime's queryables, connections, transactions and activity handles do: every terminal method starts an `orm-call` activity through it, and a terminal method on a queryable without one fails with `ORM.ACTIVITY_SOURCE_MISSING`. The member is optional in this type only because the public runtime types do not show it. */
export interface RuntimeQueryable extends RuntimeScope, Partial<ActivitySourceTarget> {
  connection?(): Promise<RuntimeConnection>;
}

export interface CollectionQueryable extends RuntimeQueryable {
  transaction?<R>(
    fn: (tx: RuntimeScope) => PromiseLike<R>,
    options?: SqlTransactionOptions,
  ): Promise<R>;
  inTransaction?(): boolean;
}

export interface CollectionContext<TContract extends Contract<SqlStorage>> {
  readonly runtime: RuntimeQueryable;
  readonly implicitTransactionOptions?: SqlTransactionOptions | undefined;
  readonly context: ExecutionContext<TContract>;
}

export interface CallContext<TContract extends Contract<SqlStorage>>
  extends CollectionContext<TContract> {
  readonly runtime: CollectionQueryable;
}

type PredicateOperand<T, CodecId extends string> =
  | T
  | Expression<{ codecId: CodecId; nullable: false; many?: never }>;

type HasComparisonMethods = { isNull(): unknown };

type NullableColumnOperand<CodecId extends string> = Expression<{
  codecId: CodecId;
  nullable: boolean;
  many?: never;
}> &
  HasComparisonMethods;

/** A prepared list parameter that `in` and `notIn` on a scalar field accept: of the field's codec, and neither the list nor its elements null. */
export type ListParameterOperand<CodecId extends string> = Expression<
  ListScopeField<CodecId, false, false>
>;

type FieldCondition<TContract extends Contract<SqlStorage>, N extends boolean> = CodecField<
  TContract,
  BooleanCodecIdOf<ExtractCodecTypes<TContract>>,
  true extends N ? true : false
>;

/** The comparison methods that return the Boolean field, `CodecField` of the contract's boolean codec, nullable when the field or an operand is, except `isNull`, `isNotNull`, and `eq` and `neq` with `null`, which never are. A field of the model accessor uses these, so its comparison is accepted as a filter and wherever an expression of that codec is. */
type TypedComparisonMethodFns<
  T,
  CodecId extends string,
  ListOperand,
  TContract extends Contract<SqlStorage>,
  FieldNullable extends boolean,
> = {
  eq: EqualityCondition<T, CodecId, TContract, FieldNullable>;
  neq: EqualityCondition<T, CodecId, TContract, FieldNullable>;
  gt: OrderCondition<T, CodecId, TContract, FieldNullable>;
  lt: OrderCondition<T, CodecId, TContract, FieldNullable>;
  gte: OrderCondition<T, CodecId, TContract, FieldNullable>;
  lte: OrderCondition<T, CodecId, TContract, FieldNullable>;
  like(
    pattern:
      | PredicateOperand<string, CodecId>
      // No value has this type. It is written out, not named, so that TypeScript prints its key in the error for an operand that may be undefined.
      | {
          readonly 'if this value may be undefined, check it before the query, or put the whole where inside with()': never;
        },
  ): FieldCondition<TContract, FieldNullable>;
  in: MembershipCondition<T, TContract, FieldNullable, ListOperand>;
  notIn: MembershipCondition<T, TContract, FieldNullable, ListOperand>;
  isNull(): FieldCondition<TContract, false>;
  isNotNull(): FieldCondition<TContract, false>;
  asc: Orderable['asc'];
  desc: Orderable['desc'];
};

type EqualityCondition<
  T,
  CodecId extends string,
  TContract extends Contract<SqlStorage>,
  FieldNullable extends boolean,
> = {
  method(value: Extract<T, null>): FieldCondition<TContract, false>;
  method(value: Exclude<T, null>): FieldCondition<TContract, FieldNullable>;
  method(
    value:
      | T
      | Expression<{ codecId: CodecId; nullable: boolean; many?: never }>
      // No value has this type. It is written out, not named, so that TypeScript prints its key in the error for an operand that may be undefined.
      | {
          readonly 'if this value may be undefined, check it before the query, or put the whole where inside with()': never;
        },
  ): FieldCondition<TContract, true>;
}['method'];

type OrderCondition<
  T,
  CodecId extends string,
  TContract extends Contract<SqlStorage>,
  FieldNullable extends boolean,
> = {
  method(value: Exclude<T, null>): FieldCondition<TContract, FieldNullable>;
  method(
    value:
      | T
      | NullableColumnOperand<CodecId>
      // No value has this type. It is written out, not named, so that TypeScript prints its key in the error for an operand that may be undefined.
      | {
          readonly 'if this value may be undefined, check it before the query, or put the whole where inside with()': never;
        },
  ): FieldCondition<TContract, true>;
}['method'];

type MembershipCondition<
  T,
  TContract extends Contract<SqlStorage>,
  FieldNullable extends boolean,
  ListOperand,
> = {
  method(
    values: readonly Exclude<T, null>[] | ListOperand,
  ): FieldCondition<TContract, FieldNullable>;
  method(
    values: readonly (
      | T
      // No value has this type. It is written out, not named, so that TypeScript prints its key in the error for an item that may be undefined.
      | {
          readonly 'if this value may be undefined, check it before the query, or put the whole where inside with()': never;
        }
    )[],
  ): FieldCondition<TContract, true>;
}['method'];

export type ComparisonMethodFns<
  T,
  CodecId extends string = never,
  ListOperand = never,
  TContract extends Contract<SqlStorage> = never,
  FieldNullable extends boolean = boolean,
> = [TContract] extends [never]
  ? UntypedComparisonMethodFns<T, CodecId, ListOperand>
  : TypedComparisonMethodFns<T, CodecId, ListOperand, TContract, FieldNullable>;

/** The comparison methods that return a syntax-tree node, which has no codec and no nullability and is accepted only as a filter. The comparisons of `having` use these. */
type UntypedComparisonMethodFns<T, CodecId extends string, ListOperand> = {
  eq(value: T | Expression<{ codecId: CodecId; nullable: boolean; many?: never }>): AnyExpression;
  neq(value: T | Expression<{ codecId: CodecId; nullable: boolean; many?: never }>): AnyExpression;
  gt(value: T | NullableColumnOperand<CodecId>): AnyExpression;
  lt(value: T | NullableColumnOperand<CodecId>): AnyExpression;
  gte(value: T | NullableColumnOperand<CodecId>): AnyExpression;
  lte(value: T | NullableColumnOperand<CodecId>): AnyExpression;
  // LIKE takes a non-null string pattern, even when the field type T is nullable.
  like(pattern: PredicateOperand<string, CodecId>): AnyExpression;
  in(values: readonly T[] | ListOperand): AnyExpression;
  notIn(values: readonly T[] | ListOperand): AnyExpression;
  isNull(): AnyExpression;
  isNotNull(): AnyExpression;
  asc: Orderable['asc'];
  desc: Orderable['desc'];
};

export type OrderOptions = {
  readonly nulls?: OrderByNulls;
};

/** A value the collection can order by: `asc`/`desc`, optionally placing nulls first or last. */
export type Orderable = {
  asc(options?: OrderOptions): OrderByItem;
  desc(options?: OrderOptions): OrderByItem;
};

/**
 * Trait-gated comparison methods. Only methods whose required traits are all present in `Traits` are included.
 *
 * - `traits: []` → always available (isNull, isNotNull)
 */
export type ComparisonMethods<
  T,
  Traits,
  CodecId extends string = never,
  ListOperand = never,
  TContract extends Contract<SqlStorage> = never,
  FieldNullable extends boolean = boolean,
> = {
  [K in keyof ComparisonMethodsMeta as [ComparisonMethodsMeta[K]['traits'][number]] extends [Traits]
    ? K
    : never]: ComparisonMethodFns<
    PredicateOperand<T, CodecId>,
    CodecId,
    ListOperand,
    TContract,
    FieldNullable
  >[K];
};

type OperationResult<
  TContract extends Contract<SqlStorage>,
  CodecId extends string,
  Nullable extends boolean,
> = CodecId extends keyof ExtractCodecTypes<TContract>
  ? CodecField<TContract, CodecId, Nullable>
  : Expression<{ codecId: CodecId; nullable: Nullable }> &
      ComparisonMethods<unknown, never, CodecId, never, TContract, Nullable>;

/**
 * Builds the ORM column-method signature for an operation.
 *
 * - User args: drops the impl's first parameter (the column is bound at access time) and forwards the rest unchanged. Each remaining arg keeps its authored `CodecExpression` / `TraitExpression` shape — so callers can pass a raw JS value, another column handle (which itself implements `Expression`), or `null` when nullable.
 * - Return: the `CodecField` of the return codec, which for a predicate op is the Boolean field.
 * - Nullability: the impl's last two overloads are read, which take a field: the first of them takes operands that cannot be null, the last operands of any nullability. On a field that cannot be null the method keeps both, so its result is nullable when an argument is. On any other field, and for an impl whose results are all nullable, it is always nullable. TypeScript repeats a single signature, which gives a method with one.
 */
type QueryOperationMethod<
  Op,
  TContract extends Contract<SqlStorage>,
  ReceiverNullable extends boolean,
> = Op extends {
  readonly impl: {
    (
      first: never,
      ...rest: infer NonNullArgs extends readonly unknown[]
    ): {
      readonly returnType: { readonly nullable: infer FirstNullable };
    };
    (
      first: never,
      ...rest: infer Args extends readonly unknown[]
    ): {
      readonly returnType: {
        readonly codecId: infer CodecId extends string;
        readonly nullable: infer LastNullable;
      };
    };
  };
}
  ? [ReceiverNullable, FirstNullable] extends [false, false]
    ? [LastNullable] extends [false]
      ? (...args: Args) => OperationResult<TContract, CodecId, false>
      : {
          (...args: NonNullArgs): OperationResult<TContract, CodecId, false>;
          (...args: Args): OperationResult<TContract, CodecId, true>;
        }
    : (...args: Args) => OperationResult<TContract, CodecId, true>
  : never;

/**
 * The operations whose `self` dispatch hint reaches a field of the codec, whose traits are `Traits`. A codec hint matches by identity; a trait hint matches when the codec has every trait it names.
 */
type MatchingOperations<OT, CodecId extends string, Traits> = OT extends unknown
  ? {
      [Name in keyof OT as string extends Name
        ? never
        : OT[Name] extends {
              readonly self: { readonly codecId: CodecId } | { readonly traits: readonly Traits[] };
            }
          ? Name
          : never]: OT[Name];
    }
  : never;

type MatchingNames<M> = M extends unknown ? keyof M & string : never;

type MatchingNamed<M, Name extends string> = M extends unknown
  ? Name extends keyof M
    ? M[Name]
    : never
  : never;

type CodecOperationsOf<M, TContract extends Contract<SqlStorage>, Nullable extends boolean> = {
  [Name in MatchingNames<M>]: QueryOperationMethod<MatchingNamed<M, Name>, TContract, Nullable>;
};

/** The column methods every package's operations give a field of the codec. */
type CodecOperations<
  TContract extends Contract<SqlStorage>,
  CodecId extends string,
  Nullable extends boolean,
> = CodecOperationsOf<
  MatchingOperations<
    ExtractQueryOperationTypes<TContract>,
    CodecId,
    CodecTraits<TContract, CodecId>
  >,
  TContract,
  Nullable
>;

type FieldOperations<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
  ModelName extends string,
  FieldName extends string,
> =
  FieldCodecId<TContract, ModelName, FieldName, NsId> extends infer CodecId extends string
    ? CodecOperations<TContract, CodecId, FieldNullable<TContract, ModelName, FieldName, NsId>>
    : unknown;

type CodecTraits<
  TContract extends Contract<SqlStorage>,
  CodecId extends string,
> = CodecId extends keyof ExtractCodecTypes<TContract>
  ? ExtractCodecTypes<TContract>[CodecId] extends { readonly traits: infer T }
    ? T
    : never
  : never;

type CodecInput<
  TContract extends Contract<SqlStorage>,
  CodecId extends string,
> = CodecId extends keyof ExtractCodecTypes<TContract>
  ? ExtractCodecTypes<TContract>[CodecId] extends { readonly input: infer I }
    ? I
    : unknown
  : unknown;

/**
 * The model accessor's type for any field with the codec `CodecId` and the given nullability. A function of `{ deletedAt: CodecField<Contract, 'pg/timestamptz-temporal@1', true> }` is a `where` callback for every model with such a field. Values are checked against the codec's input type, as they are for a model's own fields.
 */
export type CodecField<
  TContract extends Contract<SqlStorage>,
  CodecId extends keyof ExtractCodecTypes<TContract> & string,
  Nullable extends boolean = false,
> = Expression<{ codecId: CodecId; nullable: Nullable }> &
  ComparisonMethods<
    CodecInput<TContract, CodecId> | (Nullable extends true ? null : never),
    CodecTraits<TContract, CodecId>,
    CodecId,
    ListParameterOperand<CodecId>,
    TContract,
    Nullable
  > &
  CodecOperations<TContract, CodecId, Nullable>;

/** The model accessor's type for a list field whose elements have the codec `CodecId`, as a fragment for any model declares it with `.many()`, or with `.many({ elementsNullable: true })` when `ElementNullable` is `true`. */
export type CodecListField<
  TContract extends Contract<SqlStorage>,
  CodecId extends keyof ExtractCodecTypes<TContract> & string,
  Nullable extends boolean = false,
  ElementNullable extends boolean = false,
> = Expression<{ codecId: CodecId; nullable: Nullable }> &
  ComparisonMethods<
    | ReadonlyArray<CodecInput<TContract, CodecId> | (ElementNullable extends true ? null : never)>
    | (Nullable extends true ? null : never),
    CodecTraits<TContract, CodecId>,
    CodecId,
    never,
    TContract,
    Nullable
  > &
  CodecOperations<TContract, CodecId, Nullable>;

function param(codec: CodecRef | undefined, value: unknown): AnyExpression {
  const expression = predicateExpression(value);
  if (expression !== undefined) return expression;
  if (codec === undefined) return ParamRef.of(value);
  return ParamRef.of(value, { codec });
}

function paramList(codec: CodecRef | undefined, values: readonly unknown[]): ListExpression {
  return ListExpression.of(values.map((value) => param(codec, value)));
}

// never[] is intentional: factories have heterogeneous signatures (value: unknown, values: readonly unknown[], pattern: string, etc.) but are only called through the typed ComparisonMethodFns interface, never through this type directly.
type MethodFactory = (
  left: AnyExpression,
  codec: CodecRef | undefined,
) => (...args: never[]) => unknown;

type ComparisonMethodMeta = {
  readonly traits: readonly CodecTrait[];
  readonly create: MethodFactory;
};

function scalarComparisonMethod(op: BinaryOp) {
  return ((left, codec) => (value: unknown) => {
    if (value === null && (op === 'eq' || op === 'neq')) {
      return op === 'eq' ? NullCheckExpr.isNull(left) : NullCheckExpr.isNotNull(left);
    }
    return predicateComparison(op, left, param(codec, value));
  }) satisfies MethodFactory;
}

function listComparisonMethod(op: BinaryOp) {
  return ((left, codec) => (values: unknown) => {
    const list = predicateExpression(values);
    if (list === undefined) {
      if (Array.isArray(values)) return predicateComparison(op, left, paramList(codec, values));
      throw ormError(
        'ORM.FILTER_UNSUPPORTED',
        `ORM ${op} takes an array of values or a list parameter`,
        { meta: { op } },
      );
    }
    if (codec?.many === true) {
      throw ormError(
        'ORM.FILTER_UNSUPPORTED',
        `ORM ${op} on a list field does not take a list expression; it compares the whole list with each value of a fixed list`,
        { meta: { op } },
      );
    }
    if (!isExpression(values) || values.returnType.many !== true) {
      throw ormError(
        'ORM.FILTER_UNSUPPORTED',
        `ORM ${op} takes an array of values or a list parameter; it was given an expression of one value`,
        { meta: { op } },
      );
    }
    if (listParameterElementsMayBeNull(values)) {
      const parameter = list.kind === 'prepared-param-ref' ? list.name : undefined;
      const operand =
        parameter === undefined ? 'a list expression' : `list parameter "${parameter}",`;
      throw ormError(
        'ORM.FILTER_UNSUPPORTED',
        `ORM ${op} does not take ${operand} whose elements may be null: a null element makes notIn exclude every row`,
        { meta: { op, ...ifDefined('parameter', parameter) } },
      );
    }
    return predicateComparison(op, left, list);
  }) satisfies MethodFactory;
}

/**
 * Declares trait requirements and runtime factory for each comparison method.
 *
 * - `traits: []` means "no trait required" — always available
 * - Multi-trait: `traits: ['equality', 'order']` means BOTH traits are required
 */
export const COMPARISON_METHODS_META = {
  eq: {
    traits: ['equality'],
    create: scalarComparisonMethod('eq'),
  },
  neq: {
    traits: ['equality'],
    create: scalarComparisonMethod('neq'),
  },
  in: {
    traits: ['equality'],
    create: listComparisonMethod('in'),
  },
  notIn: {
    traits: ['equality'],
    create: listComparisonMethod('notIn'),
  },
  gt: {
    traits: ['order'],
    create: scalarComparisonMethod('gt'),
  },
  lt: {
    traits: ['order'],
    create: scalarComparisonMethod('lt'),
  },
  gte: {
    traits: ['order'],
    create: scalarComparisonMethod('gte'),
  },
  lte: {
    traits: ['order'],
    create: scalarComparisonMethod('lte'),
  },
  like: {
    traits: ['textual'],
    create: scalarComparisonMethod('like'),
  },
  asc: {
    traits: ['order'],
    create: (left) => (options?: OrderOptions) => checkedOrderByItem('asc', left, options),
  },
  desc: {
    traits: ['order'],
    create: (left) => (options?: OrderOptions) => checkedOrderByItem('desc', left, options),
  },
  isNull: {
    traits: [],
    create: (left) => () => NullCheckExpr.isNull(left),
  },
  isNotNull: {
    traits: [],
    create: (left) => () => NullCheckExpr.isNotNull(left),
  },
} as const satisfies Record<keyof ComparisonMethodFns<unknown>, ComparisonMethodMeta>;

type ComparisonMethodsMeta = typeof COMPARISON_METHODS_META;

type DomainNamespaceId<TContract extends Contract<SqlStorage>> =
  keyof TContract['domain']['namespaces'] & string;

export type RelationPredicate<
  TContract extends Contract<SqlStorage>,
  NsId extends DomainNamespaceId<TContract>,
  ModelName extends string,
  VariantValue extends string | undefined = undefined,
> = (
  model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
  tools: ModelCallbackTools<TContract, ModelName, NsId, VariantValue>,
) => Condition<TContract>;

export type RelationPredicateInput<
  TContract extends Contract<SqlStorage>,
  NsId extends DomainNamespaceId<TContract>,
  ModelName extends string,
  VariantValue extends string | undefined = undefined,
> = RelationPredicate<TContract, NsId, ModelName, VariantValue> | Record<string, unknown>;

type CheckedRelationPredicateInput<
  TContract extends Contract<SqlStorage>,
  NsId extends DomainNamespaceId<TContract>,
  ModelName extends string,
  Given,
  VariantValue extends string | undefined,
> =
  | RelationPredicate<TContract, NsId, ModelName, VariantValue>
  | CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, NsId, ModelName, VariantValue>,
      {
        readonly 'this value may be undefined; if it is required, check it before the query; if the condition is optional, put the whole relation condition inside with(), which then matches more rows; to match rows that have no value, pass null': never;
      }
    >;

export type RelationFilterAccessor<
  TContract extends Contract<SqlStorage>,
  RelatedNsId extends DomainNamespaceId<TContract>,
  RelatedModelName extends string,
  VariantValue extends string | undefined = undefined,
> = {
  some(): AnyExpression;
  some<Given extends object>(
    predicate: CheckedRelationPredicateInput<
      TContract,
      RelatedNsId,
      RelatedModelName,
      Given,
      VariantValue
    >,
  ): AnyExpression;
  every<Given extends object>(
    predicate: CheckedRelationPredicateInput<
      TContract,
      RelatedNsId,
      RelatedModelName,
      Given,
      VariantValue
    >,
  ): AnyExpression;
  none(): AnyExpression;
  none<Given extends object>(
    predicate: CheckedRelationPredicateInput<
      TContract,
      RelatedNsId,
      RelatedModelName,
      Given,
      VariantValue
    >,
  ): AnyExpression;
};

type RelationAccessorMethodName =
  | keyof RelationFilterAccessor<Contract<SqlStorage>, never, string>
  | 'count';

type IsOrderable<Traits> = ['order'] extends [Traits] ? true : false;

type OrderableFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
> = {
  [K in keyof FieldsOf<TContract, ModelName, NsId> & string as IsOrderable<
    FieldTraits<TContract, ModelName, K, NsId>
  > extends true
    ? K
    : never]: Orderable;
};

/** The fields of a model whose codec has the `order` trait. */
export type OrderableFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> =
  | (keyof OrderableFields<TContract, ModelName, NsId> & string)
  | (NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
      ? Variant extends VariantCoordinate
        ? keyof OrderableFields<TContract, Variant['model'], Variant['namespace']> & string
        : never
      : never);

/**
 * A to-one relation inside `where`/`orderBy`: the relation filters plus each orderable scalar field of the related model. A related field named like a relation method is not exposed.
 */
export type ToOneRelationAccessor<
  TContract extends Contract<SqlStorage>,
  RelatedNsId extends DomainNamespaceId<TContract>,
  RelatedModelName extends string,
  VariantValue extends string | undefined = undefined,
> = RelationFilterAccessor<TContract, RelatedNsId, RelatedModelName, VariantValue> &
  Omit<OrderableFields<TContract, RelatedModelName, RelatedNsId>, RelationAccessorMethodName> &
  ([VariantValue] extends [string]
    ? OrUnknown<
        NarrowedVariant<
          TContract,
          RelatedModelName,
          VariantValue,
          RelatedNsId
        > extends infer Variant
          ? Variant extends VariantCoordinate
            ? Omit<
                OrderableFields<TContract, Variant['model'], Variant['namespace']>,
                RelationAccessorMethodName
              >
            : never
          : never
      >
    : unknown);

/**
 * A to-many relation inside `where`/`orderBy`: the relation filters plus `count`, which orders by the number of related rows matching an optional predicate.
 */
export type ToManyRelationAccessor<
  TContract extends Contract<SqlStorage>,
  RelatedNsId extends DomainNamespaceId<TContract>,
  RelatedModelName extends string,
  VariantValue extends string | undefined = undefined,
> = RelationFilterAccessor<TContract, RelatedNsId, RelatedModelName, VariantValue> & {
  count(): Orderable;
  count<Given extends object>(
    predicate: CheckedRelationPredicateInput<
      TContract,
      RelatedNsId,
      RelatedModelName,
      Given,
      VariantValue
    >,
  ): Orderable;
};

/** The list parameter `in` and `notIn` accept on a field: none on a list field, which compares whole lists. */
type FieldListParameterOperand<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = [ModelFieldDef<TContract, ModelName, FieldName, NsId>] extends [
  { readonly many: { readonly elementNullable: boolean } },
]
  ? never
  : ListParameterOperand<FieldCodecId<TContract, ModelName, FieldName, NsId>>;

type ModelFieldDef<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = FieldName extends keyof FieldsOf<TContract, ModelName, NsId>
  ? FieldsOf<TContract, ModelName, NsId>[FieldName]
  : never;

type ScalarModelAccessor<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in keyof FieldsOf<TContract, ModelName, NsId> & string]: Expression<
    {
      codecId: FieldCodecId<TContract, ModelName, K, NsId>;
      nullable: FieldNullable<TContract, ModelName, K, NsId>;
    } & ([NamespaceFieldInputType<TContract, ModelName, K, NsId>] extends [never]
      ? unknown
      : { input?: NamespaceFieldInputType<TContract, ModelName, K, NsId> })
  > &
    ComparisonMethods<
      FieldInputJsType<TContract, ModelName, K, NsId>,
      FieldTraits<TContract, ModelName, K, NsId>,
      FieldCodecId<TContract, ModelName, K, NsId>,
      FieldListParameterOperand<TContract, ModelName, K, NsId>,
      TContract,
      FieldNullable<TContract, ModelName, K, NsId>
    > &
    FieldOperations<TContract, NsId, ModelName, K>;
};

type RelationModelAccessor<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in RelationNames<TContract, ModelName, NsId>]: RelationCardinality<
    TContract,
    ModelName,
    K,
    NsId
  > extends '1:1' | 'N:1'
    ? ToOneRelationAccessor<
        TContract,
        RelationTarget<TContract, ModelName, K, NsId>['namespace'],
        RelationTarget<TContract, ModelName, K, NsId>['model'],
        RelationTarget<TContract, ModelName, K, NsId>['variantValue']
      >
    : ToManyRelationAccessor<
        TContract,
        RelationTarget<TContract, ModelName, K, NsId>['namespace'],
        RelationTarget<TContract, ModelName, K, NsId>['model'],
        RelationTarget<TContract, ModelName, K, NsId>['variantValue']
      >;
};

export type ModelAccessor<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = ScalarModelAccessor<TContract, ModelName, NsId> &
  RelationModelAccessor<TContract, ModelName, NsId>;

/**
 * The predicate accessor for a collection narrowed to a variant. When a real
 * variant is selected its (possibly MTI) fields and relations are merged onto
 * the base accessor so `t.variant('feature').where(x => x.priority…)` and
 * `t.variant('feature').where(x => x.assignee.some(…))` type-check; with no
 * variant the accessor is the plain base `ModelAccessor` and is unchanged.
 */
export type VariantAwareModelAccessor<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string = never,
> = [VariantValue] extends [string]
  ? VariantValue extends DiscriminatorValues<TContract, ModelName, NsId>
    ? ScalarModelAccessor<TContract, ModelName, NsId> &
        ScalarModelAccessor<
          TContract,
          VariantModelName<TContract, ModelName, VariantValue, NsId>,
          VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
        > &
        RelationModelAccessor<TContract, ModelName, NsId> &
        RelationModelAccessor<
          TContract,
          VariantModelName<TContract, ModelName, VariantValue, NsId>,
          VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
        >
    : ModelAccessor<TContract, ModelName, NsId>
  : ModelAccessor<TContract, ModelName, NsId>;

type BooleanCodecIdOf<CT> = {
  [K in keyof CT & string]: CT[K] extends { readonly traits: infer T }
    ? 'boolean' extends T
      ? K
      : never
    : never;
}[keyof CT & string];

/** A condition: an ORM filter expression, or an expression of the contract's boolean codec. */
export type Condition<TContract extends Contract<SqlStorage>> =
  | AnyExpression
  | Expression<{
      codecId: BooleanCodecIdOf<ExtractCodecTypes<TContract>>;
      nullable: boolean;
      many?: never;
    }>;

/** What a `where` callback may return: a filter, or a condition of the contract. */
export type WhereCallbackResult<TContract extends Contract<SqlStorage>> =
  | WhereArg
  | Condition<TContract>;

type IsBooleanCodec<
  CodecId,
  TCodecTypes extends Record<string, unknown>,
> = CodecId extends keyof TCodecTypes
  ? TCodecTypes[CodecId] extends { readonly traits: infer Traits }
    ? 'boolean' extends Traits
      ? true
      : false
    : false
  : false;

/** A function's result in the ORM: a value, as opposed to a condition, also has `asc()` and `desc()`. */
type OrmFunctionResult<
  R,
  TCodecTypes extends Record<string, unknown>,
  TContract extends Contract<SqlStorage> = never,
> =
  R extends Expression<infer Field>
    ? Field extends { readonly many: true }
      ? R & Orderable
      : IsBooleanCodec<Field['codecId'], TCodecTypes> extends true
        ? [TContract] extends [never]
          ? R
          : BooleanField<TContract, true extends Field['nullable'] ? true : false>
        : R & Orderable
    : R;

type BooleanField<TContract extends Contract<SqlStorage>, N extends boolean> = CodecField<
  TContract,
  BooleanCodecIdOf<ExtractCodecTypes<TContract>>,
  N
>;

type BooleanFieldConditions<TContract extends Contract<SqlStorage>> = {
  readonly nullable: BooleanField<TContract, true>;
  readonly notNullable: BooleanField<TContract, false>;
};

type SameSignature<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/**
 * An operation's implementation with each result as {@link OrmFunctionResult}. Matching four call signatures reads the last four overloads, and TypeScript repeats the signatures of an implementation with fewer; a single signature stays one. An implementation with five or more overloads loses all but its last four, and a generic signature keeps its parameters at their constraints.
 */
type OrmOperation<
  Impl,
  CT extends Record<string, unknown>,
  TContract extends Contract<SqlStorage> = never,
> = Impl extends {
  (...args: infer A1): infer R1;
  (...args: infer A2): infer R2;
  (...args: infer A3): infer R3;
  (...args: infer A4): infer R4;
}
  ? SameSignature<[A1, R1] | [A2, R2] | [A3, R3], [A4, R4]> extends true
    ? (...args: A4) => OrmFunctionResult<R4, CT, TContract>
    : {
        (...args: A1): OrmFunctionResult<R1, CT, TContract>;
        (...args: A2): OrmFunctionResult<R2, CT, TContract>;
        (...args: A3): OrmFunctionResult<R3, CT, TContract>;
        (...args: A4): OrmFunctionResult<R4, CT, TContract>;
      }
  : Impl;

type OrmRawResult<TContract extends Contract<SqlStorage>, S extends string, N extends boolean> = ([
  TContract,
] extends [never]
  ? Expression<{ codecId: S; nullable: N }>
  : [S] extends [BooleanCodecIdOf<ExtractCodecTypes<TContract>>]
    ? BooleanField<TContract, N>
    : Expression<{ codecId: S; nullable: N }>) &
  Orderable;

/** `fns.raw` in the ORM: its result also has `asc()` and `desc()`, and with the contract's boolean codec it is the Boolean field. */
export interface OrmRawSqlBuilder<TContract extends Contract<SqlStorage> = never> {
  returns<S extends string>(spec: S): OrmRawResult<TContract, S, false>;
  returns<S extends string, N extends boolean = false>(spec: {
    readonly codecId: S;
    readonly nullable?: N;
  }): OrmRawResult<TContract, S, N>;
}

export type OrmRawSqlTag<TContract extends Contract<SqlStorage> = never> = (
  strings: TemplateStringsArray,
  ...values: RawSqlInterpolation[]
) => OrmRawSqlBuilder<TContract>;

type OrmLogicalOperandNullable<T> = T extends AnyExpression | null
  ? true
  : T extends { readonly returnType: { readonly nullable: infer N } }
    ? true extends N
      ? true
      : false
    : false;

/** `fns.and` and `fns.or` in the ORM: they also take ORM conditions, such as `p.title.ilike(...)`. */
export type OrmLogicalFunction<
  CT extends Record<string, { readonly input: unknown }>,
  TContract extends Contract<SqlStorage> = never,
> = <T extends (AnyExpression | CodecExpression<BooleanCodecId<CT>, boolean, CT>)[]>(
  ...conditions: T
) => [TContract] extends [never]
  ? FunctionCondition<CT, true extends OrmLogicalOperandNullable<T[number]> ? true : false>
  : BooleanField<TContract, true extends OrmLogicalOperandNullable<T[number]> ? true : false>;

/** The SQL query builder's functions over the given codec types and query operations, as the ORM's callbacks receive them. */
export type OrmFunctionsOf<
  CT extends Record<string, { readonly input: unknown }>,
  OT extends QueryOperationTypesBase,
  TContract extends Contract<SqlStorage> = never,
> = Omit<
  [TContract] extends [never]
    ? BuiltinFunctions<CT>
    : BuiltinFunctions<CT, BooleanFieldConditions<TContract>>,
  'raw' | 'and' | 'or'
> & {
  readonly raw: OrmRawSqlTag<TContract>;
  readonly and: OrmLogicalFunction<CT, TContract>;
  readonly or: OrmLogicalFunction<CT, TContract>;
} & {
  readonly [Name in QueryOperationNames<OT>]: QueryOperationOverloads<
    OrmOperationOf<QueryOperationsNamed<OT, Name>, CT, TContract>
  >;
};

/**
 * An operation's implementation as the ORM's `fns` offers it. A numeric operation's generic signatures are rebuilt from its result codecs, as {@link OrmOperation} would read them at their constraints.
 */
type OrmOperationOf<
  Op,
  CT extends Record<string, unknown>,
  TContract extends Contract<SqlStorage> = never,
> = Op extends {
  readonly impl: infer Impl;
}
  ? 'numericResultCodecIds' extends keyof Op
    ? Op extends {
        readonly numericResultCodecIds?: infer ResultCodecIds extends Readonly<
          Record<string, string>
        >;
      }
      ? CT extends CodecTypesBase
        ? NumericOperationEntry<CT, ResultCodecIds, Orderable>['impl']
        : OrmOperation<Impl, CT, TContract>
      : OrmOperation<Impl, CT, TContract>
    : OrmOperation<Impl, CT, TContract>
  : never;

/** The SQL query builder's functions for a contract, as the ORM's callbacks receive them. */
export type OrmFunctions<TContract extends Contract<SqlStorage>> = OrmFunctionsOf<
  ExtractCodecTypes<TContract>,
  ExtractQueryOperationTypes<TContract>,
  TContract
>;

/** The indexes of the table a model is stored in, keyed by the name the contract source gave each. */
export type ModelIndexReferences<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = string extends NsId
  ? Readonly<Record<string, IndexReference>>
  : TableIndexReferences<
      NamespaceTableDef<
        TContract,
        ModelTableName<TContract, ModelName, NsId> & string,
        ResolvedNsId<TContract, ModelName, NsId>
      >
    >;

/** The indexes a callback of a collection reads: of the model's table and, on a collection narrowed to a variant with its own table, of that table, whose index wins on a shared name. */
type CollectionIndexReferences<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
  VariantValue extends string | undefined,
> = [VariantValue] extends [string]
  ? NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant extends
      VariantCoordinate
    ? [Variant] extends [never]
      ? ModelIndexReferences<TContract, ModelName, NsId>
      : WithOwn<
          ModelIndexReferences<TContract, ModelName, NsId>,
          ModelIndexReferences<TContract, Variant['model'], Variant['namespace']>
        >
    : never
  : ModelIndexReferences<TContract, ModelName, NsId>;

/** The members of `Base` and `Own`, with `Own`'s for a name both have. */
export type WithOwn<Base, Own> = Omit<Base, keyof Own> & Own;

/** One model as a collection method contribution reads it: the contract's target, the model's fields and relations, and its storage table. */
export type CollectionMethodModelTypeOf<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
> = {
  readonly target: TContract['target'];
  readonly name: ModelName;
  readonly fields: FieldsOf<TContract, ModelName, NsId>;
  readonly relations: ModelDef<TContract, ModelName, NsId> extends {
    readonly relations: infer Relations extends object;
  }
    ? Relations
    : Record<string, never>;
  readonly table: NamespaceTableDef<
    TContract,
    ModelTableName<TContract, ModelName, NsId> & string,
    ResolvedNsId<TContract, ModelName, NsId>
  >;
};

/** The second argument of a `where` or `orderBy` callback: the SQL query builder's functions, and the model's indexes. */
export interface ModelCallbackTools<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> {
  readonly fns: OrmFunctions<TContract>;
  readonly indexes: CollectionIndexReferences<TContract, ModelName, NsId, VariantValue>;
}

/**
 * The flat default row of a single model: its own declared fields mapped to
 * their JS types, with no variant flattening. Use this when you want exactly
 * one model's fields (e.g. building the variant pieces, create/update inputs,
 * column-name maps).
 *
 * Contrast with {@link InferRootRow}, which is the *read-shape* of a root
 * collection: for a polymorphic base it discriminates over the variants and
 * flattens each variant's own `DefaultModelRow` onto the base. `InferRootRow`
 * is built from `DefaultModelRow`, not the other way around, so it can't be
 * re-expressed in terms of `InferRootRow`.
 */
export type DefaultModelRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in keyof FieldsOf<TContract, ModelName, NsId> & string]: FieldJsType<
    TContract,
    ModelName,
    K,
    NsId
  >;
};

/**
 * The values a filter, a create or an update accepts for each of a model's own fields. A field whose read type is refined by its type parameters, such as `Char<36>`, accepts its codec's input type, such as `string`.
 */
export type DefaultModelInputRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in keyof FieldsOf<TContract, ModelName, NsId> & string]: FieldInputJsType<
    TContract,
    ModelName,
    K,
    NsId
  >;
};

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type VariantRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly discriminator: { readonly field: infer DiscField extends string };
    readonly variants: infer V;
  }
    ? V extends Record<string, { readonly model: string }>
      ? {
          [Value in keyof V & string]: V[Value]['model'] extends infer VK extends string &
            CollectionModelName<TContract>
            ? Simplify<
                Omit<DefaultModelRow<TContract, ModelName, NsId>, DiscField> &
                  DefaultModelRow<
                    TContract,
                    VK,
                    VariantModelNamespace<TContract, ModelName, Value, NsId>
                  > &
                  Record<DiscField, Value>
              >
            : never;
        }[keyof V & string]
      : DefaultModelRow<TContract, ModelName, NsId>
    : DefaultModelRow<TContract, ModelName, NsId>;

export type InferRootRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = VariantRow<TContract, ModelName, NsId>;

export type DiscriminatorValues<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly variants: infer V extends Record<string, unknown>;
  }
    ? keyof V & string
    : never;

type VariantModelName<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends { readonly variants: infer V }
    ? VariantValue extends keyof V
      ? V[VariantValue] extends { readonly model: infer Model extends string }
        ? Model
        : never
      : never
    : never;

type VariantModelNamespace<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string = never,
> = [NsId] extends [never]
  ? never
  : ModelDef<TContract, ModelName, NsId> extends { readonly variants: infer V }
    ? VariantValue extends keyof V
      ? V[VariantValue] extends { readonly namespace: infer Namespace extends string }
        ? ContractNamespaceKey<TContract, Namespace>
        : never
      : never
    : never;

export type VariantModelRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly discriminator: { readonly field: infer DiscField extends string };
    readonly variants: infer V;
  }
    ? V extends Record<string, { readonly model: string }>
      ? VariantValue extends keyof V
        ? V[VariantValue]['model'] extends infer VK extends string & CollectionModelName<TContract>
          ? Simplify<
              Omit<DefaultModelRow<TContract, ModelName, NsId>, DiscField> &
                DefaultModelRow<
                  TContract,
                  VK,
                  VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
                > &
                Record<DiscField, VariantValue>
            >
          : DefaultModelRow<TContract, ModelName, NsId>
        : DefaultModelRow<TContract, ModelName, NsId>
      : DefaultModelRow<TContract, ModelName, NsId>
    : DefaultModelRow<TContract, ModelName, NsId>;

/** The collection a model name stands for: the model's own, or, for a variant, its base model's narrowed to the variant (ADR 353). */
export interface CollectionTarget<
  Model extends string = string,
  Namespace extends string = string,
  VariantValue extends string | undefined = string | undefined,
> {
  readonly model: Model;
  readonly namespace: Namespace;
  readonly variantValue: VariantValue;
}

type VariantValueOf<
  TContract extends Contract<SqlStorage>,
  BaseName extends string,
  BaseNsId extends string,
  ModelName extends string,
  NsId extends string,
> =
  ModelDef<TContract, BaseName, BaseNsId> extends { readonly variants: infer V }
    ? {
        [Value in keyof V & string]: V[Value] extends {
          readonly model: ModelName;
          readonly namespace: [NsId] extends [never] ? string : NsId;
        }
          ? Value
          : never;
      }[keyof V & string]
    : never;

/**
 * The models of a namespace in which `ModelName` is a variant: whether {@link CollectionTargetOf} narrows it, as a shortcut for `RelationMutationFields`, where resolving the target of every relation costs too much. The two must agree on what makes a model a variant, its `base`.
 */
type VariantModelNamed<ModelName> = {
  readonly [K in ModelName & string]: { readonly base: object };
};

/** The collection that stands for `ModelName`, resolved in this type as `collectionTargetOf` resolves it at run time. {@link VariantModelNamed} answers only whether it is narrowed. */
export type CollectionTargetOf<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly base: {
      readonly model: infer Base extends string;
      readonly namespace: infer BaseNamespace extends string;
    };
  }
    ? (
        [NsId] extends [never]
          ? never
          : ContractNamespaceKey<TContract, BaseNamespace>
      ) extends infer BaseNsId extends string
      ? CollectionTarget<Base, BaseNsId, VariantValueOf<TContract, Base, BaseNsId, ModelName, NsId>>
      : never
    : CollectionTarget<ModelName, NsId, undefined>;

/** The rows of a root collection of the model or, given a variant, of the model narrowed to it. */
export type CollectionTargetRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
  VariantValue extends string | undefined,
> = [VariantValue] extends [string]
  ? VariantModelRow<TContract, ModelName, VariantValue, NsId>
  : InferRootRow<TContract, ModelName, NsId>;

/**
 * The value an aggregate hands the application, read from the contract's emitted aggregate map.
 *
 * The map is already settled per input codec — an exact overload having beaten a trait one at emit time — so resolution here is two lookups: the row for this input codec, else the row that answers any input; then that row's output codec, whose application type the codec map names. An operation the target does not declare over this input resolves to `never`, which is what makes an unavailable aggregate unsayable rather than merely wrong at runtime.
 */
type AggregateOperationOf<
  TContract extends Contract<SqlStorage>,
  Op extends string,
> = Op extends keyof ExtractAggregateTypes<TContract>
  ? ExtractAggregateTypes<TContract>[Op]
  : never;

type AggregateRowFor<TContract extends Contract<SqlStorage>, Op extends string, InputCodecId> = [
  InputCodecId,
] extends [never]
  ? WithoutInputRow<AggregateOperationOf<TContract, Op>>
  : InputCodecId extends keyof OperationRows<AggregateOperationOf<TContract, Op>>
    ? OperationRows<AggregateOperationOf<TContract, Op>>[InputCodecId]
    : AnyInputRow<AggregateOperationOf<TContract, Op>>;

type OperationRows<Operation> = Operation extends { readonly byCodec: infer Rows } ? Rows : never;
type AnyInputRow<Operation> = Operation extends { readonly anyInput: infer Row } ? Row : never;
type WithoutInputRow<Operation> = Operation extends { readonly withoutInput: infer Row }
  ? Row
  : never;

/** The application value an aggregate produces, `| null` where the target declares the result nullable. */
export type AggregateResultFor<
  TContract extends Contract<SqlStorage>,
  Op extends string,
  InputCodecId = never,
> =
  AggregateRowFor<TContract, Op, InputCodecId> extends {
    readonly output: infer Output extends string;
    readonly nullable: infer Nullable extends boolean;
  }
    ? Output extends keyof ExtractCodecTypes<TContract>
      ? ExtractCodecTypes<TContract>[Output] extends { readonly output: infer Value }
        ? Nullable extends true
          ? Value | null
          : Value
        : never
      : never
    : never;

/** The application value an aggregate over `FieldName` produces. */
export type AggregateFieldResultFor<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  FieldName extends string,
  NsId extends string = never,
> = AggregateResultFor<TContract, Op, FieldCodecId<TContract, ModelName, FieldName, NsId>>;

declare const aggregateResultBrand: unique symbol;

export interface AggregateSelector<Result> {
  readonly kind: 'aggregate';
  /** An operation name from the contract's emitted aggregate map — an open vocabulary. */
  readonly fn: string;
  /** The column aggregated, with the alias of the table that holds it, such as the own table of the variant the collection is narrowed to. */
  readonly column?: ColumnRef;
  readonly [aggregateResultBrand]?: Result;
}

export type AggregateSpec = Record<string, AggregateSelector<unknown>>;

export type AggregateResult<Spec extends AggregateSpec> = {
  [K in keyof Spec]: Spec[K] extends AggregateSelector<infer Result> ? Result : never;
};

/**
 * The model fields an aggregate operation admits, read from the contract's
 * emitted aggregate map: a field whose codec a `byCodec` row claims, or any
 * field when the operation declares an `anyInput` row. Availability is the
 * target's declaration, not a generic codec trait — textual or temporal
 * extrema a target declares are admitted, and a pair it never declared is
 * unsayable here before it can fail anywhere else.
 */
export type AggregateFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  NsId extends string = never,
> = {
  [K in keyof DefaultModelRow<TContract, ModelName, NsId> & string]: FieldCodecId<
    TContract,
    ModelName,
    K,
    NsId
  > extends infer Id extends string
    ? AggregateRowFor<TContract, Op, Id> extends never
      ? never
      : K
    : never;
}[keyof DefaultModelRow<TContract, ModelName, NsId> & string];

/** The operation names the contract's emitted aggregate map declares. */
type AggregateOperationNames<TContract extends Contract<SqlStorage>> =
  keyof ExtractAggregateTypes<TContract> & string;

declare const aggregateOperationsUnavailable: unique symbol;

/**
 * The surface an aggregate-derived type resolves to for a contract whose emitted aggregate map is
 * unknown. It declares no operation, and the optional symbol-keyed brand names the reason at the
 * call site while leaving the members and the assignability of any surface it intersects with
 * untouched.
 */
export interface AggregateOperationsUnavailable {
  readonly [aggregateOperationsUnavailable]?: 'the contract declares no aggregate operations';
}

/** Whether the operation declares a row for a call carrying no input. */
type HasZeroArgCall<TContract extends Contract<SqlStorage>, Op extends string> = [
  AggregateRowFor<TContract, Op, never>,
] extends [never]
  ? false
  : true;

type FieldAggregateSelectorCall<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  NsId extends string,
> = <FieldName extends AggregateFieldNames<TContract, ModelName, Op, NsId>>(
  field: FieldName,
) => AggregateSelector<AggregateFieldResultFor<TContract, ModelName, Op, FieldName, NsId>>;

/**
 * One derived aggregate selector method. Its arities are read off the
 * operation's row presence in the aggregate map: a `withoutInput` row admits
 * the zero-argument call (resolved through that row), and the field-taking
 * call admits exactly the fields {@link AggregateFieldNames} reads off the
 * `byCodec`/`anyInput` rows. An operation with both shapes carries both
 * overloads; `count()` vs `count(field)` is one such data fact, not a
 * special case.
 */
type AggregateSelectorMethod<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  NsId extends string,
> =
  HasZeroArgCall<TContract, Op> extends true
    ? {
        (): AggregateSelector<AggregateResultFor<TContract, Op>>;
        <FieldName extends AggregateFieldNames<TContract, ModelName, Op, NsId>>(
          field: FieldName,
        ): AggregateSelector<AggregateFieldResultFor<TContract, ModelName, Op, FieldName, NsId>>;
      }
    : FieldAggregateSelectorCall<TContract, ModelName, Op, NsId>;

/**
 * The aggregate selector surface `aggregate()` and `groupBy().aggregate()`
 * hand their callbacks: one method per operation the contract's emitted
 * aggregate map declares, named by the map's keys. The method set, each
 * method's arities, and each selector's result type all derive from the map —
 * an operation the map does not declare is no method at all, and a contract
 * whose map is unknown (no emitted aggregate types) declares no methods.
 */
export type AggregateBuilder<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> =
  string extends AggregateOperationNames<TContract>
    ? AggregateOperationsUnavailable
    : {
        readonly [Op in AggregateOperationNames<TContract>]: AggregateSelectorMethod<
          TContract,
          ModelName,
          Op,
          NsId
        > &
          ([VariantValue] extends [string]
            ? OrUnknown<
                NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
                  ? Variant extends VariantCoordinate
                    ? FieldAggregateSelectorCall<
                        TContract,
                        Variant['model'],
                        Op,
                        Variant['namespace']
                      >
                    : never
                  : never
              >
            : unknown);
      };

type FieldIncludeReducerCall<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  NsId extends string,
> = <FieldName extends AggregateFieldNames<TContract, ModelName, Op, NsId>>(
  field: FieldName,
) => IncludeScalar<AggregateFieldResultFor<TContract, ModelName, Op, FieldName, NsId>>;

/**
 * One derived include-scalar reducer: it reduces a to-many relation to this operation's value over
 * the related rows, so the parent row's relation field carries that value instead of an array.
 * Valid only inside an `include(...)` refinement callback — a call elsewhere throws.
 *
 * Its arities are read off the operation's row presence in the aggregate map, exactly as
 * {@link AggregateSelectorMethod}'s are, and so is each result's type: the bare operations over an
 * integer column answer as a `number`, the suffixed ones answer losslessly, and a field-taking
 * reducer answers a parent with no related rows with `null`.
 *
 * ```typescript
 * await db.orm.User.include('posts', (posts) => posts.count()).all();
 * // each row: { ...user, posts: number }
 *
 * await db.orm.User.include('posts', (posts) => posts.sum('views')).all();
 * // each row: { ...user, posts: number | null }
 *
 * await db.orm.User.include('posts', (posts) => posts.sumBigInt('views')).all();
 * // each row: { ...user, posts: bigint | null }
 *
 * await db.orm.User.include('posts', (posts) => posts.avg('views')).all();
 * // each row: { ...user, posts: number | null }
 *
 * await db.orm.User.include('posts', (posts) => posts.min('views')).all();
 * await db.orm.User.include('posts', (posts) => posts.max('views')).all();
 * // each row: { ...user, posts: number | null }
 * ```
 */
type IncludeReducerMethod<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  NsId extends string,
> =
  HasZeroArgCall<TContract, Op> extends true
    ? {
        (): IncludeScalar<AggregateResultFor<TContract, Op>>;
        <FieldName extends AggregateFieldNames<TContract, ModelName, Op, NsId>>(
          field: FieldName,
        ): IncludeScalar<AggregateFieldResultFor<TContract, ModelName, Op, FieldName, NsId>>;
      }
    : FieldIncludeReducerCall<TContract, ModelName, Op, NsId>;

/**
 * The scalar reducers an `include(...)` refinement collection carries: one
 * method per operation the contract's emitted aggregate map declares. Each
 * reduces a to-many relation to that operation's value over the related rows
 * — the parent row's relation field becomes that value instead of an array —
 * with the same row-derived arities and result types as
 * {@link AggregateBuilder}. Only valid inside an `include(...)` refinement
 * callback; a call elsewhere throws. A contract whose map is unknown (no
 * emitted aggregate types) contributes no reducers — the guard keeps an
 * index signature off the collection surface.
 */
export type AggregateIncludeReducers<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> =
  string extends AggregateOperationNames<TContract>
    ? AggregateOperationsUnavailable
    : {
        readonly [Op in AggregateOperationNames<TContract>]: IncludeReducerMethod<
          TContract,
          ModelName,
          Op,
          NsId
        > &
          ([VariantValue] extends [string]
            ? OrUnknown<
                NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
                  ? Variant extends VariantCoordinate
                    ? FieldIncludeReducerCall<TContract, Variant['model'], Op, Variant['namespace']>
                    : never
                  : never
              >
            : unknown);
      };

export type HavingComparisonMethods<T, CodecId extends string = never> = Pick<
  ComparisonMethods<T, 'equality' | 'order', CodecId>,
  'eq' | 'neq' | 'gt' | 'lt' | 'gte' | 'lte'
>;

/**
 * Literal HAVING comparands stay `number` regardless of the result's application
 * representation; prepared comparands carry the declared aggregate output codec.
 * A field-taking metric compares as `number | null` — a
 * grouped value's SQL domain includes NULL; a no-input metric reads
 * nullability off its declared row, so `count()` compares as plain `number`.
 */
type HavingZeroArgComparand<Row> = Row extends {
  readonly nullable: infer Nullable extends boolean;
}
  ? Nullable extends true
    ? number | null
    : number
  : never;

type AggregateOutputCodecId<Row> = Row extends { readonly output: infer Id extends string }
  ? Id
  : never;

type FieldHavingCall<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  NsId extends string,
> = <FieldName extends AggregateFieldNames<TContract, ModelName, Op, NsId>>(
  field: FieldName,
) => HavingComparisonMethods<
  number | null,
  AggregateOutputCodecId<
    AggregateRowFor<TContract, Op, FieldCodecId<TContract, ModelName, FieldName, NsId>>
  >
>;

type HavingMethod<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Op extends string,
  NsId extends string,
> =
  HasZeroArgCall<TContract, Op> extends true
    ? {
        (): HavingComparisonMethods<
          HavingZeroArgComparand<AggregateRowFor<TContract, Op, never>>,
          AggregateOutputCodecId<AggregateRowFor<TContract, Op, never>>
        >;
        <FieldName extends AggregateFieldNames<TContract, ModelName, Op, NsId>>(
          field: FieldName,
        ): HavingComparisonMethods<
          number | null,
          AggregateOutputCodecId<
            AggregateRowFor<TContract, Op, FieldCodecId<TContract, ModelName, FieldName, NsId>>
          >
        >;
      }
    : FieldHavingCall<TContract, ModelName, Op, NsId>;

/**
 * The metric surface `groupBy().having()` hands its callback, derived from
 * the same aggregate map as {@link AggregateBuilder} — restricted to the
 * closed SQL aggregate alphabet. HAVING compares the value inside the
 * database, where only an operation's plain `AggregateExpr` form is sound; an
 * operation outside the alphabet exists only in its descriptor-lowered form,
 * a rendering for the driver boundary, so it carries no HAVING method. A
 * contract whose map is unknown (no emitted aggregate types) declares no
 * methods.
 */
export type HavingBuilder<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> =
  string extends AggregateOperationNames<TContract>
    ? AggregateOperationsUnavailable
    : {
        readonly [Op in AggregateOperationNames<TContract> & SqlAggregateFn]: HavingMethod<
          TContract,
          ModelName,
          Op,
          NsId
        > &
          ([VariantValue] extends [string]
            ? OrUnknown<
                NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
                  ? Variant extends VariantCoordinate
                    ? FieldHavingCall<TContract, Variant['model'], Op, Variant['namespace']>
                    : never
                  : never
              >
            : unknown);
      };

export type ShorthandWhereFilter<
  TContract extends Contract<SqlStorage>,
  NsId extends DomainNamespaceId<TContract>,
  ModelName extends string,
  VariantValue extends string | undefined = undefined,
> = ShorthandFieldFilter<TContract, NsId, ModelName> &
  ([VariantValue] extends [string]
    ? OrUnknown<
        NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
          ? Variant extends VariantCoordinate
            ? ShorthandFieldFilter<
                TContract,
                Variant['namespace'] & DomainNamespaceId<TContract>,
                Variant['model']
              >
            : never
          : never
      >
    : unknown);

type ShorthandFieldFilter<
  TContract extends Contract<SqlStorage>,
  NsId extends DomainNamespaceId<TContract>,
  ModelName extends string,
> = Partial<{
  [K in keyof DefaultModelInputRow<TContract, ModelName, NsId> & string]:
    | (ShorthandComparesForEquality<TContract, ModelName, K, NsId> extends true
        ?
            | DefaultModelInputRow<TContract, ModelName, NsId>[K]
            | Expression<{
                codecId: FieldCodecId<TContract, ModelName, K, NsId>;
                nullable: boolean;
                many?: never;
              }>
        : never)
    | null
    | undefined;
}>;

type KeysThatMayBeUndefined<Given> = Given extends unknown
  ? {
      [K in keyof Given]-?: Record<never, never> extends Pick<Given, K>
        ? never
        : [Given[K]] extends [NonNullable<unknown> | null]
          ? never
          : K;
    }[keyof Given]
  : never;

/**
 * A filter object of type `Filter` that has no `undefined` value where `Given`, the type of the object given, may hold one. `Hint` is the text the compile error shows.
 */
// `Given` is inferred from the last branch, which is never taken; the other branches would infer one member of a union. Callers constrain `Given` to `object`, not to `Filter`: TypeScript evaluates this type for the constraint too, and `Filter` would make it resolve every field of the model, about 3,500 instantiations for each model.
export type CheckedFilter<
  Given,
  Filter,
  Hint = 'this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more rows; to match rows that have no value, pass null',
  Missing = never,
  Callback = never,
> = [Given] extends [unknown]
  ? [true] extends [
      [Missing] extends [never]
        ? false
        : [Given] extends [object]
          ? [Given] extends [(...args: never[]) => unknown]
            ? true
            : false
          : true,
    ]
    ? [undefined] extends [Given]
      ? Missing
      : [Given] extends [(...args: never[]) => unknown]
        ? Callback
        : 'pass an object or a function'
    : [true] extends [[KeysThatMayBeUndefined<Given>] extends [never] ? false : true]
      ? { [K in KeysThatMayBeUndefined<Given> & keyof Filter]: Hint } & Omit<
          Filter,
          KeysThatMayBeUndefined<Given> & string
        > & {
            readonly [Symbol.iterator]?: 'pass one object; for several conditions use or(…) in a callback';
          }
      : Filter
  : Given;

// Distributes over a union `Given`, so each member's fields are checked and the first failure is reported.
type OptionalFiltersMisfit<Given, Filter, ModelName extends string> = Given extends unknown
  ? {
      [K in Exclude<keyof Given, symbol>]-?: `${K}` extends keyof Filter
        ? [Exclude<Filter[`${K}`], null | undefined>] extends [never]
          ? [Exclude<Given[K], null | undefined>] extends [never]
            ? never
            : `optionalFilters: ${ModelName}.${K} cannot be compared for equality; write the test inside with((q) => …)`
          : [Exclude<Given[K], undefined>] extends [Filter[`${K}`]]
            ? never
            : `optionalFilters: the value of ${K} has the wrong type for ${ModelName}.${K}`
        : `optionalFilters: ${K} is not a field of ${ModelName}`;
    }[Exclude<keyof Given, symbol>]
  : never;

type OptionalFiltersHasUnnamedKeys<Given> = Given extends unknown
  ? string extends keyof Given
    ? true
    : number extends keyof Given
      ? true
      : never
  : never;

type ResultOrMisfit<C, Misfit> = [Misfit] extends [never] ? C | undefined : Misfit;

/**
 * The result the function from `optionalFilters` gives `with` on collection `C`: `C`, or `undefined` when every value is `undefined`. If a field is not a field of the model, or of the variant `C` is narrowed to, or its value does not fit, it is instead a message naming the field, which `with` refuses. So is an object whose keys are not named, such as one typed `any` or with an index signature, and a receiver that is not a collection.
 */
// The check is in the result, not the parameter: a parameter `C & Check<C>` makes TypeScript compare the whole collection type structurally, about 67,000 instantiations on 10 models and 74,000 on 500.
export type OptionalFiltersResult<C, Given> = 0 extends 1 & Given
  ? OptionalFiltersUnnamed
  : [OptionalFiltersHasUnnamedKeys<Given>] extends [never]
    ? C extends {
        readonly ctx: CollectionContext<infer TContract>;
        readonly modelName: infer ModelName extends string;
        readonly [TypeState]: {
          readonly nsId: infer NsId;
          readonly variantValue: infer VariantValue extends string | undefined;
        };
      }
      ? ResultOrMisfit<
          C,
          OptionalFiltersMisfit<
            Given,
            ShorthandWhereFilter<
              TContract,
              NsId & DomainNamespaceId<TContract>,
              ModelName,
              VariantValue
            >,
            [VariantValue] extends [string]
              ? VariantModelName<TContract, ModelName, VariantValue, NsId & string>
              : ModelName
          >
        >
      : C | undefined
    : OptionalFiltersUnnamed;

type OptionalFiltersUnnamed =
  'optionalFilters: name the fields you allow, as in const { status, published } = input; optionalFilters({ status, published }); an object with any keys lets the caller filter on every field of the model';

/** The values `cursor` starts after: a value, or a prepared parameter, for each field of the order. */
export type CursorValues<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
  VariantValue extends string | undefined = undefined,
> = CursorFieldValues<TContract, ModelName, NsId> &
  ([VariantValue] extends [string]
    ? OrUnknown<
        NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
          ? Variant extends VariantCoordinate
            ? CursorFieldValues<TContract, Variant['model'], Variant['namespace']>
            : never
          : never
      >
    : unknown);

type CursorFieldValues<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
> = {
  [K in keyof DefaultModelInputRow<TContract, ModelName, NsId> & string]?:
    | DefaultModelInputRow<TContract, ModelName, NsId>[K]
    | Expression<{
        codecId: FieldCodecId<TContract, ModelName, K, NsId>;
        nullable: boolean;
        many?: never;
      }>
    | undefined;
};

/**
 * Whether shorthand `where` may compare the field for equality, as the runtime check in `filters.ts` decides: a scalar field whose codec has the `equality` trait. A field or codec the types cannot resolve answers `true`, and the runtime check decides.
 */
type ShorthandComparesForEquality<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string,
> =
  ModelFieldDef<TContract, ModelName, FieldName, NsId> extends {
    readonly type: { readonly kind: infer Kind };
  }
    ? 'scalar' extends Kind
      ? CodecComparesForEquality<TContract, ModelName, FieldName, NsId>
      : false
    : CodecComparesForEquality<TContract, ModelName, FieldName, NsId>;

type CodecComparesForEquality<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string,
> = [FieldCodecId<TContract, ModelName, FieldName, NsId>] extends [never]
  ? true
  : [FieldCodecId<TContract, ModelName, FieldName, NsId>] extends [
        keyof ExtractCodecTypes<TContract>,
      ]
    ? 'equality' extends FieldTraits<TContract, ModelName, FieldName, NsId>
      ? true
      : false
    : true;

// Read by the facet resolution path so same-named models across namespaces
// resolve to each namespace's own model.
type NamespaceModelsOf<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
> = NsId extends keyof TContract['domain']['namespaces']
  ? TContract['domain']['namespaces'][NsId]['models'] extends infer M extends Record<
      string,
      unknown
    >
    ? M
    : Record<string, never>
  : Record<string, never>;

// The model definition for `ModelName`, scanning every domain namespace block.
// For a single-namespace contract this is the sole namespace's model; under a
// same-bare-name collision it unions the same-named models.
type ScannedModelDef<TContract extends Contract<SqlStorage>, ModelName extends string> = {
  [Ns in keyof TContract['domain']['namespaces']]: ModelName extends keyof TContract['domain']['namespaces'][Ns]['models']
    ? TContract['domain']['namespaces'][Ns]['models'][ModelName]
    : never;
}[keyof TContract['domain']['namespaces']];

type ModelDef<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = [NsId] extends [never]
  ? ScannedModelDef<TContract, ModelName>
  : ModelName extends keyof NamespaceModelsOf<TContract, NsId>
    ? NamespaceModelsOf<TContract, NsId>[ModelName]
    : never;

// Fallback for a model definition that does not carry its own
// `storage.namespaceId`: the storage namespace whose block declares the table.
type NamespaceContainingTable<TContract extends Contract<SqlStorage>, TableName extends string> = {
  [K in keyof TContract['storage']['namespaces'] &
    string]: TContract['storage']['namespaces'][K] extends {
    readonly entries: { readonly table: infer Tables };
  }
    ? TableName extends keyof Tables
      ? K
      : never
    : never;
}[keyof TContract['storage']['namespaces'] & string];

// The namespace coordinate to resolve a model's storage columns at: the
// explicit `NsId` when threaded from a facet, else the model's own
// `storage.namespaceId`, else the namespace whose storage block declares the
// model's table (the sole namespace for single-namespace contracts).
type ResolvedNsId<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = [NsId] extends [never]
  ? ModelDef<TContract, ModelName> extends {
      readonly storage: { readonly namespaceId: infer N extends string };
    }
    ? N
    : ModelDef<TContract, ModelName> extends {
          readonly storage: { readonly table: infer T extends string };
        }
      ? NamespaceContainingTable<TContract, T>
      : never
  : NsId;

export type FieldsOf<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends { readonly fields: infer F }
    ? F extends Record<string, unknown>
      ? F
      : Record<string, never>
    : Record<string, never>;

type ModelStorageFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly storage: { readonly fields: infer Fields };
  }
    ? Fields extends Record<string, { readonly column: string }>
      ? Fields
      : never
    : never;

type ModelFieldToColumnMap<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelStorageFields<TContract, ModelName, NsId> extends infer Fields
    ? Fields extends Record<string, { readonly column: string }>
      ? { readonly [F in keyof Fields]: Fields[F]['column'] }
      : never
    : never;

type FieldToColumnMapSafe<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelFieldToColumnMap<TContract, ModelName, NsId> extends Record<string, string>
    ? ModelFieldToColumnMap<TContract, ModelName, NsId>
    : never;

type ModelTableName<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly storage: { readonly table: infer T extends string };
  }
    ? T
    : never;

type FieldColumnName<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = (FieldToColumnMapSafe<TContract, ModelName, NsId> extends never
  ? FieldName
  : FieldName extends keyof FieldToColumnMapSafe<TContract, ModelName, NsId>
    ? FieldToColumnMapSafe<TContract, ModelName, NsId>[FieldName]
    : FieldName) &
  string;

type NamespaceTableDef<
  TContract extends Contract<SqlStorage>,
  TableName extends string,
  NsId extends string = never,
> = [NsId] extends [never]
  ? {
      [K in keyof TContract['storage']['namespaces']]: TContract['storage']['namespaces'][K] extends {
        readonly entries: { readonly table: infer Tables };
      }
        ? TableName extends keyof Tables
          ? Tables[TableName]
          : never
        : never;
    }[keyof TContract['storage']['namespaces']]
  : NsId extends keyof TContract['storage']['namespaces']
    ? TContract['storage']['namespaces'][NsId] extends {
        readonly entries: { readonly table: infer Tables };
      }
      ? TableName extends keyof Tables
        ? Tables[TableName]
        : never
      : never
    : never;

type ResolvedStorageColumn<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  ModelTableName<TContract, ModelName, NsId> extends infer TableName extends string
    ? FieldColumnName<TContract, ModelName, FieldName, NsId> extends infer ColName extends string
      ? NamespaceTableDef<TContract, TableName, ResolvedNsId<TContract, ModelName, NsId>> extends {
          readonly columns: infer Columns;
        }
        ? ColName extends keyof Columns
          ? Columns[ColName] extends StorageColumn
            ? Columns[ColName]
            : never
          : never
        : never
      : never
    : never;

type FieldStorageJsType<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  ResolvedStorageColumn<TContract, ModelName, FieldName, NsId> extends infer Col extends
    StorageColumn
    ? Col extends StorageColumn
      ? ComputeColumnJsType<
          TContract,
          ResolvedNsId<TContract, ModelName, NsId>,
          ModelTableName<TContract, ModelName, NsId> & string,
          FieldColumnName<TContract, ModelName, FieldName, NsId> & string,
          ExtractCodecTypes<TContract>
        >
      : never
    : never;

// The refined output type of a field, read directly from the emitter's
// namespace-nested `FieldOutputTypes[ns][model][field]` map. This carries every
// field of the model (including value-object fields, which have no single
// storage column), already typeParam-refined and nullability-applied. Resolves
// to `never` when the namespace coordinate is absent from the map.
type NamespaceFieldOutputType<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  ResolvedNsId<TContract, ModelName, NsId> extends infer Ns extends string
    ? ExtractFieldOutputTypes<TContract> extends infer Outputs
      ? Ns extends keyof Outputs
        ? Outputs[Ns] extends infer NamespaceOutputs
          ? ModelName extends keyof NamespaceOutputs
            ? NamespaceOutputs[ModelName] extends infer ModelOutputs
              ? FieldName extends keyof ModelOutputs
                ? ModelOutputs[FieldName]
                : never
              : never
            : never
          : never
        : never
      : never
    : never;

// The emitter's per-namespace `FieldOutputTypes` is the source of truth (refined
// codecs + value objects + nullability); for a column-mapped field absent from
// that map (e.g. a namespace not present in the emitted output map) it falls
// back to the codec-based storage resolution.
type FieldJsType<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = [NamespaceFieldOutputType<TContract, ModelName, FieldName, NsId>] extends [never]
  ? [FieldStorageJsType<TContract, ModelName, FieldName, NsId>] extends [never]
    ? unknown
    : FieldStorageJsType<TContract, ModelName, FieldName, NsId>
  : NamespaceFieldOutputType<TContract, ModelName, FieldName, NsId>;

type NamespaceFieldInputType<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  ResolvedNsId<TContract, ModelName, NsId> extends infer Ns extends string
    ? ExtractFieldInputTypes<TContract> extends infer Inputs
      ? Ns extends keyof Inputs
        ? Inputs[Ns] extends infer NamespaceInputs
          ? ModelName extends keyof NamespaceInputs
            ? NamespaceInputs[ModelName] extends infer ModelInputs
              ? FieldName extends keyof ModelInputs
                ? ModelInputs[FieldName]
                : never
              : never
            : never
          : never
        : never
      : never
    : never;

// The type a filter or a write accepts for a field: the contract's `FieldInputTypes` entry, or the read type for a contract that has no such entry.
type FieldInputJsType<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = [NamespaceFieldInputType<TContract, ModelName, FieldName, NsId>] extends [never]
  ? FieldJsType<TContract, ModelName, FieldName, NsId>
  : NamespaceFieldInputType<TContract, ModelName, FieldName, NsId>;

type FieldStorageColumn<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = ResolvedStorageColumn<TContract, ModelName, FieldName, NsId>;

export type FieldCodecId<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  FieldStorageColumn<TContract, ModelName, FieldName, NsId> extends {
    readonly codecId: infer Id extends string;
  }
    ? Id
    : never;

export type FieldNullable<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  FieldStorageColumn<TContract, ModelName, FieldName, NsId> extends {
    readonly nullable: infer N extends boolean;
  }
    ? N
    : false;

type FieldTraits<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  FieldCodecId<TContract, ModelName, FieldName, NsId> extends infer Id extends string
    ? Id extends keyof ExtractCodecTypes<TContract>
      ? ExtractCodecTypes<TContract>[Id] extends { readonly traits: infer T }
        ? T
        : never
      : never
    : never;

export type NumericFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in keyof DefaultModelRow<TContract, ModelName, NsId> & string]: 'numeric' extends FieldTraits<
    TContract,
    ModelName,
    K,
    NsId
  >
    ? K
    : never;
}[keyof DefaultModelRow<TContract, ModelName, NsId> & string];

type FieldHasExecutionCreateDefault<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = HasExecutionCreateDefault<
  TContract,
  ResolvedNsId<TContract, ModelName, NsId>,
  ModelTableName<TContract, ModelName, NsId>,
  FieldColumnName<TContract, ModelName, FieldName, NsId>
>;

/** Whether a create may leave out the field. The domain field says whether it is required, because the column of a variant that shares its base's table is nullable although the variant requires the field; a default comes from the column. */
type IsOptionalCreateField<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> =
  FieldStorageColumn<TContract, ModelName, FieldName, NsId> extends infer Column
    ? Column extends StorageColumn
      ? IsOptionalCreateColumn<
          TContract,
          [ModelFieldDef<TContract, ModelName, FieldName, NsId>] extends [
            { readonly nullable: false },
          ]
            ? Omit<Column, 'nullable'> & { readonly nullable: false }
            : Column,
          ResolvedNsId<TContract, ModelName, NsId>,
          ModelTableName<TContract, ModelName, NsId>,
          FieldColumnName<TContract, ModelName, FieldName, NsId>
        >
      : FieldHasExecutionCreateDefault<TContract, ModelName, FieldName, NsId>
    : FieldHasExecutionCreateDefault<TContract, ModelName, FieldName, NsId>;

type CreateFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = keyof DefaultModelRow<TContract, ModelName, NsId> & string;

type RequiredCreateFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in CreateFieldNames<TContract, ModelName, NsId>]-?: IsOptionalCreateField<
    TContract,
    ModelName,
    K,
    NsId
  > extends true
    ? never
    : K;
}[CreateFieldNames<TContract, ModelName, NsId>];

type OptionalCreateFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in CreateFieldNames<TContract, ModelName, NsId>]-?: IsOptionalCreateField<
    TContract,
    ModelName,
    K,
    NsId
  > extends true
    ? K
    : never;
}[CreateFieldNames<TContract, ModelName, NsId>];

type RowCreateFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = Pick<
  DefaultModelInputRow<TContract, ModelName, NsId>,
  RequiredCreateFieldNames<TContract, ModelName, NsId>
> &
  Partial<
    Pick<
      DefaultModelInputRow<TContract, ModelName, NsId>,
      OptionalCreateFieldNames<TContract, ModelName, NsId>
    >
  >;

export type CreateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = RowCreateFields<TContract, ModelName, NsId> &
  RelationMutationFields<TContract, ModelName, 'create', NsId>;

type IsPolymorphicBase<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly discriminator: unknown;
    readonly variants: Record<string, unknown>;
  }
    ? true
    : false;

/**
 * The key of the only row a create on a polymorphic model without `variant()` takes, whose value is `never`. The inputs write it as a `Record`, which the compiler prints in full, so the compile error is this sentence; an alias would be printed by its name.
 */
type CreateNeedsVariant =
  'a new row of a polymorphic model is a row of one of its variants, so call variant(value) before the create';

type BaseRowRefusal<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
> = [ModelDef<TContract, ModelName, NsId>] extends [never]
  ? never
  : Record<CreateNeedsVariant, never>;

type DiscriminatorFieldName<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly discriminator: { readonly field: infer F extends string };
  }
    ? F
    : never;

/**
 * The row `variant(value)` gives a collection whose rows are `Row`. A full row is the member of the model's variant union for `value`, with what `include` added; a row narrowed by `select` keeps its fields, with the discriminator, when selected, narrowed to `value`.
 */
export type VariantRowOf<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string,
  NsId extends string,
  Row,
> =
  DiscriminatorFieldName<TContract, ModelName, NsId> extends infer Discriminator extends string
    ? [Extract<Row, { readonly [K in Discriminator]: VariantValue }>] extends [never]
      ? { [K in keyof Row]: K extends Discriminator ? VariantValue : Row[K] }
      : Extract<Row, { readonly [K in Discriminator]: VariantValue }>
    : Row;

export type VariantCreateInput<
  TContract extends Contract<SqlStorage>,
  BaseModelName extends string,
  VariantValue extends string,
  NsId extends string = never,
> = VariantValue extends string
  ? Omit<
      CreateInput<TContract, BaseModelName, NsId>,
      DiscriminatorFieldName<TContract, BaseModelName, NsId>
    > &
      CreateInput<
        TContract,
        VariantModelName<TContract, BaseModelName, VariantValue, NsId>,
        VariantModelNamespace<TContract, BaseModelName, VariantValue, NsId>
      >
  : never;

type ConcreteNsId<NsId extends string> = string extends NsId ? never : NsId;

type WithoutDiscriminator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  DiscriminatorFieldName<
    TContract,
    ModelName,
    ConcreteNsId<NsId>
  > extends infer Discriminator extends string
    ? [Discriminator] extends [never]
      ? unknown
      : { readonly [K in Discriminator]?: never }
    : unknown;

/**
 * An input with no keys is `Record<string, never>`, not `{}`: TypeScript accepts any object where `{}` is expected, so a model with no fields would accept any key.
 */
type ClosedWhenEmpty<T> = [keyof T] extends [never] ? Record<string, never> : T;

/** The scalar fields an update of the model takes. For a model with no fields, it rejects every key. */
export type ScalarUpdateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> = ClosedWhenEmpty<
  Partial<DefaultModelInputRow<TContract, ModelName, NsId>> &
    ([VariantValue] extends [string]
      ? OrUnknown<
          NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
            ? Variant extends VariantCoordinate
              ? Partial<DefaultModelInputRow<TContract, Variant['model'], Variant['namespace']>>
              : never
            : never
        >
      : unknown) &
    WithoutDiscriminator<TContract, ModelName, NsId>
>;

export type ScalarUpdateValues<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> = ClosedWhenEmpty<
  ScalarUpdateFieldValues<TContract, ModelName, NsId> &
    ([VariantValue] extends [string]
      ? OrUnknown<
          NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
            ? Variant extends VariantCoordinate
              ? ScalarUpdateFieldValues<TContract, Variant['model'], Variant['namespace']>
              : never
            : never
        >
      : unknown) &
    WithoutDiscriminator<TContract, ModelName, NsId>
>;

type ScalarUpdateFieldValues<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in keyof FieldsOf<TContract, ModelName, NsId> & string]?:
    | FieldInputJsType<TContract, ModelName, K, NsId>
    | Expression<
        {
          codecId: FieldCodecId<TContract, ModelName, K, NsId>;
          nullable: FieldNullable<TContract, ModelName, K, NsId> extends true ? boolean : false;
          input?: FieldInputJsType<TContract, ModelName, K, NsId>;
        } & ([ModelFieldDef<TContract, ModelName, K, NsId>] extends [
          { readonly many: { readonly elementNullable: boolean } },
        ]
          ? unknown
          : { many?: never })
      >;
};

export interface VariantCoordinate {
  readonly model: string;
  readonly namespace: string;
}

/** `T`, or `unknown` when `T` is `never`, so that a surface adds nothing for a collection that is not narrowed to a variant. */
export type OrUnknown<T> = [T] extends [never] ? unknown : T;

/** The model and namespace of the variant a collection is narrowed to, whose own fields the methods of the collection accept after `variant()`; `never` when it is not narrowed. */
export type NarrowedVariant<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string,
> = [VariantValue] extends [string]
  ? string extends VariantValue
    ? never
    : {
        readonly model: VariantModelName<TContract, ModelName, VariantValue, NsId>;
        readonly namespace: VariantModelNamespace<TContract, ModelName, VariantValue, NsId>;
      }
  : never;

/** The fields a collection's rows have, by name: the model's, or after `variant()` the variant's row, whose discriminator is the variant's value. */
export type CollectionFieldsRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string = never,
> = [VariantValue] extends [string]
  ? string extends VariantValue
    ? DefaultModelRow<TContract, ModelName, NsId>
    : VariantModelRow<TContract, ModelName, VariantValue, NsId>
  : DefaultModelRow<TContract, ModelName, NsId>;

export type ExactKeys<Values, Allowed> = Values &
  Allowed & {
    [K in Exclude<keyof Values, keyof Allowed>]: never;
  };

export type ResolvedCreateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string = never,
> = ClosedWhenEmpty<
  IsPolymorphicBase<TContract, ModelName, NsId> extends true
    ? VariantValue extends string
      ? VariantCreateInput<TContract, ModelName, VariantValue, NsId>
      : BaseRowRefusal<TContract, ModelName, NsId>
    : CreateInput<TContract, ModelName, NsId>
>;

/** A row that `create()` may take: a complete one, or one with a relation callback, whose key fields are then optional. */
type CreateInputWithRelations<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string,
> = VariantValue extends unknown
  ? [IsPolymorphicBase<TContract, ModelName, NsId>, VariantValue] extends [true, undefined]
    ? BaseRowRefusal<TContract, ModelName, NsId>
    :
        | ResolvedCreateInput<TContract, ModelName, VariantValue, NsId>
        | (CreateRow<TContract, ModelName, VariantValue, NsId> &
            CreateRowCallbacks<TContract, ModelName, VariantValue, NsId>)
  : never;

/**
 * The data of `create()`, checked against `Given`, the type of the row. It refuses a row whose type certainly lacks a required key: it has neither the field nor the callback of a relation that holds it. A row that may have the key is accepted, because it can work at run time. `Parameters<>` and an explicit type argument leave `Given` at its default, `object`, which checks no key.
 */
export type CheckedCreateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string,
  Given,
> = [Given] extends [unknown]
  ? | RowWithKeys<
        Given,
        CreateInputWithRelations<TContract, ModelName, VariantValue, NsId>,
        CreateRowKeys<TContract, ModelName, VariantValue, NsId>
      >
    | {
        readonly undecided: UndecidedRow<
          CreateRow<TContract, ModelName, VariantValue, NsId>,
          CreateRowCallbacks<TContract, ModelName, VariantValue, NsId>
        >;
      }[[Given] extends [unknown] ? never : 'undecided']
  : Given | object;

type PropertyOf<Row, Name extends keyof Row> = Required<Pick<Row, Name>> & Partial<Row>;
type Flat<T> = { [K in keyof T]: T[K] };
type RequiredNames<Row> = { [K in keyof Row]-?: {} extends Pick<Row, K> ? never : K }[keyof Row];
type AllOf<Members> = { [K in keyof Members]: (member: Members[K]) => void }[keyof Members] extends (member: infer Member) => void ? Member : never;
type UndecidedRow<Row, Callback> =
  AllOf<{ [K in RequiredNames<Row>]: Flat<PropertyOf<Row, K>> }> &
  { [K in Callback extends unknown ? keyof Callback & keyof Row : never]: Flat<PropertyOf<Row, K>> }[Callback extends unknown ? keyof Callback & keyof Row : never];

export type ResolvedScalarCreateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string = never,
> = ClosedWhenEmpty<
  IsPolymorphicBase<TContract, ModelName, NsId> extends true
    ? VariantValue extends string
      ? Omit<
          RowCreateFields<TContract, ModelName, NsId>,
          DiscriminatorFieldName<TContract, ModelName, NsId>
        > &
          RowCreateFields<
            TContract,
            VariantModelName<TContract, ModelName, VariantValue, NsId>,
            VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
          >
      : BaseRowRefusal<TContract, ModelName, NsId>
    : RowCreateFields<TContract, ModelName, NsId>
>;

type ModelStorageTableDef<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelTableName<TContract, ModelName, NsId> extends infer TableName extends string
    ? NamespaceTableDef<TContract, TableName, ResolvedNsId<TContract, ModelName, NsId>>
    : never;

type PrimaryKeyConstraintColumns<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelStorageTableDef<TContract, ModelName, NsId> extends {
    readonly primaryKey: { readonly columns: infer Columns extends readonly string[] };
  }
    ? Columns
    : never;

type UniqueConstraintColumns<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelStorageTableDef<TContract, ModelName, NsId> extends {
    readonly uniques: infer Uniques;
  }
    ? Uniques extends ReadonlyArray<infer Unique>
      ? Unique extends { readonly columns: infer Columns extends readonly string[] }
        ? Columns
        : never
      : never
    : never;

type FieldNameForColumn<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  ColumnName extends string,
  NsId extends string = never,
> = {
  [K in keyof DefaultModelRow<TContract, ModelName, NsId> & string]: FieldColumnName<
    TContract,
    ModelName,
    K,
    NsId
  > extends ColumnName
    ? K
    : never;
}[keyof DefaultModelRow<TContract, ModelName, NsId> & string] extends infer Matched
  ? Matched extends string
    ? Matched
    : ColumnName
  : ColumnName;

type RowValueForField<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string = never,
> = FieldName extends keyof DefaultModelInputRow<TContract, ModelName, NsId>
  ? DefaultModelInputRow<TContract, ModelName, NsId>[FieldName]
  : unknown;

type CriterionFromConstraintColumns<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Columns extends readonly string[],
  NsId extends string = never,
> = string extends Columns[number]
  ? Record<string, unknown>
  : {
      [C in Columns[number] as FieldNameForColumn<TContract, ModelName, C, NsId>]: Exclude<
        RowValueForField<
          TContract,
          ModelName,
          FieldNameForColumn<TContract, ModelName, C, NsId>,
          NsId
        >,
        null
      >;
    };

type ConstraintColumnsUnion<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  | PrimaryKeyConstraintColumns<TContract, ModelName, NsId>
  | UniqueConstraintColumns<TContract, ModelName, NsId>;

/** The value of one unique key of the model: its primary key or a unique constraint. On a collection narrowed to a variant with its own table, also a unique constraint of that table. */
export type UniqueConstraintCriterion<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> =
  | CriterionOf<TContract, ModelName, ConstraintColumnsUnion<TContract, ModelName, NsId>, NsId>
  | ([VariantValue] extends [string]
      ? NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
        ? Variant extends VariantCoordinate
          ? [ModelTable<TContract, Variant['model'], Variant['namespace']>] extends [
              ModelTable<TContract, ModelName, NsId>,
            ]
            ? never
            : CriterionOf<
                TContract,
                Variant['model'],
                UniqueConstraintColumns<TContract, Variant['model'], Variant['namespace']>,
                Variant['namespace']
              >
          : never
        : never
      : never);

type CriterionOf<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Columns,
  NsId extends string,
> = Columns extends readonly string[]
  ? CriterionFromConstraintColumns<TContract, ModelName, Columns, NsId>
  : never;

type UniqueIndexColumnName<Column> = Column extends string
  ? Column
  : Column extends { readonly name: infer Name extends string }
    ? Name
    : never;

type UniqueIndexConstraintColumns<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelStorageTableDef<TContract, ModelName, NsId> extends {
    readonly indexes: infer Indexes;
  }
    ? Indexes extends ReadonlyArray<infer Index>
      ? Index extends {
          readonly unique: true;
          readonly columns: infer Columns extends readonly unknown[];
        }
        ? Index extends { readonly where: string }
          ? never
          : { readonly [I in keyof Columns]: UniqueIndexColumnName<Columns[I]> }
        : never
      : never
    : never;

type ConflictTargetColumnsUnion<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  | ConstraintColumnsUnion<TContract, ModelName, NsId>
  | UniqueIndexConstraintColumns<TContract, ModelName, NsId>;

type FieldNamesOfColumns<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Columns extends string,
  NsId extends string = never,
> = Columns extends unknown ? FieldNameForColumn<TContract, ModelName, Columns, NsId> : never;

type KeyFieldSlots<Columns extends readonly string[], Fields extends string> = {
  readonly [I in keyof Columns]: Fields;
};

/**
 * One list per conflict target of the model, the primary key, a unique constraint or a unique index over plain columns with no condition: as many slots as the key has fields, each one of its fields, so its fields fit in any order. A repeated field fits the type and is refused when the call runs. A list of any field names when the contract's type does not name the keys.
 */
export type UniqueKeyFieldList<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = [ConflictTargetColumnsUnion<TContract, ModelName, NsId>] extends [never]
  ? readonly (keyof DefaultModelRow<TContract, ModelName, NsId> & string)[]
  : ConflictTargetColumnsUnion<TContract, ModelName, NsId> extends infer Columns
    ? Columns extends readonly string[]
      ? string extends Columns[number]
        ? readonly (keyof DefaultModelRow<TContract, ModelName, NsId> & string)[]
        : KeyFieldSlots<Columns, FieldNamesOfColumns<TContract, ModelName, Columns[number], NsId>>
      : never
    : never;

type RelationConnectCriterion<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> = [UniqueConstraintCriterion<TContract, ModelName, NsId, VariantValue>] extends [never]
  ? Record<string, unknown>
  : UniqueConstraintCriterion<TContract, ModelName, NsId, VariantValue>;

export type NestedCreateConflictAction = 'skip' | 'connect';

export interface NestedCreateOptions<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  ConflictAction extends NestedCreateConflictAction = NestedCreateConflictAction,
  NsId extends string = never,
> {
  readonly onConflict: ConflictAction;
  readonly conflictOn?: UniqueKeyFieldList<TContract, ModelName, NsId>;
}

export interface RelationMutationCreate<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> {
  readonly kind: 'create';
  readonly data: readonly MutationCreateInput<TContract, ModelName, NsId>[];
  readonly variant?: string;
  readonly options?: NestedCreateOptions<TContract, ModelName>;
}

export interface RelationMutationConnect<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> {
  readonly kind: 'connect';
  readonly criteria: readonly RelationConnectCriterion<TContract, ModelName, NsId>[];
  readonly state?: CollectionState;
}

export interface RelationMutationDisconnect<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> {
  readonly kind: 'disconnect';
  readonly criteria?: readonly RelationConnectCriterion<TContract, ModelName, NsId>[];
  readonly state?: CollectionState;
}

export type RelationMutationFilter<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined = undefined,
  NsId extends string = never,
> =
  | WhereArg
  | ((
      model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
      tools: ModelCallbackTools<TContract, ModelName, NsId, VariantValue>,
    ) => WhereCallbackResult<TContract>)
  | ShorthandWhereFilter<TContract, NsId & DomainNamespaceId<TContract>, ModelName, VariantValue>;

type CheckedRelationMutationFilter<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string,
  Given,
> =
  | WhereArg
  | ((
      model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
      tools: ModelCallbackTools<TContract, ModelName, NsId, VariantValue>,
    ) => WhereCallbackResult<TContract>)
  | CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, NsId & DomainNamespaceId<TContract>, ModelName, VariantValue>,
      {
        readonly 'this value may be undefined; if it is required, check it before the query; if the filter is optional, call where() only when there is a value, which then writes every related row; to match rows that have no value, pass null': never;
      }
    >;

export type RelationMutationUpdateAllData<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  ParentLinkFields extends string = never,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> = ScalarUpdateValues<TContract, ModelName, NsId, VariantValue> &
  WithoutParentLink<ParentLinkFields>;

type WithoutParentLink<ParentLinkFields extends string> = [ParentLinkFields] extends [never]
  ? unknown
  : { readonly [K in ParentLinkFields]?: never };

type RelationUpdateCallback<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  ParentLinkFields extends string,
  VariantValue extends string | undefined,
  NsId extends string,
  Values,
> = (
  model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
  tools: ModelCallbackTools<TContract, ModelName, NsId, VariantValue>,
) => ExactKeys<
  Values,
  RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId, VariantValue>
> & {
  [K in Extract<keyof Values, ParentLinkFields>]: never;
};

export interface RelationMutationUpdateAll<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> {
  readonly kind: 'updateAll';
  readonly state: CollectionState;
  readonly data: RelationMutationUpdateAllData<TContract, ModelName, never, NsId>;
}

export interface RelationMutationDeleteAll {
  readonly kind: 'deleteAll';
  readonly state: CollectionState;
}

export interface RelationMutationUpdateFirst<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> {
  readonly kind: 'updateFirst';
  readonly state: CollectionState;
  readonly data: RelationMutationUpdateAllData<TContract, ModelName, never, NsId>;
}

export interface RelationMutationDeleteFirst {
  readonly kind: 'deleteFirst';
  readonly state: CollectionState;
}

export type RelationMutation<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  | RelationMutationCreate<TContract, ModelName, NsId>
  | RelationMutationConnect<TContract, ModelName, NsId>
  | RelationMutationDisconnect<TContract, ModelName, NsId>
  | RelationMutationUpdateAll<TContract, ModelName, NsId>
  | RelationMutationDeleteAll
  | RelationMutationUpdateFirst<TContract, ModelName, NsId>
  | RelationMutationDeleteFirst;

type RelationThrough<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationsOf<TContract, ModelName, NsId> extends infer Rels extends Record<string, unknown>
    ? RelName extends keyof Rels
      ? Rels[RelName] extends {
          readonly through: infer Through extends {
            readonly table: string;
            readonly parentColumns: readonly string[];
            readonly childColumns: readonly string[];
          };
        }
        ? Through
        : never
      : never
    : never;

type HasJunctionThrough<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> = [RelationThrough<TContract, ModelName, RelName, NsId>] extends [never] ? false : true;

type RelationParentLinkFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  HasJunctionThrough<TContract, ModelName, RelName, NsId> extends true
    ? never
    : RelationCardinality<TContract, ModelName, RelName, NsId> extends 'N:1'
      ? never
      : RelationsOf<TContract, ModelName, NsId> extends infer Rels extends Record<string, unknown>
        ? RelName extends keyof Rels
          ? Rels[RelName] extends {
              readonly on: { readonly targetFields: readonly (infer Field extends string)[] };
            }
            ? Field
            : never
          : never
        : never;

type RelationLocalFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationsOf<TContract, ModelName, NsId> extends infer Rels extends Record<string, unknown>
    ? RelName extends keyof Rels
      ? Rels[RelName] extends {
          readonly on: { readonly localFields: readonly (infer Field extends string)[] };
        }
        ? Field
        : never
      : never
    : never;

type AnyFieldRequired<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Fields extends string,
  NsId extends string = never,
> = false extends (
  Fields extends string
    ? FieldNullable<TContract, ModelName, Fields, NsId>
    : never
)
  ? true
  : false;

/**
 * Resolves a storage table name to its owning domain model by scanning the
 * model map for the model whose `storage.table` and `storage.namespaceId`
 * match. Junction tables (e.g. `user_roles`) surface their generated model
 * (e.g. `UserRole`) so the junction's own field nullability/defaults can be
 * inspected.
 */
type ModelNameForTable<
  TContract extends Contract<SqlStorage>,
  NamespaceId extends string,
  TableName extends string,
> = {
  [M in keyof NamespaceModelsOf<TContract, NamespaceId> & string]: NamespaceModelsOf<
    TContract,
    NamespaceId
  >[M] extends {
    readonly storage: { readonly namespaceId: NamespaceId; readonly table: TableName };
  }
    ? M
    : never;
}[keyof NamespaceModelsOf<TContract, NamespaceId> & string];

/**
 * A junction field is a *payload* field when its backing column is neither a
 * parent-side nor a child-side foreign-key column of the join. Those payload
 * fields are the ones the relation API can't populate from `create`/`connect`.
 */
type JunctionPayloadFieldNames<
  TContract extends Contract<SqlStorage>,
  JunctionModel extends string,
  JoinColumns extends string,
  NsId extends string = never,
> = {
  [F in CreateFieldNames<TContract, JunctionModel, NsId>]: FieldColumnName<
    TContract,
    JunctionModel,
    F,
    NsId
  > extends JoinColumns
    ? never
    : F;
}[CreateFieldNames<TContract, JunctionModel, NsId>];

/**
 * True when the relation's junction carries at least one required payload
 * column — a non-join column that is not nullable and has no default. Such a
 * relation can't be populated through nested `create`, so its create input is
 * disabled at the type level (mirroring the runtime guard in
 * `relation-mutations.ts`).
 */
type HasRequiredJunctionPayload<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationThrough<TContract, ModelName, RelName, NsId> extends infer Through extends {
    readonly table: string;
    readonly namespaceId: string;
    readonly parentColumns: readonly string[];
    readonly childColumns: readonly string[];
  }
    ? ModelNameForTable<
        TContract,
        Through['namespaceId'],
        Through['table']
      > extends infer JunctionModel extends string
      ? JunctionPayloadFieldNames<
          TContract,
          JunctionModel,
          Through['parentColumns'][number] | Through['childColumns'][number],
          Through['namespaceId']
        > extends infer PayloadFields extends string
        ? {
            [F in PayloadFields]: IsOptionalCreateField<
              TContract,
              JunctionModel,
              F,
              Through['namespaceId']
            > extends true
              ? never
              : F;
          }[PayloadFields] extends never
          ? false
          : true
        : false
      : false
    : false;

type DisconnectMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  BareDisconnectDisabled extends boolean,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> = BareDisconnectDisabled extends true
  ? (
      criteria: readonly RelationConnectCriterion<TContract, ModelName, NsId, VariantValue>[],
    ) => RelationMutationDisconnect<TContract, ModelName, NsId>
  : {
      (): RelationMutationDisconnect<TContract, ModelName, NsId>;
      (
        criteria: readonly RelationConnectCriterion<TContract, ModelName, NsId, VariantValue>[],
      ): RelationMutationDisconnect<TContract, ModelName, NsId>;
    };

export type RelationMutationResult<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  | RelationMutation<TContract, ModelName, NsId>
  | readonly RelationMutation<TContract, ModelName, NsId>[];

export type ToOneRelationMutationResult<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  | RelationMutation<TContract, ModelName, NsId>
  | readonly []
  | readonly [RelationMutation<TContract, ModelName, NsId>];

export interface SingleRowRelationMutator<
  in out TContract extends Contract<SqlStorage>,
  in out ModelName extends string,
  in out ParentLinkFields extends string = never,
  in out VariantValue extends string | undefined = undefined,
  in out NsId extends string = never,
  in out DeleteDisabled extends boolean = false,
> {
  where<Given extends object>(
    filter: CheckedRelationMutationFilter<TContract, ModelName, VariantValue, NsId, Given>,
  ): SingleRowRelationMutator<
    TContract,
    ModelName,
    ParentLinkFields,
    VariantValue,
    NsId,
    DeleteDisabled
  >;
  updateFirst<Values>(
    data:
      | RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId, VariantValue>
      | RelationUpdateCallback<TContract, ModelName, ParentLinkFields, VariantValue, NsId, Values>,
  ): RelationMutationUpdateFirst<TContract, ModelName, NsId>;
  deleteFirst: DeleteDisabled extends true
    ? (unavailable: never) => RelationMutationDeleteFirst
    : () => RelationMutationDeleteFirst;
}

export interface FilteredRelationMutator<
  in out TContract extends Contract<SqlStorage>,
  in out ModelName extends string,
  in out ParentLinkFields extends string = never,
  in out VariantValue extends string | undefined = undefined,
  in out NsId extends string = never,
> extends SingleRowRelationMutator<TContract, ModelName, ParentLinkFields, VariantValue, NsId> {
  where<Given extends object>(
    filter: CheckedRelationMutationFilter<TContract, ModelName, VariantValue, NsId, Given>,
  ): FilteredRelationMutator<TContract, ModelName, ParentLinkFields, VariantValue, NsId>;
  updateAll<Values>(
    data:
      | RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId, VariantValue>
      | RelationUpdateCallback<TContract, ModelName, ParentLinkFields, VariantValue, NsId, Values>,
  ): RelationMutationUpdateAll<TContract, ModelName, NsId>;
  deleteAll(): RelationMutationDeleteAll;
}

export type RelationWrites = 'many' | 'one' | 'none';

type NarrowedRelationMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Writes extends RelationWrites,
  ParentLinkFields extends string,
  DeleteDisabled extends boolean,
  VariantValue extends string | undefined = undefined,
  NsId extends string = never,
> = Writes extends 'one'
  ? SingleRowRelationMutator<
      TContract,
      ModelName,
      ParentLinkFields,
      VariantValue,
      NsId,
      DeleteDisabled
    >
  : FilteredRelationMutator<TContract, ModelName, ParentLinkFields, VariantValue, NsId>;

export interface RelationMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  LinkWritesDisabled extends boolean = false,
  BareDisconnectDisabled extends boolean = false,
  DisconnectDisabled extends boolean = false,
  Writes extends RelationWrites = 'many',
  ParentLinkFields extends string = never,
  NsId extends string = never,
  ConflictActions extends NestedCreateConflictAction = NestedCreateConflictAction,
  DeleteDisabled extends boolean = false,
> {
  create(
    data: LinkWritesDisabled extends true
      ? never
      : NestedRowInput<TContract, ModelName, NsId, MutationCreateInput<TContract, ModelName, NsId>>,
  ): RelationMutationCreate<TContract, ModelName, NsId>;
  create(
    data: LinkWritesDisabled extends true
      ? never
      : readonly NestedRowInput<
          TContract,
          ModelName,
          NsId,
          MutationCreateInput<TContract, ModelName, NsId>
        >[],
  ): RelationMutationCreate<TContract, ModelName, NsId>;
  create(
    data: LinkWritesDisabled extends true
      ? never
      : NestedRowInput<
          TContract,
          ModelName,
          NsId,
          ConflictRowCreateInput<TContract, ModelName, NsId>
        >,
    options?: RelationCreateOptions<TContract, ModelName, ConflictActions, NsId>,
  ): RelationMutationCreate<TContract, ModelName, NsId>;
  create(
    data: LinkWritesDisabled extends true
      ? never
      : readonly NestedRowInput<
          TContract,
          ModelName,
          NsId,
          ConflictRowCreateInput<TContract, ModelName, NsId>
        >[],
    options?: RelationCreateOptions<TContract, ModelName, ConflictActions, NsId>,
  ): RelationMutationCreate<TContract, ModelName, NsId>;
  connect(
    criterion: LinkWritesDisabled extends true
      ? never
      : RelationConnectCriterion<TContract, ModelName, NsId>,
  ): RelationMutationConnect<TContract, ModelName, NsId>;
  connect(
    criteria: LinkWritesDisabled extends true
      ? never
      : readonly RelationConnectCriterion<TContract, ModelName, NsId>[],
  ): RelationMutationConnect<TContract, ModelName, NsId>;
  readonly disconnect: DisconnectDisabled extends true
    ? (criteria: never) => RelationMutationDisconnect<TContract, ModelName, NsId>
    : DisconnectMutator<TContract, ModelName, BareDisconnectDisabled, NsId>;
  readonly where: Writes extends 'none'
    ? (
        input: never,
      ) => FilteredRelationMutator<TContract, ModelName, ParentLinkFields, undefined, NsId>
    : NarrowedRelationMutator<
        TContract,
        ModelName,
        Writes,
        ParentLinkFields,
        DeleteDisabled,
        undefined,
        NsId
      >['where'];
  readonly updateAll: Writes extends 'many'
    ? FilteredRelationMutator<TContract, ModelName, ParentLinkFields, undefined, NsId>['updateAll']
    : (data: never) => RelationMutationUpdateAll<TContract, ModelName, NsId>;
  readonly deleteAll: Writes extends 'many'
    ? FilteredRelationMutator<TContract, ModelName, ParentLinkFields, undefined, NsId>['deleteAll']
    : (unavailable: never) => RelationMutationDeleteAll;
  readonly updateFirst: Writes extends 'one'
    ? SingleRowRelationMutator<
        TContract,
        ModelName,
        ParentLinkFields,
        undefined,
        NsId
      >['updateFirst']
    : (data: never) => RelationMutationUpdateFirst<TContract, ModelName, NsId>;
  readonly deleteFirst: Writes extends 'one'
    ? SingleRowRelationMutator<
        TContract,
        ModelName,
        ParentLinkFields,
        undefined,
        NsId,
        DeleteDisabled
      >['deleteFirst']
    : (unavailable: never) => RelationMutationDeleteFirst;
}

/** A row of a nested create without `variant()`: `Row`, unless the target is a polymorphic model. */
type NestedRowInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
  Row,
> =
  IsPolymorphicBase<TContract, ModelName, NsId> extends true
    ? BaseRowRefusal<TContract, ModelName, NsId>
    : Row;

type NestedVariantCreateInput<
  TContract extends Contract<SqlStorage>,
  BaseModelName extends string,
  VariantValue extends string,
  NsId extends string = never,
> = Omit<
  MutationCreateInput<TContract, BaseModelName, NsId>,
  DiscriminatorFieldName<TContract, BaseModelName, NsId>
> &
  MutationCreateInput<
    TContract,
    VariantModelName<TContract, BaseModelName, VariantValue, NsId>,
    VariantModelNamespace<TContract, BaseModelName, VariantValue, NsId>
  >;

type NestedVariantConflictRowCreateInput<
  TContract extends Contract<SqlStorage>,
  BaseModelName extends string,
  VariantValue extends string,
  NsId extends string = never,
> = Omit<
  ConflictRowCreateInput<TContract, BaseModelName, NsId>,
  DiscriminatorFieldName<TContract, BaseModelName, NsId>
> &
  ConflictRowCreateInput<
    TContract,
    VariantModelName<TContract, BaseModelName, VariantValue, NsId>,
    VariantModelNamespace<TContract, BaseModelName, VariantValue, NsId>
  >;

type ModelTable<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends {
    readonly storage: { readonly table: infer Table extends string };
  }
    ? Table
    : never;

/**
 * The conflict actions a create through `variant()` takes: none for a variant stored in a table other than its base model's, which the runtime refuses with `ORM.OPERATION_UNSUPPORTED`.
 */
type VariantConflictActions<
  TContract extends Contract<SqlStorage>,
  BaseModelName extends string,
  VariantValue extends string,
  ConflictActions extends NestedCreateConflictAction,
  NsId extends string = never,
> = [
  ModelTable<
    TContract,
    VariantModelName<TContract, BaseModelName, VariantValue, NsId>,
    VariantModelNamespace<TContract, BaseModelName, VariantValue, NsId>
  >,
] extends [ModelTable<TContract, BaseModelName, NsId>]
  ? ConflictActions
  : never;

export interface VariantRelationMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string,
  LinkWritesDisabled extends boolean = false,
  BareDisconnectDisabled extends boolean = false,
  DisconnectDisabled extends boolean = false,
  Writes extends RelationWrites = 'many',
  ParentLinkFields extends string = never,
  NsId extends string = never,
  ConflictActions extends NestedCreateConflictAction = NestedCreateConflictAction,
  DeleteDisabled extends boolean = false,
> extends Pick<
    RelationMutator<
      TContract,
      ModelName,
      LinkWritesDisabled,
      BareDisconnectDisabled,
      DisconnectDisabled,
      Writes,
      ParentLinkFields,
      NsId,
      ConflictActions,
      DeleteDisabled
    >,
    'deleteAll' | 'deleteFirst'
  > {
  connect(
    criterion: LinkWritesDisabled extends true
      ? never
      : RelationConnectCriterion<TContract, ModelName, NsId, VariantValue>,
  ): RelationMutationConnect<TContract, ModelName, NsId>;
  connect(
    criteria: LinkWritesDisabled extends true
      ? never
      : readonly RelationConnectCriterion<TContract, ModelName, NsId, VariantValue>[],
  ): RelationMutationConnect<TContract, ModelName, NsId>;
  readonly disconnect: DisconnectDisabled extends true
    ? (criteria: never) => RelationMutationDisconnect<TContract, ModelName, NsId>
    : DisconnectMutator<TContract, ModelName, BareDisconnectDisabled, NsId, VariantValue>;
  readonly updateAll: Writes extends 'many'
    ? FilteredRelationMutator<
        TContract,
        ModelName,
        ParentLinkFields,
        VariantValue,
        NsId
      >['updateAll']
    : (data: never) => RelationMutationUpdateAll<TContract, ModelName, NsId>;
  readonly updateFirst: Writes extends 'one'
    ? SingleRowRelationMutator<
        TContract,
        ModelName,
        ParentLinkFields,
        VariantValue,
        NsId
      >['updateFirst']
    : (data: never) => RelationMutationUpdateFirst<TContract, ModelName, NsId>;
  readonly where: Writes extends 'none'
    ? (
        input: never,
      ) => FilteredRelationMutator<TContract, ModelName, ParentLinkFields, VariantValue, NsId>
    : NarrowedRelationMutator<
        TContract,
        ModelName,
        Writes,
        ParentLinkFields,
        DeleteDisabled,
        VariantValue,
        NsId
      >['where'];
  create(
    data: LinkWritesDisabled extends true
      ? never
      : NestedVariantCreateInput<TContract, ModelName, VariantValue, NsId>,
  ): RelationMutationCreate<TContract, ModelName, NsId>;
  create(
    data: LinkWritesDisabled extends true
      ? never
      : readonly NestedVariantCreateInput<TContract, ModelName, VariantValue, NsId>[],
  ): RelationMutationCreate<TContract, ModelName, NsId>;
  create(
    data: LinkWritesDisabled extends true
      ? never
      : NestedVariantConflictRowCreateInput<TContract, ModelName, VariantValue, NsId>,
    options?: RelationCreateOptions<
      TContract,
      ModelName,
      VariantConflictActions<TContract, ModelName, VariantValue, ConflictActions, NsId>,
      NsId
    >,
  ): RelationMutationCreate<TContract, ModelName, NsId>;
  create(
    data: LinkWritesDisabled extends true
      ? never
      : readonly NestedVariantConflictRowCreateInput<TContract, ModelName, VariantValue, NsId>[],
    options?: RelationCreateOptions<
      TContract,
      ModelName,
      VariantConflictActions<TContract, ModelName, VariantValue, ConflictActions, NsId>,
      NsId
    >,
  ): RelationMutationCreate<TContract, ModelName, NsId>;
}

type RelationMutatorVariant<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  LinkWritesDisabled extends boolean,
  BareDisconnectDisabled extends boolean,
  VariantDisconnectDisabled extends boolean,
  Writes extends RelationWrites,
  ParentLinkFields extends string,
  NsId extends string,
  ConflictActions extends NestedCreateConflictAction,
  DeleteDisabled extends boolean,
> =
  IsPolymorphicBase<TContract, ModelName, NsId> extends true
    ? {
        variant<V extends DiscriminatorValues<TContract, ModelName, NsId>>(
          value: V,
        ): VariantRelationMutator<
          TContract,
          ModelName,
          V,
          LinkWritesDisabled,
          BareDisconnectDisabled,
          VariantDisconnectDisabled,
          Writes,
          ParentLinkFields,
          NsId,
          ConflictActions,
          DeleteDisabled
        >;
      }
    : unknown;

type RelationWritesOf<Context extends 'create' | 'update', Cardinality> = Context extends 'create'
  ? 'none'
  : Cardinality extends '1:1' | 'N:1'
    ? 'one'
    : 'many';

type RelationDeleteDisabled<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string,
  Cardinality,
> = Cardinality extends 'N:1'
  ? AnyFieldRequired<
      TContract,
      ModelName,
      RelationLocalFields<TContract, ModelName, RelName, NsId>,
      NsId
    >
  : false;

type RelationTargetNamespaceKey<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationsOf<TContract, ModelName, NsId> extends infer Rels extends Record<string, unknown>
    ? RelName extends keyof Rels
      ? Rels[RelName] extends { readonly to: { readonly namespace: infer N extends string } }
        ? ContractNamespaceKey<TContract, N>
        : never
      : never
    : never;

type RelationCreateOptions<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  ConflictActions extends NestedCreateConflictAction,
  NsId extends string = never,
> = [ConflictActions] extends [never]
  ? never
  : NestedCreateOptions<TContract, ModelName, ConflictActions, NsId>;

type RelationConflictActions<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationCardinality<TContract, ModelName, RelName, NsId> extends '1:1' | 'N:1' | 'N:M'
    ? 'connect'
    : NestedCreateConflictAction;

type RelationMutationCallback<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends RelationNames<TContract, ModelName, NsId>,
  Context extends 'create' | 'update',
  NsId extends string,
  TargetModel extends string = RelatedModelName<TContract, ModelName, RelName, NsId> & string,
  TargetNs extends string = RelationTargetNamespaceKey<TContract, ModelName, RelName, NsId>,
  Cardinality = RelationCardinality<TContract, ModelName, RelName, NsId>,
> = (
  mutator: RelationMutator<
    TContract,
    TargetModel,
    HasRequiredJunctionPayload<TContract, ModelName, RelName, NsId>,
    HasJunctionThrough<TContract, ModelName, RelName, NsId>,
    Context extends 'create'
      ? true
      : Cardinality extends 'N:1'
        ? AnyFieldRequired<
            TContract,
            ModelName,
            RelationLocalFields<TContract, ModelName, RelName, NsId>,
            NsId
          >
        : AnyFieldRequired<
            TContract,
            TargetModel,
            RelationParentLinkFields<TContract, ModelName, RelName, NsId>,
            TargetNs
          >,
    RelationWritesOf<Context, Cardinality>,
    RelationParentLinkFields<TContract, ModelName, RelName, NsId>,
    TargetNs,
    RelationConflictActions<TContract, ModelName, RelName, NsId>,
    RelationDeleteDisabled<TContract, ModelName, RelName, NsId, Cardinality>
  > &
    RelationMutatorVariant<
      TContract,
      TargetModel,
      HasRequiredJunctionPayload<TContract, ModelName, RelName, NsId>,
      HasJunctionThrough<TContract, ModelName, RelName, NsId>,
      Context extends 'create'
        ? true
        : Cardinality extends 'N:1'
          ? AnyFieldRequired<
              TContract,
              ModelName,
              RelationLocalFields<TContract, ModelName, RelName, NsId>,
              NsId
            >
          : AnyFieldRequired<
              TContract,
              TargetModel,
              RelationParentLinkFields<TContract, ModelName, RelName, NsId>,
              TargetNs
            >,
      RelationWritesOf<Context, Cardinality>,
      RelationParentLinkFields<TContract, ModelName, RelName, NsId>,
      TargetNs,
      RelationConflictActions<TContract, ModelName, RelName, NsId>,
      RelationDeleteDisabled<TContract, ModelName, RelName, NsId, Cardinality>
    >,
) => Cardinality extends '1:1' | 'N:1'
  ? ToOneRelationMutationResult<TContract, TargetModel, TargetNs>
  : RelationMutationResult<TContract, TargetModel, TargetNs>;

/** The callback on a relation to a variant: its mutator is the one `variant()` gives on a relation to the base model, which has no `variant()` of its own. */
type VariantRelationMutationCallback<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends RelationNames<TContract, ModelName, NsId>,
  Context extends 'create' | 'update',
  NsId extends string,
  Variant extends string = RelatedModelName<TContract, ModelName, RelName, NsId> & string,
  VariantNs extends string = RelationTargetNamespaceKey<TContract, ModelName, RelName, NsId>,
  Target extends CollectionTarget = CollectionTargetOf<TContract, Variant, VariantNs>,
  Cardinality = RelationCardinality<TContract, ModelName, RelName, NsId>,
> = (
  mutator: VariantRelationMutator<
    TContract,
    Target['model'],
    Target['variantValue'] & string,
    HasRequiredJunctionPayload<TContract, ModelName, RelName, NsId>,
    HasJunctionThrough<TContract, ModelName, RelName, NsId>,
    Context extends 'create'
      ? true
      : Cardinality extends 'N:1'
        ? AnyFieldRequired<
            TContract,
            ModelName,
            RelationLocalFields<TContract, ModelName, RelName, NsId>,
            NsId
          >
        : AnyFieldRequired<
            TContract,
            Variant,
            RelationParentLinkFields<TContract, ModelName, RelName, NsId>,
            VariantNs
          >,
    RelationWritesOf<Context, Cardinality>,
    RelationParentLinkFields<TContract, ModelName, RelName, NsId>,
    Target['namespace'],
    RelationConflictActions<TContract, ModelName, RelName, NsId>,
    RelationDeleteDisabled<TContract, ModelName, RelName, NsId, Cardinality>
  >,
) => Cardinality extends '1:1' | 'N:1'
  ? ToOneRelationMutationResult<TContract, Target['model'], Target['namespace']>
  : RelationMutationResult<TContract, Target['model'], Target['namespace']>;

type RelationMutationFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Context extends 'create' | 'update' = 'update',
  NsId extends string = never,
> = Partial<{
  [K in RelationNames<TContract, ModelName, ConcreteNsId<NsId>>]: NamespaceModelsOf<
    TContract,
    RelationTargetNamespaceKey<TContract, ModelName, K, ConcreteNsId<NsId>>
  > extends VariantModelNamed<RelatedModelName<TContract, ModelName, K, ConcreteNsId<NsId>>>
    ? VariantRelationMutationCallback<TContract, ModelName, K, Context, ConcreteNsId<NsId>>
    : RelationMutationCallback<TContract, ModelName, K, Context, ConcreteNsId<NsId>>;
}>;

type AllModelRelationEntries<TContract extends Contract<SqlStorage>> = {
  [Ns in keyof TContract['domain']['namespaces']]: {
    [M in keyof TContract['domain']['namespaces'][Ns]['models']]: TContract['domain']['namespaces'][Ns]['models'][M] extends {
      readonly relations: infer R extends Record<string, unknown>;
    }
      ? R[keyof R]
      : never;
  }[keyof TContract['domain']['namespaces'][Ns]['models']];
}[keyof TContract['domain']['namespaces']];

type RelationDefWithTargetFields = {
  readonly to: { readonly model: string };
  readonly on: {
    readonly targetFields: readonly string[];
  };
};

type InboundRelationsByModel<TContract extends Contract<SqlStorage>> = {
  [Relation in Extract<
    AllModelRelationEntries<TContract>,
    RelationDefWithTargetFields
  > as Relation['to']['model']]: Relation;
};

// Reads the model as a property. `keyof` of a mapped type with an `as` clause is computed again at each use, so its cost would grow with the schema for every model.
type ChildForeignKeyFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = ModelName extends unknown
  ? InboundRelationsByModel<TContract> extends { readonly [M in ModelName]: infer Relation }
    ? Relation extends {
        readonly on: {
          readonly targetFields: infer Fields extends readonly string[];
        };
      }
      ? [NsId] extends [never]
        ? Fields[number]
        : Relation extends { readonly to: { readonly namespace: infer Target extends string } }
          ? Target extends NsId
            ? Fields[number]
            : never
          : Fields[number]
      : never
    : never
  : never;

type NestedOptionalCreateFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  | OptionalCreateFieldNames<TContract, ModelName, NsId>
  | Extract<
      ChildForeignKeyFieldNames<TContract, ModelName, ConcreteNsId<NsId>>,
      CreateFieldNames<TContract, ModelName, NsId>
    >;

type NestedRequiredCreateFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = Exclude<
  CreateFieldNames<TContract, ModelName, NsId>,
  NestedOptionalCreateFieldNames<TContract, ModelName, NsId>
>;

type NestedCreateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = Pick<
  DefaultModelInputRow<TContract, ModelName, NsId>,
  NestedRequiredCreateFieldNames<TContract, ModelName, NsId>
> &
  Partial<
    Pick<
      DefaultModelInputRow<TContract, ModelName, NsId>,
      NestedOptionalCreateFieldNames<TContract, ModelName, NsId>
    >
  >;

export type MutationCreateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = NestedCreateInput<TContract, ModelName, NsId> &
  RelationMutationFields<TContract, ModelName, 'create', NsId>;

type RowKeyedRelationNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [K in RelationNames<TContract, ModelName, NsId>]: RelationCardinality<
    TContract,
    ModelName,
    K,
    NsId
  > extends 'N:1'
    ? K
    : never;
}[RelationNames<TContract, ModelName, NsId>];

type ConflictRowRelationFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = Omit<
  RelationMutationFields<TContract, ModelName, 'create', NsId>,
  RowKeyedRelationNames<TContract, ModelName, ConcreteNsId<NsId>>
>;

/**
 * The data of a nested create row with `onConflict`: a callback on a many-to-one relation, whose foreign key is on the row, is left out, because it would write before the database decides whether the row conflicts.
 */
export type ConflictRowCreateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = NestedCreateInput<TContract, ModelName, NsId> &
  ConflictRowRelationFields<TContract, ModelName, NsId>;

/** The required fields that a relation of the model uses, on either side, or that a relation of another model points to. */
type RelationKeyFieldNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = Extract<
  Exclude<
    RequiredCreateFieldNames<TContract, ModelName, NsId>,
    DiscriminatorFieldName<TContract, ModelName, NsId>
  >,
  | RelationLocalFields<
      TContract,
      ModelName,
      RelationNames<TContract, ModelName, ConcreteNsId<NsId>>,
      ConcreteNsId<NsId>
    >
  | ChildForeignKeyFieldNames<TContract, ModelName, ConcreteNsId<NsId>>
>;

/** The many-to-one relations that use the field as their key. A callback on one of them gives the field, because the related row is written first and its key copied. A callback on any other relation gives the new row nothing. */
type RelationNamesHoldingKey<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  FieldName extends string,
  NsId extends string,
> = {
  [K in RowKeyedRelationNames<TContract, ModelName, NsId>]: FieldName extends RelationLocalFields<
    TContract,
    ModelName,
    K,
    NsId
  >
    ? K
    : never;
}[RowKeyedRelationNames<TContract, ModelName, NsId>];

/** The fields every new row of the model has, apart from its keys. */
type RequiredRowFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = Pick<
  DefaultModelInputRow<TContract, ModelName, NsId>,
  Exclude<
    RequiredCreateFieldNames<TContract, ModelName, NsId>,
    RelationKeyFieldNames<TContract, ModelName, NsId>
  >
>;

/** The other fields of a new row, with the keys, and its relation callbacks. */
type OptionalRowFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = Pick<
  DefaultModelInputRow<TContract, ModelName, NsId>,
  | OptionalCreateFieldNames<TContract, ModelName, NsId>
  | RelationKeyFieldNames<TContract, ModelName, NsId>
> &
  RelationMutationFields<TContract, ModelName, 'create', NsId>;

type RelationKey = { readonly value: unknown; readonly relations: string };

/** For each field of `RelationKeyFieldNames`, the value it takes and the relations whose callback gives it, if any. */
type RelationKeys<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = {
  [Field in RelationKeyFieldNames<TContract, ModelName, NsId>]: {
    readonly value: DefaultModelInputRow<TContract, ModelName, NsId>[Field];
    readonly relations: RelationNamesHoldingKey<TContract, ModelName, Field, ConcreteNsId<NsId>>;
  };
};

/**
 * The row `create()` takes, with its key fields optional: the model's, or the base model's and the variant's without the discriminator.
 *
 * The optional properties are one object type. TypeScript compares a row that contains a type parameter with each member of an intersection, and refuses it for a member that has only optional properties when the row's known part shares none of them.
 */
type CreateRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string,
> = VariantValue extends string
  ? Omit<
      RequiredRowFields<TContract, ModelName, NsId>,
      DiscriminatorFieldName<TContract, ModelName, NsId>
    > &
      RequiredRowFields<
        TContract,
        VariantModelName<TContract, ModelName, VariantValue, NsId>,
        VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
      > &
      Partial<
        Omit<
          OptionalRowFields<TContract, ModelName, NsId>,
          DiscriminatorFieldName<TContract, ModelName, NsId>
        > &
          OptionalRowFields<
            TContract,
            VariantModelName<TContract, ModelName, VariantValue, NsId>,
            VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
          >
      >
  : RequiredRowFields<TContract, ModelName, NsId> &
      Partial<OptionalRowFields<TContract, ModelName, NsId>>;

type OneRequired<T> = {
  [K in keyof T]-?: Required<Pick<T, K>>;
}[keyof T];

/** At least one relation callback of the model, or of the base model or its variant. */
type CreateRowCallbacks<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string,
> =
  | OneRequired<RelationMutationFields<TContract, ModelName, 'create', NsId>>
  | (VariantValue extends string
      ? OneRequired<
          RelationMutationFields<
            TContract,
            VariantModelName<TContract, ModelName, VariantValue, NsId>,
            'create',
            VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
          >
        >
      : never);

/** The keys of `CreateRow`. The base model's and the variant's cannot share a name, because a contract refuses it. */
type CreateRowKeys<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string,
> = VariantValue extends string
  ? RelationKeys<TContract, ModelName, NsId> &
      RelationKeys<
        TContract,
        VariantModelName<TContract, ModelName, VariantValue, NsId>,
        VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
      >
  : RelationKeys<TContract, ModelName, NsId>;

type RelationsOfKey<Key> = Key extends RelationKey ? Key['relations'] : never;

type KeyFields<Keys, Names extends keyof Keys> = {
  [K in Names]: Keys[K] extends RelationKey ? Keys[K]['value'] : never;
};

type MissingKeyNames<Names, Keys> = {
  [K in keyof Keys]: [Extract<Names, K | RelationsOfKey<Keys[K]>>] extends [never] ? K : never;
}[keyof Keys];

type MissingKeysOfRow<Given, Keys> = Given extends unknown
  ? string extends keyof Given
    ? never
    : MissingKeyNames<keyof Given, Keys>
  : never;

/** `'complete'` when a member of `Given` lacks no key, otherwise `never`. */
type CompleteRow<Given, Keys> = [object] extends [Given]
  ? 'complete'
  : Given extends unknown
    ? [MissingKeysOfRow<Given, Keys>] extends [never]
      ? 'complete'
      : never
    : never;

// TypeScript infers `Given` from the last branch of `CheckedCreateInput`, which is never taken. In its first pass over a row with an inline callback it has not inferred it yet, and `Given` is `object`.
//
// A row whose type contains a type parameter may have more properties than the compiler knows, so it gets only the check against `Row`. TypeScript cannot decide the condition for such a row, and then compares the row with the lookup's constraint, which is `Row`, because `never` adds nothing to it. For a row that certainly lacks a key the lookup is `never`, and the second member of the union remains, so the compile error names the keys.
type RowWithKeys<Given, Row, Keys> =
  | { readonly complete: Row }[[CompleteRow<Given, Keys>] extends [never] ? never : 'complete']
  | ([CompleteRow<Given, Keys>] extends [never]
      ? KeyFields<Keys, MissingKeysOfRow<Given, Keys>> & Row
      : never);

type UpdateRelationFields<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = [RelationNames<TContract, ModelName, ConcreteNsId<NsId>>] extends [never]
  ? unknown
  : RelationMutationFields<TContract, ModelName, 'update', NsId>;

export type MutationUpdateInput<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> = ScalarUpdateValues<TContract, ModelName, NsId, VariantValue> &
  UpdateRelationFields<TContract, ModelName, NsId> &
  ([VariantValue] extends [string]
    ? OrUnknown<
        NarrowedVariant<TContract, ModelName, VariantValue, NsId> extends infer Variant
          ? Variant extends VariantCoordinate
            ? UpdateRelationFields<TContract, Variant['model'], Variant['namespace']>
            : never
          : never
      >
    : unknown);

type ModelRelations<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> =
  ModelDef<TContract, ModelName, NsId> extends { readonly relations: infer R }
    ? R extends Record<string, unknown>
      ? R
      : Record<string, never>
    : Record<string, never>;

type ExactRecord<T> =
  T extends Record<string, unknown>
    ? string extends keyof T
      ? Record<string, never>
      : T
    : Record<string, never>;

export type RelationsOf<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = ExactRecord<ModelRelations<TContract, ModelName, NsId>>;

export type RelationNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = (string extends keyof RelationsOf<TContract, ModelName, NsId>
  ? never
  : {
      // A relation typed `never` points into another contract space, which queries cannot follow (ADR 226).
      [K in keyof RelationsOf<TContract, ModelName, NsId>]: RelationsOf<
        TContract,
        ModelName,
        NsId
      >[K] extends never
        ? never
        : K;
    }[keyof RelationsOf<TContract, ModelName, NsId>]) &
  string;

type IsUnion<T, Whole = T> = T extends Whole ? ([Whole] extends [T] ? false : true) : never;

type IsSingletonString<T> = [T] extends [string]
  ? string extends T
    ? false
    : IsUnion<T> extends true
      ? false
      : true
  : false;

type VariantDeclaredRelationKeys<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string,
> = VariantValue extends string
  ? keyof RelationsOf<
      TContract,
      VariantModelName<TContract, ModelName, VariantValue, NsId>,
      VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
    >
  : never;

type SelectedVariantDeclaredRelationKeys<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string,
> = VariantDeclaredRelationKeys<
  TContract,
  ModelName,
  string extends VariantValue ? DiscriminatorValues<TContract, ModelName, NsId> : VariantValue,
  NsId
>;

export type VariantAwareIncludeRelationNames<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  NsId extends string = never,
> =
  IsSingletonString<VariantValue> extends true
    ?
        | RelationNames<
            TContract,
            VariantModelName<TContract, ModelName, VariantValue, NsId>,
            VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
          >
        | Exclude<
            RelationNames<TContract, ModelName, NsId>,
            keyof RelationsOf<
              TContract,
              VariantModelName<TContract, ModelName, VariantValue, NsId>,
              VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
            >
          >
    : [VariantValue] extends [string]
      ? Exclude<
          RelationNames<TContract, ModelName, NsId>,
          SelectedVariantDeclaredRelationKeys<TContract, ModelName, VariantValue, NsId>
        >
      : RelationNames<TContract, ModelName, NsId>;

export type IncludeRelationOwner<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  RelName extends string,
  NsId extends string = never,
> =
  IsSingletonString<VariantValue> extends true
    ? RelName extends keyof RelationsOf<
        TContract,
        VariantModelName<TContract, ModelName, VariantValue, NsId>,
        VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
      >
      ? VariantModelName<TContract, ModelName, VariantValue, NsId>
      : ModelName
    : ModelName;

export type IncludeRelationOwnerNamespace<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue,
  RelName extends string,
  NsId extends string = never,
> =
  IsSingletonString<VariantValue> extends true
    ? RelName extends keyof RelationsOf<
        TContract,
        VariantModelName<TContract, ModelName, VariantValue, NsId>,
        VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
      >
      ? VariantModelNamespace<TContract, ModelName, VariantValue, NsId>
      : NsId
    : NsId;

type RelationModelName<Relation> = Relation extends {
  readonly to: { readonly model: infer To extends string };
}
  ? To
  : never;

export type RelatedModelName<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationsOf<TContract, ModelName, NsId> extends infer Rels
    ? Rels extends Record<string, unknown>
      ? RelName extends keyof Rels
        ? RelationModelName<Rels[RelName]>
        : never
      : never
    : never;

type ContractNamespaceKey<TContract extends Contract<SqlStorage>, NsId extends string> = {
  [K in keyof TContract['domain']['namespaces'] & string]: NsId extends K ? K : never;
}[keyof TContract['domain']['namespaces'] & string];

// The namespace coordinate the relation's target model lives in, read from the
// relation's `to.namespace`. Lets a relation reached through an explicit
// namespace facet resolve its included row at the target namespace rather than
// the parent facet's. Without a facet coordinate (`never`) it stays `never` so
// the included row resolves through the same default path as before — a
// non-facet collection's include shape is unchanged.
export type RelationTargetNamespace<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> = [NsId] extends [never]
  ? never
  : RelationsOf<TContract, ModelName, NsId> extends infer Rels
    ? Rels extends Record<string, unknown>
      ? RelName extends keyof Rels
        ? Rels[RelName] extends { readonly to: { readonly namespace: infer N extends string } }
          ? ContractNamespaceKey<TContract, N>
          : never
        : never
      : never
    : never;

/** The collection a relation's target stands for: a relation to a variant reaches the base model's collection narrowed to it. */
export type RelationTarget<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> = CollectionTargetOf<
  TContract,
  RelatedModelName<TContract, ModelName, RelName, NsId> & string,
  RelationTargetNamespace<TContract, ModelName, RelName, NsId>
>;

type RelationCardinalityFromRelation<Relation> = Relation extends {
  readonly cardinality: infer Cardinality extends RelationCardinalityTag;
}
  ? Cardinality
  : '1:N';

export type RelationCardinality<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationsOf<TContract, ModelName, NsId> extends infer Rels
    ? Rels extends Record<string, unknown>
      ? RelName extends keyof Rels
        ? RelationCardinalityFromRelation<Rels[RelName]>
        : '1:N'
      : '1:N'
    : '1:N';

type IsToOneRelationNullable<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> =
  RelationsOf<TContract, ModelName, NsId> extends infer Rels extends Record<string, unknown>
    ? RelName extends keyof Rels
      ? Rels[RelName] extends { readonly nullable: false }
        ? false
        : true
      : true
    : true;

export type IncludeRelationValue<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  IncludedRow,
  NsId extends string = never,
> =
  RelationCardinality<TContract, ModelName, RelName, NsId> extends '1:1' | 'N:1'
    ? IsToOneRelationNullable<TContract, ModelName, RelName, NsId> extends true
      ? IncludedRow | null
      : IncludedRow
    : IncludedRow[];

// The union of model names across every domain namespace, scanned per-namespace
// so a model unique to one namespace under a same-bare-name collision is not
// dropped (a single keyed map would collapse to the shared-key intersection).
export type CollectionModelName<TContract extends Contract<SqlStorage>> = {
  [Ns in keyof TContract['domain']['namespaces']]: keyof TContract['domain']['namespaces'][Ns]['models'] &
    string;
}[keyof TContract['domain']['namespaces']];
