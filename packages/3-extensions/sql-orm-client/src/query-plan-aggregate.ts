import type { Contract } from '@internal/contract/types';
import type { CodecRef } from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  type AggregateExpr,
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  LiteralExpr,
  NotExpr,
  NullCheckExpr,
  type OrderByItem,
  OrExpr,
  ProjectionItem,
  SelectAst,
} from '@internal/sql-relational-core/ast';
import { codecRefForStorageColumn } from '@internal/sql-relational-core/family-wiring';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { SqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import { plainAggregateExpr, resolveAggregate } from './aggregate-codecs';
import { assertDistinctOnCapability, resolvePolymorphismInfo } from './collection-contract';
import { assertDistinctOnCompatibleOrder } from './order-by-guards';
import { ormError } from './orm-errors';
import { buildOrmQueryPlan, deriveParamsFromAst } from './query-plan-meta';
import {
  aggregateInputAlias,
  buildAggregateInput,
  buildMtiJoins,
  buildStateWhere,
} from './query-plan-source';
import type { AliasedTable } from './table-scope';
import {
  type AggregateSelector,
  type CollectionState,
  emptyGroupPagingState,
  type GroupPagingState,
} from './types';

function toAggregateProjection(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  root: AliasedTable,
  selector: AggregateSelector<unknown>,
  source: 'tables' | 'input',
): { expr: AnyExpression; codec: CodecRef | undefined } {
  const table = selector.table ?? root;
  const { namespaceId, tableName } = table.storage;
  // The result's codec is the target's to declare: `count` is a wide integer,
  // `sum` widens or preserves per input, and `min`/`max` keep the column's own
  // codec — all of which the aggregate registry answers per operation and input.
  // Whether an operation answers a call without an input is equally the
  // descriptor's to declare: a selector with no column resolves through the
  // no-input rung and fails there when the target declares none. A target that
  // also needs the result rendered a particular way says so with a lowering,
  // which builds the expression in place of the plain call.
  const {
    codec,
    input: inputCodec,
    lower,
  } = resolveAggregate({
    aggregates,
    contract,
    namespaceId,
    tableName,
    fn: selector.fn,
    column: selector.column,
  });

  const ref = selectorColumnRef(root, selector);
  const inputExpr =
    ref === undefined || source === 'tables' ? ref : root.column(aggregateInputAlias(root, ref));
  const expr =
    lower !== undefined
      ? lower({ expr: inputExpr, inputCodec })
      : plainAggregateExpr(selector.fn, inputExpr);

  return { expr, codec };
}

function validateGroupedComparable(value: AnyExpression): AnyExpression {
  switch (value.kind) {
    case 'param-ref':
      throw ormError(
        'ORM.HAVING_EXPRESSION_UNSUPPORTED',
        'ParamRef is not supported in grouped having expressions',
        { meta: { kind: value.kind } },
      );
    case 'prepared-param-ref':
    case 'literal':
    case 'column-ref':
    case 'identifier-ref':
    case 'aggregate':
    case 'operation':
      return value;
    case 'function-call':
    case 'cast':
    case 'case':
      throw ormError(
        'ORM.HAVING_EXPRESSION_UNSUPPORTED',
        `Unsupported comparable kind in grouped having: "${value.kind}"`,
        { meta: { kind: value.kind } },
      );
    case 'list':
      if (value.values.some((entry) => entry.kind === 'param-ref')) {
        throw ormError(
          'ORM.HAVING_EXPRESSION_UNSUPPORTED',
          'ParamRef is not supported in grouped having expressions',
          { meta: { kind: 'list' } },
        );
      }
      return value;
    default:
      throw ormError(
        'ORM.HAVING_EXPRESSION_UNSUPPORTED',
        `Unsupported comparable kind in grouped having: "${value.kind}"`,
        { meta: { kind: value.kind } },
      );
  }
}

function validateGroupedMetricExpr(expr: AnyExpression): AggregateExpr {
  if (expr.kind !== 'aggregate') {
    throw ormError(
      'ORM.HAVING_EXPRESSION_UNSUPPORTED',
      'groupBy().having() only supports aggregate metric expressions',
      { meta: { kind: expr.kind } },
    );
  }

  return expr;
}

function rejectHavingExpr(expr: { kind: string }): never {
  throw ormError(
    'ORM.HAVING_EXPRESSION_UNSUPPORTED',
    `Unsupported grouped having expression kind "${expr.kind}"`,
    { meta: { kind: expr.kind } },
  );
}

function validateGroupedHavingExpr(expr: AnyExpression): AnyExpression {
  return expr.accept<AnyExpression>({
    columnRef: rejectHavingExpr,
    identifierRef: rejectHavingExpr,
    subquery: rejectHavingExpr,
    operation: rejectHavingExpr,
    aggregate: rejectHavingExpr,
    windowFunc: rejectHavingExpr,
    functionCall: rejectHavingExpr,
    cast: rejectHavingExpr,
    case: rejectHavingExpr,
    jsonObject: rejectHavingExpr,
    jsonArrayAgg: rejectHavingExpr,
    literal: rejectHavingExpr,
    param() {
      throw ormError(
        'ORM.HAVING_EXPRESSION_UNSUPPORTED',
        'ParamRef is not supported in grouped having expressions',
        { meta: { kind: 'param-ref' } },
      );
    },
    preparedParam() {
      throw ormError(
        'ORM.HAVING_EXPRESSION_UNSUPPORTED',
        'PreparedParamRef is not supported in grouped having expressions',
        { meta: { kind: 'prepared-param-ref' } },
      );
    },
    list: rejectHavingExpr,
    and(expr) {
      return AndExpr.of(expr.exprs.map((child) => validateGroupedHavingExpr(child)));
    },
    or(expr) {
      return OrExpr.of(expr.exprs.map((child) => validateGroupedHavingExpr(child)));
    },
    exists: rejectHavingExpr,
    nullCheck(expr) {
      return new NullCheckExpr(validateGroupedMetricExpr(expr.expr), expr.isNull);
    },
    not(expr) {
      return new NotExpr(validateGroupedHavingExpr(expr.expr));
    },
    binary(expr) {
      return new BinaryExpr(
        expr.op,
        validateGroupedMetricExpr(expr.left),
        validateGroupedComparable(expr.right),
      );
    },
    rawExpr: rejectHavingExpr,
  });
}

function selectorColumnRef(root: AliasedTable, selector: AggregateSelector<unknown>) {
  return selector.column === undefined
    ? undefined
    : ColumnRef.of((selector.table ?? root).alias, selector.column);
}

// `__row` covers a bare `count()` with no orderBy column — SQL needs an output column.
function aggregateInputColumns(
  root: AliasedTable,
  entries: ReadonlyArray<[string, AggregateSelector<unknown>]>,
  orderBy: ReadonlyArray<OrderByItem> | undefined,
  groupByColumns: ReadonlyArray<ColumnRef> = [],
): ProjectionItem[] {
  const refs: ColumnRef[] = [
    ...groupByColumns,
    ...entries.flatMap(([, selector]) => selectorColumnRef(root, selector) ?? []),
    // orderBy columns must be visible through the input wrap even if no selector aggregates them.
    ...(orderBy ?? []).flatMap((item) => (item.expr.kind === 'column-ref' ? [item.expr] : [])),
  ];
  const columns = new Map(refs.map((ref) => [aggregateInputAlias(root, ref), ref]));

  if (columns.size === 0) {
    return [ProjectionItem.of('__row', LiteralExpr.of(1))];
  }

  return Array.from(columns, ([alias, ref]) => ProjectionItem.of(alias, ref));
}

export function compileAggregate(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  state: CollectionState,
  aggregateSpec: Record<string, AggregateSelector<unknown>>,
  modelName?: string,
): SqlQueryPlan<Record<string, unknown>> {
  const { root } = state.tables;
  const { namespaceId, tableName } = root.storage;
  const entries = Object.entries(aggregateSpec);
  if (entries.length === 0) {
    throw ormError(
      'ORM.AGGREGATE_SELECTOR_MISSING',
      'aggregate() requires at least one aggregation selector',
      { meta: { method: 'aggregate', namespaceId, tableName } },
    );
  }

  if (state.distinctOn !== undefined && state.distinctOn.length > 0) {
    assertDistinctOnCapability(contract, 'distinctOn');
    assertDistinctOnCompatibleOrder(state.orderBy, state.distinctOn.length);
  }

  const hasPagination = state.limit !== undefined || state.offset !== undefined;
  const hasDistinct =
    (state.distinct !== undefined && state.distinct.length > 0) ||
    (state.distinctOn !== undefined && state.distinctOn.length > 0);
  const needsInputSelect = hasPagination || hasDistinct;

  if (needsInputSelect) {
    const { source } = buildAggregateInput(
      contract,
      state,
      modelName,
      aggregateInputColumns(root, entries, state.orderBy),
    );
    const projection: ProjectionItem[] = entries.map(([alias, selector]) => {
      const { expr, codec } = toAggregateProjection(contract, aggregates, root, selector, 'input');
      return ProjectionItem.of(alias, expr, codec);
    });
    const ast = SelectAst.from(source).withProjection(projection);

    const { params } = deriveParamsFromAst(ast);
    return buildOrmQueryPlan(contract, ast, params);
  }

  const polyInfo = modelName
    ? resolvePolymorphismInfo(contract, namespaceId, modelName)
    : undefined;
  const variantJoins =
    polyInfo && polyInfo.mtiVariants.length > 0
      ? buildMtiJoins(contract, state.tables, polyInfo, state.variantValue, undefined).joins
      : [];
  const where = buildStateWhere(contract, state);

  const projection: ProjectionItem[] = entries.map(([alias, selector]) => {
    const { expr, codec } = toAggregateProjection(contract, aggregates, root, selector, 'tables');
    return ProjectionItem.of(alias, expr, codec);
  });
  let ast = SelectAst.from(root.tableSource(contract)).withProjection(projection);
  if (variantJoins.length > 0) {
    ast = ast.withJoins(variantJoins);
  }
  if (where) {
    ast = ast.withWhere(where);
  }

  const { params } = deriveParamsFromAst(ast);
  return buildOrmQueryPlan(contract, ast, params);
}

export function compileGroupedAggregate(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  preGroupState: CollectionState,
  groupByColumns: readonly ColumnRef[],
  aggregateSpec: Record<string, AggregateSelector<unknown>>,
  havingExpr: AnyExpression | undefined,
  modelName?: string,
  postGroup: GroupPagingState = emptyGroupPagingState(),
): SqlQueryPlan<Record<string, unknown>> {
  const { root } = preGroupState.tables;
  const { namespaceId, tableName } = root.storage;
  if (groupByColumns.length === 0) {
    throw ormError('ORM.GROUP_BY_FIELD_MISSING', 'groupBy() requires at least one field', {
      meta: { namespaceId, tableName },
    });
  }

  const entries = Object.entries(aggregateSpec);
  if (entries.length === 0) {
    throw ormError(
      'ORM.AGGREGATE_SELECTOR_MISSING',
      'groupBy().aggregate() requires at least one aggregation selector',
      { meta: { method: 'groupBy.aggregate', namespaceId, tableName } },
    );
  }

  if (preGroupState.distinctOn !== undefined && preGroupState.distinctOn.length > 0) {
    assertDistinctOnCapability(contract, 'distinctOn');
    assertDistinctOnCompatibleOrder(preGroupState.orderBy, preGroupState.distinctOn.length);
  }

  const hasPagination = preGroupState.limit !== undefined || preGroupState.offset !== undefined;
  const hasDistinct =
    (preGroupState.distinct !== undefined && preGroupState.distinct.length > 0) ||
    (preGroupState.distinctOn !== undefined && preGroupState.distinctOn.length > 0);
  const needsInputSelect = hasPagination || hasDistinct;
  const source = needsInputSelect ? 'input' : 'tables';
  const tablesByAlias = new Map(
    [root, ...preGroupState.tables.variants.values()].map((table) => [table.alias, table]),
  );
  const groupKeyOf = (ref: ColumnRef) =>
    source === 'input' ? root.column(aggregateInputAlias(root, ref)) : ref;
  const groupKeys = groupByColumns.map(groupKeyOf);
  const projection: ProjectionItem[] = [
    ...groupByColumns.map((ref) => {
      const table = tablesByAlias.get(ref.table) ?? root;
      return ProjectionItem.of(
        aggregateInputAlias(root, ref),
        groupKeyOf(ref),
        codecRefForStorageColumn(
          contract.storage,
          table.storage.namespaceId,
          table.storage.tableName,
          ref.column,
        ),
      );
    }),
    ...entries.map(([alias, selector]) => {
      const { expr, codec } = toAggregateProjection(contract, aggregates, root, selector, source);
      return ProjectionItem.of(alias, expr, codec);
    }),
  ];

  const readAbove: ColumnRef[] = [];
  const throughInput = (expr: AnyExpression): AnyExpression =>
    source === 'tables'
      ? expr
      : expr.rewrite({
          columnRef: (ref) => {
            readAbove.push(ref);
            return root.column(aggregateInputAlias(root, ref));
          },
        });
  const having = havingExpr === undefined ? undefined : throughInput(havingExpr);
  const groupOrderBy = postGroup.orderBy.map((item) => item.withExpr(throughInput(item.expr)));

  let ast: SelectAst;
  if (needsInputSelect) {
    const input = buildAggregateInput(
      contract,
      preGroupState,
      modelName,
      aggregateInputColumns(root, entries, preGroupState.orderBy, [
        ...groupByColumns,
        ...readAbove,
      ]),
    );
    ast = SelectAst.from(input.source).withProjection(projection).withGroupBy(groupKeys);
  } else {
    const polyInfo = modelName
      ? resolvePolymorphismInfo(contract, namespaceId, modelName)
      : undefined;
    const { tables, variantValue } = preGroupState;
    const variantJoins =
      polyInfo && polyInfo.mtiVariants.length > 0
        ? buildMtiJoins(contract, tables, polyInfo, variantValue, undefined).joins
        : [];

    ast = SelectAst.from(root.tableSource(contract))
      .withProjection(projection)
      .withGroupBy(groupKeys);
    if (variantJoins.length > 0) {
      ast = ast.withJoins(variantJoins);
    }
    const where = buildStateWhere(contract, preGroupState);
    if (where) {
      ast = ast.withWhere(where);
    }
  }

  if (having) {
    ast = ast.withHaving(validateGroupedHavingExpr(having));
  }

  if (groupOrderBy.length > 0) {
    ast = ast.withOrderBy(groupOrderBy);
  }
  if (postGroup.limit !== undefined) {
    ast = ast.withLimit(postGroup.limit);
  }
  if (postGroup.offset !== undefined) {
    ast = ast.withOffset(postGroup.offset);
  }

  const { params } = deriveParamsFromAst(ast);
  return buildOrmQueryPlan(contract, ast, params);
}
