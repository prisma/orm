import type { Contract } from '@internal/contract/types';
import type {
  ExtractCodecTypes,
  QueryOperationNames,
  QueryOperationOverloads,
  QueryOperationsNamed,
  QueryOperationTypesBase,
  SqlStorage,
} from '@internal/sql-contract/types';
import type { SqlOperationEntry, SqlQueryOperations } from '@internal/sql-operations';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { structuredError } from '@internal/utils/structured-error';
import type { CodecRef } from './ast/codec-types';
import {
  AndExpr,
  type AnyExpression as AstExpression,
  BinaryExpr,
  type BinaryOp,
  ExistsExpr,
  ListExpression,
  LiteralExpr,
  NullCheckExpr,
  OrExpr,
  type SelectAst,
  SubqueryExpr,
} from './ast/types';
import type { CodecIdsWithTrait } from './codec-ids-with-trait';
import {
  type CodecExpression,
  type CodecTypesBase,
  type ComparisonOperand,
  codecOf,
  createRawSql,
  type Expression,
  isExpression,
  type RawCodecInferer,
  type RawSqlTag,
  type ScopeField,
  toExpr,
} from './expression';
import { ExpressionImpl } from './expression-impl';
import type { ExecutionContext } from './query-lane-context';

type CodecTypes = Record<string, { readonly input: unknown }>;

export type BooleanCodecId<CT extends CodecTypes> = CodecIdsWithTrait<CT, ['boolean']>;

const booleanCodecIds = new WeakMap<ExecutionContext, string>();

export function booleanCodecIdOf<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
): BooleanCodecId<ExtractCodecTypes<TContract>> {
  let codecId = booleanCodecIds.get(context);
  if (codecId === undefined) {
    const descriptor = [...context.codecDescriptors.values()].find(({ traits }) =>
      traits.includes('boolean'),
    );
    assertDefined(descriptor, 'The stack registers no codec with the boolean trait');
    codecId = descriptor.codecId;
    booleanCodecIds.set(context, codecId);
  }
  return blindCast<
    BooleanCodecId<ExtractCodecTypes<TContract>>,
    'the descriptor registry of a context is built from its contract, so its codec with the boolean trait is the one the contract codec types name'
  >(codecId);
}

export type BooleanCodecType<CT extends CodecTypes, N extends boolean = boolean> = {
  codecId: BooleanCodecId<CT>;
  nullable: N;
};

type AnyTrue<N extends boolean> = true extends N ? true : false;

type OperandNullable<T> = T extends null
  ? true
  : T extends { readonly returnType: { readonly nullable: infer N extends boolean } }
    ? AnyTrue<N>
    : false;

type OperandsNullable<T> = AnyTrue<OperandNullable<T>>;

export type FunctionCondition<CT extends CodecTypes, N extends boolean = boolean> = Expression<
  BooleanCodecType<CT, N>
>;

/** The condition type of each nullability that the comparison functions of {@link BuiltinFunctions} return. */
export type ConditionTypes = {
  readonly nullable: unknown;
  readonly notNullable: unknown;
};

/** The default {@link ConditionTypes}: a function condition of the contract's boolean codec. */
export type FunctionConditionTypes<CT extends CodecTypes> = {
  readonly nullable: FunctionCondition<CT, true>;
  readonly notNullable: FunctionCondition<CT, false>;
};

type ConditionOf<C extends ConditionTypes, N extends boolean> = true extends N
  ? C['nullable']
  : C['notNullable'];

export declare const SubqueryMarker: unique symbol;

export type Subquery<RowType extends Record<string, ScopeField>> = {
  [SubqueryMarker]: RowType;
  buildAst(): SelectAst;
  getRowFields(): Record<string, ScopeField>;
};

/** What the function surface reads from a query context: the codec types and the registered query operations, one record for each package that contributes some. */
export type FunctionsContext = {
  readonly codecTypes: CodecTypesBase;
  readonly queryOperationTypes: QueryOperationTypesBase;
};

type ImplOf<Op> = Op extends { readonly impl: infer Impl } ? Impl : never;

/** Each operation under its name; two packages' operations with one name become overloads of one function. */
type DeriveExtFunctions<OT extends QueryOperationTypesBase> = {
  [Name in QueryOperationNames<OT>]: QueryOperationOverloads<
    ImplOf<QueryOperationsNamed<OT, Name>>
  >;
};

/** The codec's raw `input` type, which a comparison falls back to when no operand is a column. */
type CodecInput<
  CodecId extends string,
  CT extends Record<string, { readonly input: unknown }>,
> = CodecId extends keyof CT ? CT[CodecId]['input'] : never;

type Comparison<
  CT extends Record<string, { readonly input: unknown }>,
  C extends ConditionTypes,
> = <CodecId extends string, N extends boolean, Input = CodecInput<CodecId, CT>>(
  a: ComparisonOperand<CodecId, N, Input>,
  b: ComparisonOperand<CodecId, N, Input>,
) => ConditionOf<C, N>;

type ListInput<CodecId extends string, CT extends CodecTypes> = ReadonlyArray<CodecInput<
  CodecId,
  CT
> | null>;

type Equality<CT extends CodecTypes, C extends ConditionTypes> = {
  <CodecId extends string, Input = CodecInput<CodecId, CT>>(
    a: ComparisonOperand<CodecId, boolean, Input>,
    b: null,
  ): ConditionOf<C, false>;
  <CodecId extends string, Input = CodecInput<CodecId, CT>>(
    a: null,
    b: ComparisonOperand<CodecId, boolean, Input>,
  ): ConditionOf<C, false>;
  <CodecId extends string, N extends boolean, Input = CodecInput<CodecId, CT>>(
    a: ComparisonOperand<CodecId, N, Input> | null,
    b: ComparisonOperand<CodecId, N, Input> | null,
  ): ConditionOf<C, N>;
  <CodecId extends string, Input = ListInput<CodecId, CT>>(
    a: Expression<{ codecId: CodecId; nullable: boolean; many: true; input?: Input }>,
    b: null,
  ): ConditionOf<C, false>;
  <CodecId extends string, N extends boolean, M extends boolean>(
    a: Expression<{ codecId: CodecId; nullable: N; many: true }>,
    b: Expression<{ codecId: NoInfer<CodecId>; nullable: M; many: true }>,
  ): ConditionOf<C, N | M>;
  <CodecId extends string, N extends boolean, Input = ListInput<CodecId, CT>>(
    a: Expression<{ codecId: CodecId; nullable: N; many: true; input?: Input }>,
    b: NoInfer<Input>,
  ): ConditionOf<C, N>;
  <CodecId extends string, Input = ListInput<CodecId, CT>>(
    a: Expression<{ codecId: CodecId; nullable: boolean; many: true; input?: Input }>,
    b:
      | Expression<{ codecId: NoInfer<CodecId>; nullable: boolean; many: true }>
      | NoInfer<Input>
      | null,
  ): ConditionOf<C, true>;
};

type MembershipTest<
  CT extends Record<string, { readonly input: unknown }>,
  C extends ConditionTypes,
> = {
  <CodecId extends string, N extends boolean, M extends boolean>(
    expr: Expression<{ codecId: CodecId; nullable: N; many?: never }>,
    subquery: Subquery<Record<string, { codecId: CodecId; nullable: M }>>,
  ): ConditionOf<C, N | M>;
  <
    CodecId extends string,
    N extends boolean,
    V extends
      | Expression<{ codecId: NoInfer<CodecId>; nullable: boolean; many?: never }>
      | NoInfer<Input>
      | null,
    Input = CodecInput<CodecId, CT>,
  >(
    expr: Expression<{ codecId: CodecId; nullable: N; many?: never; input?: Input }>,
    values: V[],
  ): ConditionOf<C, N | OperandsNullable<V>>;
  <CodecId extends string, N extends boolean, L extends boolean>(
    expr: Expression<{ codecId: CodecId; nullable: N; many?: never }>,
    list: Expression<{ codecId: NoInfer<CodecId>; nullable: L; many: true }>,
  ): ConditionOf<C, N | L>;
};

type Logical<CT extends CodecTypes> = <
  T extends CodecExpression<BooleanCodecId<CT>, boolean, CT>[],
>(
  ...operands: T
) => FunctionCondition<CT, OperandsNullable<T[number]>>;

export type BuiltinFunctions<
  CT extends Record<string, { readonly input: unknown }>,
  C extends ConditionTypes = FunctionConditionTypes<CT>,
> = {
  eq: Equality<CT, C>;
  ne: Equality<CT, C>;
  gt: Comparison<CT, C>;
  gte: Comparison<CT, C>;
  lt: Comparison<CT, C>;
  lte: Comparison<CT, C>;
  and: Logical<CT>;
  or: Logical<CT>;

  exists: (subquery: Subquery<Record<string, ScopeField>>) => C['notNullable'];
  notExists: (subquery: Subquery<Record<string, ScopeField>>) => C['notNullable'];

  in: MembershipTest<CT, C>;
  notIn: MembershipTest<CT, C>;

  readonly raw: RawSqlTag;
};

/** The functions a query's callbacks receive: the built-in ones and every query operation the contract's target and extensions register. */
export type Functions<QC extends FunctionsContext> = BuiltinFunctions<QC['codecTypes']> &
  DeriveExtFunctions<QC['queryOperationTypes']>;

// Runtime-level ExprOrVal — accepts any codec, any nullability. Concrete codec typing lives on the public BuiltinFunctions surface.
type ExprOrVal<CodecId extends string = string, N extends boolean = boolean> = CodecExpression<
  CodecId,
  N,
  CodecTypes
>;

/**
 * Resolve a binary-comparison operand into an AST expression, threading the column-bound side's {@link CodecRef} to the raw-value side.
 *
 * For `fns.eq(f.email, 'alice@example.com')`, `f.email` is the column-bound expression carrying a `ColumnRef` AST and a `CodecRef` derived from contract storage; the raw string operand has no codec context. By deriving the codec context from the column-bound side and forwarding it via `toExpr(value, codec)`, the resulting `ParamRef` carries the `CodecRef` that encode-side dispatch needs to materialise the per-instance codec for parameterized codec ids (`vector(1024)` vs. `vector(1536)`).
 */
function resolveOperand(operand: ExprOrVal, otherCodec?: CodecRef): AstExpression {
  if (isExpression(operand)) return operand.buildAst();
  return toExpr(operand, otherCodec);
}

/**
 * Resolves an Expression via `buildAst()`, or wraps a raw value as a `LiteralExpr` — an SQL literal inlined into the query text, not a bound parameter.
 *
 * Used for `and` / `or` operands. The usual operand is an `Expression<bool>` (e.g. the result of `fns.eq`), which this function passes through by calling `buildAst()`. The only time the raw-value branch fires is when the caller writes `fns.and(true, x)` or similar — inlining `TRUE`/`FALSE` literals lets the SQL planner statically simplify `TRUE AND x` to `x`, which it cannot do for an opaque `ParamRef`.
 */
function toLiteralExpr(value: unknown): AstExpression {
  if (isExpression(value)) {
    return value.buildAst();
  }
  return new LiteralExpr(value);
}

function isNullableOperand(operand: unknown): boolean {
  return operand === null || (isExpression(operand) && operand.returnType.nullable);
}

function anyNullable(operands: readonly unknown[]): boolean {
  return operands.some(isNullableOperand);
}

type MembershipOperand =
  | Subquery<Record<string, ScopeField>>
  | Expression<ScopeField>
  | ExprOrVal[];

function membershipNullable(expr: Expression<ScopeField>, operand: MembershipOperand): boolean {
  if (isNullableOperand(expr)) return true;
  if (Array.isArray(operand)) return anyNullable(operand);
  if ('returnType' in operand) return operand.returnType.nullable;
  return Object.values(operand.getRowFields()).some((field) => field.nullable);
}

function binaryWithSharedCodec(
  a: ExprOrVal,
  b: ExprOrVal,
  build: (left: AstExpression, right: AstExpression) => AstExpression,
): AstExpression {
  const aCodec = codecOf(a);
  const bCodec = codecOf(b);
  const left = resolveOperand(a, bCodec);
  const right = resolveOperand(b, aCodec);
  return build(left, right);
}

function eq(a: ExprOrVal, b: ExprOrVal): AstExpression {
  if (b === null) return NullCheckExpr.isNull(toExpr(a));
  if (a === null) return NullCheckExpr.isNull(toExpr(b));
  return binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr('eq', l, r));
}

function ne(a: ExprOrVal, b: ExprOrVal): AstExpression {
  if (b === null) return NullCheckExpr.isNotNull(toExpr(a));
  if (a === null) return NullCheckExpr.isNotNull(toExpr(b));
  return binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr('neq', l, r));
}

function comparison(a: ExprOrVal, b: ExprOrVal, op: BinaryOp): AstExpression {
  return binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr(op, l, r));
}

function inOrNotIn(
  expr: Expression<ScopeField>,
  operand: MembershipOperand,
  op: 'in' | 'notIn',
): AstExpression {
  const left = expr.buildAst();
  const binaryFn = op === 'in' ? BinaryExpr.in : BinaryExpr.notIn;

  if (Array.isArray(operand)) {
    const leftCodec = codecOf(expr);
    const refs = operand.map((v) => resolveOperand(v, leftCodec));
    return binaryFn(left, ListExpression.of(refs));
  }
  const right = operand.buildAst();
  if (right.kind === 'select') return binaryFn(left, SubqueryExpr.of(right));
  if (!('returnType' in operand) || operand.returnType.many !== true) {
    throw structuredError(
      'ORM.ARGUMENT_INVALID',
      `\`${op}\` takes an array of values, a subquery or an expression holding an array, such as a list parameter or a list column; it was given an expression of one value.`,
      {
        fix: `Pass the values as an array, as in \`fns.${op}(f.id, [value])\`, or declare the prepared parameter with \`many\`.`,
        meta: { op },
      },
    );
  }
  return binaryFn(left, right);
}

function createBuiltinFunctions(rawCodecInferer: RawCodecInferer, booleanCodecId: string) {
  const condition = (nullable: boolean, build: () => AstExpression) => {
    return new ExpressionImpl(build(), { codecId: booleanCodecId, nullable });
  };
  const equality = (a: ExprOrVal, b: ExprOrVal) => a !== null && b !== null && anyNullable([a, b]);
  return {
    eq: (a: ExprOrVal, b: ExprOrVal) => condition(equality(a, b), () => eq(a, b)),
    ne: (a: ExprOrVal, b: ExprOrVal) => condition(equality(a, b), () => ne(a, b)),
    gt: (a: ExprOrVal, b: ExprOrVal) =>
      condition(anyNullable([a, b]), () => comparison(a, b, 'gt')),
    gte: (a: ExprOrVal, b: ExprOrVal) =>
      condition(anyNullable([a, b]), () => comparison(a, b, 'gte')),
    lt: (a: ExprOrVal, b: ExprOrVal) =>
      condition(anyNullable([a, b]), () => comparison(a, b, 'lt')),
    lte: (a: ExprOrVal, b: ExprOrVal) =>
      condition(anyNullable([a, b]), () => comparison(a, b, 'lte')),
    and: (...exprs: ExprOrVal[]) =>
      condition(anyNullable(exprs), () => AndExpr.of(exprs.map(toLiteralExpr))),
    or: (...exprs: ExprOrVal[]) =>
      condition(anyNullable(exprs), () => OrExpr.of(exprs.map(toLiteralExpr))),
    exists: (subquery: Subquery<Record<string, ScopeField>>) =>
      condition(false, () => ExistsExpr.exists(subquery.buildAst())),
    notExists: (subquery: Subquery<Record<string, ScopeField>>) =>
      condition(false, () => ExistsExpr.notExists(subquery.buildAst())),
    in: (expr: Expression<ScopeField>, operand: MembershipOperand) =>
      condition(membershipNullable(expr, operand), () => inOrNotIn(expr, operand, 'in')),
    notIn: (expr: Expression<ScopeField>, operand: MembershipOperand) =>
      condition(membershipNullable(expr, operand), () => inOrNotIn(expr, operand, 'notIn')),
    raw: createRawSql(rawCodecInferer),
  } satisfies Record<keyof BuiltinFunctions<CodecTypes>, unknown>;
}

function isListArgument(argument: Expression<ScopeField>): boolean {
  return argument.returnType.many === true || codecOf(argument)?.many === true;
}

function describeArgument(argument: unknown): string {
  if (isExpression(argument)) {
    return isListArgument(argument)
      ? `a list of codec "${argument.returnType.codecId}"`
      : `codec "${argument.returnType.codecId}"`;
  }
  if (argument === null || argument === undefined) return `${argument}, which has no codec`;
  if (Array.isArray(argument)) return 'an array, which has no codec';
  const kind = typeof argument;
  return `${kind === 'object' ? 'an' : 'a'} ${kind}, which has no codec`;
}

function whatOperationsApplyTo(name: string, operations: SqlQueryOperations): readonly string[] {
  const codecIds = [...operations.byCodecId]
    .filter(([, named]) => named.has(name))
    .map(([codecId]) => `codec "${codecId}"`);
  const forLists = operations.byName.get(name)?.some((entry) => entry.self?.many === true);
  return forLists ? [...codecIds, 'list fields'] : codecIds;
}

/**
 * The operation among those with one name that `fns.<name>` calls with these arguments: the one for the codec of the first argument, or for list fields when it is a list. When that chooses none, the only operation under the name that no later release of ours added, so a call an extension's user wrote keeps its meaning when the target or one of our extensions later adds an operation of that name for another codec.
 */
function operationForFirstArgument(
  name: string,
  candidates: readonly SqlOperationEntry[],
  operations: SqlQueryOperations,
  first: unknown,
): SqlOperationEntry {
  const byCodec = isExpression(first)
    ? isListArgument(first)
      ? candidates.find((candidate) => candidate.self?.many === true)
      : operations.byCodecId.get(first.returnType.codecId)?.get(name)
    : undefined;
  if (byCodec !== undefined) return byCodec;
  const [onlyFallback, ...moreFallbacks] = operations.fnsFallback.get(name) ?? [];
  if (onlyFallback !== undefined && moreFallbacks.length === 0) {
    return onlyFallback;
  }
  const appliesTo = whatOperationsApplyTo(name, operations);
  throw structuredError(
    'RUNTIME.ARGUMENT_INVALID',
    `fns.${name} received a first argument of ${describeArgument(first)}. Several packages provide an operation named "${name}", and fns.${name} chooses one by the codec of its first argument: they apply to ${appliesTo.join(' or ')}. Pass a column or an expression of one of those as the first argument.`,
    {
      meta: {
        helper: name,
        argument: 'first',
        received: describeArgument(first),
        appliesTo,
      },
    },
  );
}

/**
 * The function surface for a contract: the built-in functions, and each registered query operation's implementation under its name.
 *
 * An operation wins over a built-in function of its name; the registry refuses, from every package, the names the built-in functions have in 8.0. When several packages provide an operation with one name, each call chooses as `operationForFirstArgument` describes.
 */
export function createFunctions<QC extends FunctionsContext>(
  operations: SqlQueryOperations,
  rawCodecInferer: RawCodecInferer,
  booleanCodecId: string,
): Functions<QC> {
  const builtins = createBuiltinFunctions(rawCodecInferer, booleanCodecId);

  return new Proxy(
    blindCast<Functions<QC>, 'proxy exposes built-in and registered SQL functions dynamically'>({}),
    {
      get(_target, prop: string) {
        const candidates = operations.byName.get(prop);
        const [only, ...others] = candidates ?? [];
        if (only !== undefined && others.length === 0) return only.impl;
        if (candidates !== undefined && only !== undefined) {
          return (...args: never[]) =>
            operationForFirstArgument(prop, candidates, operations, args[0]).impl(...args);
        }

        if (Object.hasOwn(builtins, prop)) {
          return blindCast<
            Record<string, unknown>,
            'built-in function names are checked as own properties'
          >(builtins)[prop];
        }
        return undefined;
      },
    },
  );
}
