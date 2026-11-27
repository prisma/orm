import type { QueryOperationTypesBase } from '@internal/sql-contract/types';
import type { SqlOperationEntry } from '@internal/sql-operations';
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
  type CodecIdsWithTrait,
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

type CodecTypesWithInput = Record<string, { readonly input: unknown }>;

export type BooleanCodecId<CT extends CodecTypesWithInput> = string extends keyof CT
  ? string
  : CodecIdsWithTrait<CT, ['boolean']>;

export type BooleanCodecType<CT extends CodecTypesWithInput, N extends boolean = boolean> = {
  codecId: BooleanCodecId<CT>;
  nullable: N;
};

type AnyTrue<N extends boolean> = true extends N ? true : false;

type OperandNullable<T> = T extends null
  ? true
  : T extends { readonly returnType: { readonly nullable: infer N extends boolean } }
    ? AnyTrue<N>
    : false;

export type OperandsNullable<T> = AnyTrue<OperandNullable<T>>;

type Condition<CT extends CodecTypesWithInput, N extends boolean> = Expression<
  BooleanCodecType<CT, N>
>;

export declare const SubqueryMarker: unique symbol;

export type Subquery<RowType extends Record<string, ScopeField>> = {
  [SubqueryMarker]: RowType;
  buildAst(): SelectAst;
  getRowFields(): Record<string, ScopeField>;
};

/** What the function surface reads from a query context: the codec types and the registered query operations. */
export type FunctionsContext = {
  readonly codecTypes: CodecTypesBase;
  readonly queryOperationTypes: QueryOperationTypesBase;
};

type DeriveExtFunctions<OT extends QueryOperationTypesBase> = {
  [K in keyof OT]: OT[K]['impl'];
};

/** The codec's raw `input` type, which a comparison falls back to when no operand is a column. */
type CodecInput<
  CodecId extends string,
  CT extends Record<string, { readonly input: unknown }>,
> = CodecId extends keyof CT ? CT[CodecId]['input'] : never;

type Comparison<CT extends CodecTypesWithInput> = <
  CodecId extends string,
  N extends boolean = false,
  Input = CodecInput<CodecId, CT>,
>(
  a: ComparisonOperand<CodecId, N, Input>,
  b: ComparisonOperand<CodecId, N, Input>,
) => Condition<CT, AnyTrue<N>>;

type Equality<CT extends CodecTypesWithInput> = {
  <CodecId extends string, Input = CodecInput<CodecId, CT>>(
    a: ComparisonOperand<CodecId, boolean, Input>,
    b: null,
  ): Condition<CT, false>;
  <CodecId extends string, Input = CodecInput<CodecId, CT>>(
    a: null,
    b: ComparisonOperand<CodecId, boolean, Input>,
  ): Condition<CT, false>;
  <CodecId extends string, N extends boolean = false, Input = CodecInput<CodecId, CT>>(
    a: ComparisonOperand<CodecId, N, Input> | null,
    b: ComparisonOperand<CodecId, N, Input> | null,
  ): Condition<CT, AnyTrue<N>>;
};

type MembershipTest<CT extends CodecTypesWithInput> = {
  <CodecId extends string, N extends boolean, M extends boolean>(
    expr: Expression<{ codecId: CodecId; nullable: N }>,
    subquery: Subquery<Record<string, { codecId: CodecId; nullable: M }>>,
  ): Condition<CT, AnyTrue<N | M>>;
  <
    CodecId extends string,
    N extends boolean,
    V extends Expression<{ codecId: CodecId; nullable: boolean; many?: never }> | Input | null,
    Input = CodecInput<CodecId, CT>,
  >(
    expr: Expression<{ codecId: CodecId; nullable: N; input?: Input }>,
    values: V[],
  ): Condition<CT, AnyTrue<N | OperandsNullable<V>>>;
};

type Logical<CT extends CodecTypesWithInput> = <
  T extends CodecExpression<BooleanCodecId<CT>, boolean, CT>[],
>(
  ...operands: T
) => Condition<CT, OperandsNullable<T[number]>>;

export type BuiltinFunctions<CT extends CodecTypesWithInput> = {
  eq: Equality<CT>;
  ne: Equality<CT>;
  gt: Comparison<CT>;
  gte: Comparison<CT>;
  lt: Comparison<CT>;
  lte: Comparison<CT>;
  and: Logical<CT>;
  or: Logical<CT>;

  exists: (subquery: Subquery<Record<string, ScopeField>>) => Condition<CT, false>;
  notExists: (subquery: Subquery<Record<string, ScopeField>>) => Condition<CT, false>;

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

type BooleanField = { codecId: 'pg/bool@1'; nullable: boolean };

const BOOL_FIELD: BooleanField = { codecId: 'pg/bool@1', nullable: false };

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

function boolExpr(astNode: AstExpression): ExpressionImpl<BooleanField> {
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

function eq(a: ExprOrVal, b: ExprOrVal): ExpressionImpl<BooleanField> {
  if (b === null) return boolExpr(NullCheckExpr.isNull(toExpr(a)));
  if (a === null) return boolExpr(NullCheckExpr.isNull(toExpr(b)));
  return boolExpr(binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr('eq', l, r)));
}

function ne(a: ExprOrVal, b: ExprOrVal): ExpressionImpl<BooleanField> {
  if (b === null) return boolExpr(NullCheckExpr.isNotNull(toExpr(a)));
  if (a === null) return boolExpr(NullCheckExpr.isNotNull(toExpr(b)));
  return boolExpr(binaryWithSharedCodec(a, b, (l, r) => new BinaryExpr('neq', l, r)));
}

function comparison(a: ExprOrVal, b: ExprOrVal, op: BinaryOp): ExpressionImpl<BooleanField> {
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
): ExpressionImpl<BooleanField> {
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
  } satisfies Record<keyof BuiltinFunctions<CodecTypes>, unknown>;
}

/**
 * The function surface for a contract: the built-in functions, and each registered query operation's implementation under its name.
 */
export function createFunctions<QC extends FunctionsContext>(
  operations: Readonly<Record<string, SqlOperationEntry>>,
  rawCodecInferer: RawCodecInferer,
): Functions<QC> {
  const builtins = createBuiltinFunctions(rawCodecInferer);

  return new Proxy(
    blindCast<Functions<QC>, 'proxy exposes built-in and registered SQL functions dynamically'>({}),
    {
      get(_target, prop: string) {
        if (Object.hasOwn(builtins, prop)) {
          return blindCast<
            Record<string, unknown>,
            'built-in function names are checked as own properties'
          >(builtins)[prop];
        }

        const op = operations[prop];
        if (op) return op.impl;
        return undefined;
      },
    },
  );
}
