import type { Contract } from '@internal/contract/types';
import type {
  ExtractCodecTypes,
  ExtractQueryOperationTypes,
  SqlStorage,
} from '@internal/sql-contract/types';
import type { AnyExpression } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import {
  type CodecExpression,
  type Expression,
  isExpression,
  type RawCodecInferer,
  type RawSqlBuilder,
  type RawSqlInterpolation,
  type ScopeField,
} from '@internal/sql-relational-core/expression';
import { ExpressionImpl, sharedGetter } from '@internal/sql-relational-core/family-wiring';
import {
  type BooleanCodecId,
  booleanCodecIdOf,
  createFunctions,
  isExpressionNode,
} from '@internal/sql-relational-core/functions';
import type { IndexReference } from '@internal/sql-relational-core/index-reference';
import { blindCast } from '@internal/utils/casts';
import { codecTraits } from './column-codec';
import { checkedOrderByItem } from './order-by-guards';
import { ormError } from './orm-errors';
import { fieldOf } from './scalar-field';
import type { ModelCallbackTools, OrderOptions, OrmFunctions } from './types';
import {
  assertBoundOperands,
  assertConditionPart,
  assertOperand,
  type ComparisonPlace,
  isBuiltinComparison,
} from './undefined-values';

/**
 * Refuses a bare value in `fns.raw` when the execution context has no raw codec inferer, as a hand-built context may not.
 */
const rawCodecInfererUnavailable: RawCodecInferer = {
  inferCodec(value) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      'fns.raw cannot infer the codec of an interpolated value: the execution context has no raw codec inferer.',
      {
        why: 'A value interpolated into fns.raw is bound as a parameter, and its codec comes from the adapter.',
        fix: "Wrap the value with param(value, { codecId }), or pass orm() an execution context built from an execution stack, such as the client's db.context.",
        meta: { argument: typeof value },
      },
    );
  },
};

/**
 * The expression with `asc()` and `desc()` added. Its own properties read as they are, which a frozen expression requires; an inherited method is bound to the expression, so it keeps working.
 */
function orderable(expression: Expression<ScopeField>): unknown {
  const order = {
    asc: (options?: OrderOptions) => checkedOrderByItem('asc', expression.buildAst(), options),
    desc: (options?: OrderOptions) => checkedOrderByItem('desc', expression.buildAst(), options),
  };
  return new Proxy(expression, {
    has: (target, prop) => prop === 'asc' || prop === 'desc' || Reflect.has(target, prop),
    get(target, prop) {
      if (prop === 'asc' || prop === 'desc') return order[prop];
      const member: unknown = Reflect.get(target, prop, target);
      return typeof member === 'function' && !Object.hasOwn(target, prop)
        ? member.bind(target)
        : member;
    },
  });
}

function isBooleanScalar(context: ExecutionContext, expression: Expression<ScopeField>): boolean {
  return (
    expression.returnType.many !== true &&
    codecTraits(context, expression.returnType.codecId).includes('boolean')
  );
}

function orderableValue(
  context: ExecutionContext,
  result: unknown,
  place: ComparisonPlace,
): unknown {
  if (!isExpression(result)) return result;
  return isBooleanScalar(context, result) ? fieldOf(result, context, place) : orderable(result);
}

function orderableRaw(
  raw: (strings: TemplateStringsArray, ...values: RawSqlInterpolation[]) => RawSqlBuilder,
  context: ExecutionContext,
  place: ComparisonPlace,
) {
  return (strings: TemplateStringsArray, ...values: RawSqlInterpolation[]) => {
    const builder = raw(strings, ...values);
    return {
      returns: (spec: Parameters<RawSqlBuilder['returns']>[0]) => {
        const expression = builder.returns(spec);
        return orderable(
          isBooleanScalar(context, expression) ? fieldOf(expression, context, place) : expression,
        );
      },
    };
  };
}

type CodecTypes = Record<string, { readonly input: unknown }>;

type ConditionOperand<CT extends CodecTypes> = CodecExpression<BooleanCodecId<CT>, boolean, CT>;

/** An ORM condition as an argument of `fns.and` or `fns.or`, which read an expression. */
function asFunctionArgument<CT extends CodecTypes>(
  argument: AnyExpression | ConditionOperand<CT>,
  booleanCodecId: BooleanCodecId<CT>,
): ConditionOperand<CT> {
  return isExpressionNode(argument)
    ? new ExpressionImpl(argument, { codecId: booleanCodecId, nullable: true })
    : argument;
}

function logical<CT extends CodecTypes>(
  method: 'and' | 'or',
  fn: (...conditions: ConditionOperand<CT>[]) => unknown,
  booleanCodecId: BooleanCodecId<CT>,
) {
  return (...conditions: (AnyExpression | ConditionOperand<CT>)[]) => {
    for (const condition of conditions) {
      // `true` is the query builder's literal for "no condition"; `value && condition` never gives it.
      if (condition !== true) assertConditionPart(condition, method);
    }
    return fn(...conditions.map((condition) => asFunctionArgument(condition, booleanCodecId)));
  };
}

function makeFunctions<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
) {
  const booleanCodecId = booleanCodecIdOf(context);
  const fns = createFunctions<{
    readonly codecTypes: ExtractCodecTypes<TContract>;
    readonly queryOperationTypes: ExtractQueryOperationTypes<TContract>;
  }>(
    context.queryOperations,
    context.rawCodecInferer ?? rawCodecInfererUnavailable,
    booleanCodecId,
  );
  return { fns, booleanCodecId };
}

const functionsByContext = new WeakMap<ExecutionContext, unknown>();

/** The functions without what belongs to one callback. They depend on the context alone, and making the built-in ones costs more than the rest of a callback's tools. */
function functionsOf<TContract extends Contract<SqlStorage>>(context: ExecutionContext<TContract>) {
  let functions = functionsByContext.get(context);
  if (functions === undefined) {
    functions = makeFunctions(context);
    functionsByContext.set(context, functions);
  }
  return blindCast<
    ReturnType<typeof makeFunctions<TContract>>,
    'the functions are kept under the context they were made for'
  >(functions);
}

function createOrmFunctions<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
  place: ComparisonPlace,
): OrmFunctions<TContract> {
  const operations = context.queryOperations;
  const { fns, booleanCodecId } = functionsOf(context);
  const raw = orderableRaw(fns.raw, context, place);
  return new Proxy(
    blindCast<OrmFunctions<TContract>, 'the handler answers every function name'>({}),
    {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined;
        if (prop === 'raw') return raw;
        const fn: unknown =
          prop === 'and' || prop === 'or'
            ? logical(prop, fns[prop], booleanCodecId)
            : Reflect.get(fns, prop);
        if (typeof fn !== 'function') return fn;
        if (operations.byName.has(prop)) {
          return (...args: unknown[]) => {
            const result: unknown = Reflect.apply(fn, undefined, args);
            if (isExpression(result)) {
              assertBoundOperands(result.buildAst(), prop, place);
            }
            return orderableValue(context, result, place);
          };
        }
        if (!isBuiltinComparison(prop)) {
          return (...args: unknown[]) =>
            orderableValue(context, Reflect.apply(fn, undefined, args), place);
        }
        return (left: unknown, right: unknown) => {
          assertOperand(left, prop, place);
          assertOperand(right, prop, place);
          return orderableValue(context, Reflect.apply(fn, undefined, [left, right]), place);
        };
      },
    },
  );
}

interface LazyIndexes {
  readonly read: () => Readonly<Record<string, IndexReference>>;
  value: Readonly<Record<string, IndexReference>> | undefined;
}

const withIndexes = sharedGetter('indexes', (indexes: LazyIndexes) => {
  indexes.value ??= indexes.read();
  return indexes.value;
});

/**
 * The second argument of a `where` or `orderBy` callback. `indexes` is read lazily, once.
 */
export function createCallbackTools<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
  VariantValue extends string | undefined,
>(
  context: ExecutionContext<TContract>,
  indexes: () => Readonly<Record<string, IndexReference>>,
  place: ComparisonPlace = {},
): ModelCallbackTools<TContract, ModelName, NsId, VariantValue> {
  return Object.freeze(
    blindCast<
      ModelCallbackTools<TContract, ModelName, NsId, VariantValue>,
      "the storage table states each index's name, columns, type and options at runtime; the declared type is the contract's own statement about the same indexes"
    >(
      withIndexes({ fns: createOrmFunctions(context, place) }, { read: indexes, value: undefined }),
    ),
  );
}
