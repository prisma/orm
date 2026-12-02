import type {
  QueryOperationNames,
  QueryOperationOverloads,
  QueryOperationsNamed,
  QueryOperationTypesBase,
} from '@internal/sql-contract/types';
import type { SqlOperationEntry, SqlQueryOperations } from '@internal/sql-operations';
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

export type BooleanCodecType = { codecId: 'pg/bool@1'; nullable: boolean };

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

type Comparison<CT extends Record<string, { readonly input: unknown }>> = <
  CodecId extends string,
  N extends boolean,
  Input = CodecInput<CodecId, CT>,
>(
  a: ComparisonOperand<CodecId, N, Input>,
  b: ComparisonOperand<CodecId, N, Input>,
) => Expression<BooleanCodecType>;

type MembershipTest<CT extends Record<string, { readonly input: unknown }>> = {
  <CodecId extends string>(
    expr: Expression<{ codecId: CodecId; nullable: boolean; many?: never }>,
    subquery: Subquery<Record<string, { codecId: CodecId; nullable: boolean }>>,
  ): Expression<BooleanCodecType>;
  <CodecId extends string, Input = CodecInput<CodecId, CT>>(
    expr: Expression<{ codecId: CodecId; nullable: boolean; many?: never; input?: Input }>,
    values: Array<
      | Expression<{ codecId: NoInfer<CodecId>; nullable: boolean; many?: never }>
      | NoInfer<Input>
      | null
    >,
  ): Expression<BooleanCodecType>;
  <CodecId extends string>(
    expr: Expression<{ codecId: CodecId; nullable: boolean; many?: never }>,
    list: Expression<{ codecId: NoInfer<CodecId>; nullable: boolean; many: true }>,
  ): Expression<BooleanCodecType>;
};

/** Equality of two lists of one element codec: a list expression compared with another, or with an array of the element's input type. */
type ListEquality<CT extends Record<string, { readonly input: unknown }>> = <
  CodecId extends string,
  Input = ReadonlyArray<CodecInput<CodecId, CT> | null>,
>(
  a: Expression<{ codecId: CodecId; nullable: boolean; many: true; input?: Input }>,
  b:
    | Expression<{ codecId: NoInfer<CodecId>; nullable: boolean; many: true }>
    | NoInfer<Input>
    | null,
) => Expression<BooleanCodecType>;

type Equality<CT extends Record<string, { readonly input: unknown }>> = (<
  CodecId extends string,
  Input = CodecInput<CodecId, CT>,
>(
  a: ComparisonOperand<CodecId, boolean, Input> | null,
  b: ComparisonOperand<CodecId, boolean, Input> | null,
) => Expression<BooleanCodecType>) &
  ListEquality<CT>;

type Inequality<CT extends Record<string, { readonly input: unknown }>> = (<
  CodecId extends string,
  N extends boolean,
  Input = CodecInput<CodecId, CT>,
>(
  a: ComparisonOperand<CodecId, N, Input> | null,
  b: ComparisonOperand<CodecId, N, Input> | null,
) => Expression<BooleanCodecType>) &
  ListEquality<CT>;

export type BuiltinFunctions<CT extends Record<string, { readonly input: unknown }>> = {
  eq: Equality<CT>;
  ne: Inequality<CT>;
  gt: Comparison<CT>;
  gte: Comparison<CT>;
  lt: Comparison<CT>;
  lte: Comparison<CT>;
  and: (...ands: CodecExpression<'pg/bool@1', boolean, CT>[]) => Expression<BooleanCodecType>;
  or: (...ors: CodecExpression<'pg/bool@1', boolean, CT>[]) => Expression<BooleanCodecType>;

  exists: (subquery: Subquery<Record<string, ScopeField>>) => Expression<BooleanCodecType>;
  notExists: (subquery: Subquery<Record<string, ScopeField>>) => Expression<BooleanCodecType>;

  in: MembershipTest<CT>;
  notIn: MembershipTest<CT>;

  readonly raw: RawSqlTag;
};

/** The functions a query's callbacks receive: the built-in ones and every query operation the contract's target and extensions register. */
export type Functions<QC extends FunctionsContext> = BuiltinFunctions<QC['codecTypes']> &
  DeriveExtFunctions<QC['queryOperationTypes']>;

type CodecTypes = Record<string, { readonly input: unknown }>;
// Runtime-level ExprOrVal — accepts any codec, any nullability. Concrete codec typing lives on the public BuiltinFunctions surface.
type ExprOrVal<CodecId extends string = string, N extends boolean = boolean> = CodecExpression<
  CodecId,
  N,
  CodecTypes
>;

const BOOL_FIELD: BooleanCodecType = { codecId: 'pg/bool@1', nullable: false };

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

function boolExpr(astNode: AstExpression): ExpressionImpl<BooleanCodecType> {
  return new ExpressionImpl(astNode, BOOL_FIELD);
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

function eq(a: ExprOrVal, b: ExprOrVal): ExpressionImpl<BooleanCodecType> {
  if (b === null) return boolExpr(NullCheckExpr.isNull(toExpr(a)));
  if (a === null) return boolExpr(NullCheckExpr.isNull(toExpr(b)));
  return boolExpr(binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr('eq', l, r)));
}

function ne(a: ExprOrVal, b: ExprOrVal): ExpressionImpl<BooleanCodecType> {
  if (b === null) return boolExpr(NullCheckExpr.isNotNull(toExpr(a)));
  if (a === null) return boolExpr(NullCheckExpr.isNotNull(toExpr(b)));
  return boolExpr(binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr('neq', l, r)));
}

function comparison(a: ExprOrVal, b: ExprOrVal, op: BinaryOp): ExpressionImpl<BooleanCodecType> {
  return boolExpr(binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr(op, l, r)));
}

type MembershipOperand =
  | Subquery<Record<string, ScopeField>>
  | Expression<ScopeField>
  | ExprOrVal[];

function inOrNotIn(
  expr: Expression<ScopeField>,
  operand: MembershipOperand,
  op: 'in' | 'notIn',
): ExpressionImpl<BooleanCodecType> {
  const left = expr.buildAst();
  const binaryFn = op === 'in' ? BinaryExpr.in : BinaryExpr.notIn;

  if (Array.isArray(operand)) {
    const leftCodec = codecOf(expr);
    const refs = operand.map((v) => resolveOperand(v, leftCodec));
    return boolExpr(binaryFn(left, ListExpression.of(refs)));
  }
  const right = operand.buildAst();
  if (right.kind === 'select') return boolExpr(binaryFn(left, SubqueryExpr.of(right)));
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
  return boolExpr(binaryFn(left, right));
}

function createBuiltinFunctions(rawCodecInferer: RawCodecInferer) {
  return {
    eq: (a: ExprOrVal, b: ExprOrVal) => eq(a, b),
    ne: (a: ExprOrVal, b: ExprOrVal) => ne(a, b),
    gt: (a: ExprOrVal, b: ExprOrVal) => comparison(a, b, 'gt'),
    gte: (a: ExprOrVal, b: ExprOrVal) => comparison(a, b, 'gte'),
    lt: (a: ExprOrVal, b: ExprOrVal) => comparison(a, b, 'lt'),
    lte: (a: ExprOrVal, b: ExprOrVal) => comparison(a, b, 'lte'),
    and: (...exprs: ExprOrVal<'pg/bool@1', boolean>[]) =>
      boolExpr(AndExpr.of(exprs.map(toLiteralExpr))),
    or: (...exprs: ExprOrVal<'pg/bool@1', boolean>[]) =>
      boolExpr(OrExpr.of(exprs.map(toLiteralExpr))),
    exists: (subquery: Subquery<Record<string, ScopeField>>) =>
      boolExpr(ExistsExpr.exists(subquery.buildAst())),
    notExists: (subquery: Subquery<Record<string, ScopeField>>) =>
      boolExpr(ExistsExpr.notExists(subquery.buildAst())),
    in: (expr: Expression<ScopeField>, operand: MembershipOperand) =>
      inOrNotIn(expr, operand, 'in'),
    notIn: (expr: Expression<ScopeField>, operand: MembershipOperand) =>
      inOrNotIn(expr, operand, 'notIn'),
    raw: createRawSql(rawCodecInferer),
  } satisfies BuiltinFunctions<CodecTypes>;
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
 * The operation among those with one name that `fns.<name>` calls with these arguments: the one for the codec of the first argument, or for list fields when it is a list. When that chooses none, the only operation an extension provides under the name, so a call an extension's user wrote keeps its meaning when the target later adds an operation of that name for another codec.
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
  const [onlyFromAnExtension, ...moreFromExtensions] = operations.fromExtensions.get(name) ?? [];
  if (onlyFromAnExtension !== undefined && moreFromExtensions.length === 0) {
    return onlyFromAnExtension;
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
): Functions<QC> {
  const builtins = createBuiltinFunctions(rawCodecInferer);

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
