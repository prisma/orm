import type { Contract } from '@internal/contract/types';
import type { CodecRef } from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlOperationEntry } from '@internal/sql-operations';
import {
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  ExistsExpr,
  JoinAst,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import {
  type Expression,
  isExpression,
  type ScopeField,
} from '@internal/sql-relational-core/expression';
import {
  codecRefForStorageColumn,
  createIndexReferences,
  ExpressionImpl,
} from '@internal/sql-relational-core/family-wiring';
import { booleanCodecIdOf } from '@internal/sql-relational-core/functions';
import type { IndexReference } from '@internal/sql-relational-core/index-reference';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { plainAggregateExpr } from './aggregate-codecs';
import { createCallbackTools } from './callback-tools';
import {
  addressedModel,
  assertRelationInThisSpace,
  columnOfCallerField,
  columnOfContractField,
  type FieldColumn,
  getModelAndVariantFieldColumns,
  getModelFieldColumns,
  isToOneCardinality,
  resolveModelRelations,
  resolveModelTableName,
  resolveRelationTargetColumns,
  resolveVariantFieldColumns,
} from './collection-contract';
import { assertModelFieldNames } from './collection-runtime';
import type { CollectionTables } from './collection-tables';
import { codecTraits, hasTrait, resolveColumn } from './column-codec';
import { and, conditionExpr, not } from './filters';
import { checkedOrderByItem } from './order-by-guards';
import { ormError } from './orm-errors';
import { resolveTableForContract } from './storage-resolution';
import type { AliasedTable, TableScope } from './table-scope';
import {
  COMPARISON_METHODS_META,
  type ComparisonMethodFns,
  type Condition,
  type ModelAccessor,
  type ModelCallbackTools,
  type Orderable,
  type OrderOptions,
  type RelationFilterAccessor,
  type VariantAwareModelAccessor,
} from './types';
import {
  assertBoundOperands,
  assertFilter,
  assertReturnedCondition,
  type CallPlace,
  type ComparisonPlace,
  operandChecked,
  type RelationFilterMethod,
} from './undefined-values';

type ResolvedModelRelation = ReturnType<typeof resolveModelRelations>[string];
type ResolvedModelRelationWithThrough = ResolvedModelRelation & {
  through: NonNullable<ResolvedModelRelation['through']>;
};

function hasThrough(relation: ResolvedModelRelation): relation is ResolvedModelRelationWithThrough {
  return relation.through !== undefined;
}

type RelationPredicateInput<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
  ModelName extends string,
> =
  | ((
      model: ModelAccessor<TContract, ModelName, NsId>,
      tools: ModelCallbackTools<TContract, ModelName, NsId>,
    ) => Condition<TContract>)
  | Record<string, unknown>;

type RelationFilterMode = 'some' | 'every' | 'none';
type RelationFilterPlan =
  | { readonly kind: 'constantTrue' }
  | { readonly kind: 'exists'; readonly notExists: boolean; readonly where: AnyExpression };

export function createModelAccessor<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined = undefined,
  NsId extends string = string,
>(
  context: ExecutionContext<TContract>,
  namespaceId: NsId,
  modelName: ModelName,
  tables: CollectionTables,
  variantValue?: VariantValue,
  place: CallPlace = {},
): VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId> {
  return createModelAccessorInScope(
    context,
    namespaceId,
    modelName,
    variantValue,
    tables.scope,
    tables.root,
    variantValue === undefined ? undefined : tables.variants.get(variantValue),
    place,
  );
}

/**
 * The second argument of a `where` or `orderBy` callback on a collection of the model: the SQL query builder's functions, and the indexes of the model's table.
 */
export function createModelCallbackTools<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
>(
  context: ExecutionContext<TContract>,
  modelName: ModelName,
  tables: CollectionTables,
  place: CallPlace = {},
): ModelCallbackTools<TContract, ModelName, NsId> {
  return callbackToolsFor(context, modelName, tables.root, place);
}

function callbackToolsFor<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
>(
  context: ExecutionContext<TContract>,
  modelName: ModelName,
  aliasedTable: AliasedTable,
  place: CallPlace = {},
): ModelCallbackTools<TContract, ModelName, NsId> {
  return createCallbackTools<TContract, ModelName, NsId>(
    context,
    () => indexReferencesOf(context, modelName, aliasedTable),
    { ...place, model: modelName },
  );
}

function indexReferencesOf(
  context: ExecutionContext,
  modelName: string,
  aliasedTable: AliasedTable,
): Readonly<Record<string, IndexReference>> {
  const { contract } = context;
  const { namespaceId, tableName } = aliasedTable.storage;
  const resolved = resolveTableForContract(contract, namespaceId, tableName);
  if (!resolved) {
    throw new InvariantError(
      `Model "${modelName}" is stored in table "${tableName}", which the contract does not have`,
    );
  }
  const { table } = resolved;
  return createIndexReferences({
    namespaceId,
    tableName,
    table,
    column: (columnName) => {
      const column = table.columns[columnName];
      if (!column) {
        throw new InvariantError(
          `An index of table "${tableName}" covers column "${columnName}", which the table does not have`,
        );
      }
      return {
        returnType: {
          codecId: column.codecId,
          nullable: column.nullable,
          ...ifDefined(
            'codec',
            codecRefForStorageColumn(contract.storage, namespaceId, tableName, columnName),
          ),
        },
        buildAst: () => aliasedTable.column(columnName),
      };
    },
  });
}

function createModelAccessorInScope<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
  ModelName extends string,
  VariantValue extends string | undefined = undefined,
>(
  context: ExecutionContext<TContract>,
  namespaceId: NsId,
  modelName: ModelName,
  variantValue: VariantValue | undefined,
  scope: TableScope,
  table: AliasedTable,
  variantTable: AliasedTable | undefined,
  place: CallPlace = {},
): VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId> {
  const contract = context.contract;
  const fieldColumns = getModelAndVariantFieldColumns(
    contract,
    namespaceId,
    modelName,
    variantValue,
  );
  const modelRelations = resolveModelRelations(contract, namespaceId, modelName);
  // When a variant is selected, MTI variant-owned fields resolve to a
  // `ColumnRef` qualified against the variant table the read path joins into
  // the correlated child SELECT. STI variant columns live on the base table
  // and never appear here, so base resolution is untouched. Gating strictly
  // on `variantValue` means the no-variant path (`variantValue === undefined`)
  // produces exactly the same accessor it did before variant support was
  // added: an empty `variantFieldColumns`, so every field falls through to the
  // base-table column resolution below.
  const variantFieldColumns: Readonly<Record<string, FieldColumn>> = variantValue
    ? resolveVariantFieldColumns(contract, namespaceId, modelName, variantValue)
    : {};
  // A selected variant's own relations are resolved against the variant's
  // coordinates: the variant model name (so join columns read the variant's
  // field→column map) and the variant's table (the MTI variant table the
  // read path joins in, or the base table for STI, where the variant's
  // columns physically live). They shadow a same-named base relation.
  const [addressedNamespaceId, addressed] = addressedModel(
    contract,
    namespaceId,
    modelName,
    variantValue,
  );
  const variantCoordinates = variantValue
    ? {
        namespaceId: addressedNamespaceId,
        name: addressed,
        relations: resolveModelRelations(contract, addressedNamespaceId, addressed),
      }
    : undefined;
  const variantFieldTable = variantTable ?? table;

  const accessor = new Proxy(
    {},
    {
      get(target, prop: string | symbol): unknown {
        if (typeof prop !== 'string') {
          return undefined;
        }

        if (variantCoordinates && Object.hasOwn(variantCoordinates.relations, prop)) {
          const variantRelation = variantCoordinates.relations[prop];
          if (variantRelation) {
            assertRelationInThisSpace(variantCoordinates.name, prop, variantRelation);
            return createRelationFilterAccessor(
              context,
              variantCoordinates.namespaceId,
              variantCoordinates.name,
              scope,
              variantFieldTable,
              prop,
              variantRelation,
              place,
            );
          }
        }

        const relation = Object.hasOwn(modelRelations, prop) ? modelRelations[prop] : undefined;
        if (relation) {
          assertRelationInThisSpace(modelName, prop, relation);
          return createRelationFilterAccessor(
            context,
            namespaceId,
            modelName,
            scope,
            table,
            prop,
            relation,
            place,
          );
        }

        const variantField = Object.hasOwn(variantFieldColumns, prop)
          ? variantFieldColumns[prop]
          : undefined;
        if (variantField === undefined && !Object.hasOwn(fieldColumns, prop)) {
          if (isProbedByRuntime(prop)) return probedValue(target, prop);
        }
        const fieldTable = variantField ? variantFieldTable : table;
        const fieldStorage = fieldTable.storage;
        const columnName =
          variantField?.column ??
          columnOfCallerField(contract, addressedNamespaceId, fieldColumns, addressed, prop);
        const column = resolveColumn(
          contract,
          fieldStorage.namespaceId,
          fieldStorage.tableName,
          columnName,
        );
        if (!column) {
          throw new InvariantError(
            `Field "${modelName}.${prop}" maps column "${columnName}", which table "${fieldStorage.tableName}" does not have`,
          );
        }
        const traits = codecTraits(context, column.codecId);
        const operations = context.queryOperations.byCodecId.get(column.codecId) ?? new Map();
        const codec = codecRefForStorageColumn(
          contract.storage,
          fieldStorage.namespaceId,
          fieldStorage.tableName,
          columnName,
        );
        return createScalarFieldAccessor(
          fieldTable,
          columnName,
          column.codecId,
          column.nullable,
          codec,
          traits,
          operations,
          context,
          { ...place, model: modelName, field: prop },
        );
      },
    },
  );
  return blindCast<
    VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
    'model accessor proxy resolves declared model fields and the selected variant fields dynamically'
  >(accessor);
}

type FieldConditionMethods = Partial<ComparisonMethodFns<unknown, never, never, string, boolean>>;

function isNullableOperand(operand: unknown): boolean {
  return operand === null || (isExpression(operand) && operand.returnType.nullable);
}

type ConditionNullability = (fieldNullable: boolean, operand: unknown) => boolean;

const comparisonNullable: ConditionNullability = (fieldNullable, operand) =>
  fieldNullable || isNullableOperand(operand);

const equalityNullable: ConditionNullability = (fieldNullable, operand) =>
  operand !== null && comparisonNullable(fieldNullable, operand);

const membershipNullable: ConditionNullability = (fieldNullable) => fieldNullable;

const conditionNullability: Readonly<Record<string, ConditionNullability>> = {
  eq: equalityNullable,
  neq: equalityNullable,
  gt: comparisonNullable,
  lt: comparisonNullable,
  gte: comparisonNullable,
  lte: comparisonNullable,
  like: comparisonNullable,
  in: membershipNullable,
  notIn: membershipNullable,
  isNull: () => false,
  isNotNull: () => false,
};

function conditionMethod(
  method: (...args: never[]) => unknown,
  nullability: ConditionNullability,
  fieldNullable: boolean,
  context: ExecutionContext,
) {
  const build = blindCast<
    (...args: unknown[]) => AnyExpression,
    'each comparison factory takes the operands its method type names and returns a predicate node'
  >(method);
  return (...args: unknown[]) =>
    new ExpressionImpl(build(...args), {
      codecId: booleanCodecIdOf(context),
      nullable: nullability(fieldNullable, args[0]),
    });
}

function createScalarFieldAccessor(
  table: AliasedTable,
  columnName: string,
  codecId: string,
  nullable: boolean,
  codec: CodecRef | undefined,
  traits: readonly string[],
  operations: ReadonlyMap<string, SqlOperationEntry>,
  context: ExecutionContext,
  place: ComparisonPlace,
): FieldConditionMethods {
  const column = table.column(columnName);
  const comparisonEntries: Array<[string, unknown]> = [];
  for (const [name, meta] of Object.entries(COMPARISON_METHODS_META)) {
    if (meta.traits.some((t) => !traits.includes(t))) continue;
    const method = operandChecked(name, meta.create(column, codec), place);
    const nullability = conditionNullability[name];
    comparisonEntries.push([
      name,
      nullability === undefined ? method : conditionMethod(method, nullability, nullable, context),
    ]);
  }

  const accessor = blindCast<
    Expression<ScopeField> & Record<string, unknown>,
    'scalar field accessor combines the expression protocol with generated comparison methods'
  >({
    returnType: { codecId, nullable, codec },
    buildAst: () => column,
    ...Object.fromEntries(comparisonEntries),
  });

  for (const [name, entry] of operations) {
    accessor[name] = createExtensionMethodFactory(accessor, name, entry, context, place);
  }

  return blindCast<
    FieldConditionMethods,
    'scalar field accessor exposes comparison methods dynamically by codec traits'
  >(accessor);
}

function createExtensionMethodFactory(
  selfExpr: Expression<ScopeField>,
  name: string,
  entry: SqlOperationEntry,
  context: ExecutionContext,
  place: ComparisonPlace,
): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => {
    // `entry.impl` is typed `(...args: never[]) => QueryOperationReturn` —
    // `never[]` args block direct invocation with unknown values, and the
    // declared return omits `buildAst` (sql-contract intentionally doesn't
    // depend on relational-core). Cast here to the practical shape: authors
    // always return Expression<ScopeField> via `buildOperation`.
    const impl = blindCast<
      (self: unknown, ...args: unknown[]) => Expression<ScopeField>,
      'registered SQL operation implementations return relational-core expressions at runtime'
    >(entry.impl);
    const result = impl(selfExpr, ...args);
    const resultAst = result.buildAst();
    assertBoundOperands(resultAst, name, place);
    const returnCodecId = result.returnType.codecId;
    const returnTraits = codecTraits(context, returnCodecId);
    const isPredicate = returnTraits.includes('boolean');

    if (isPredicate) {
      return resultAst;
    }

    const returnCodec: CodecRef = { codecId: returnCodecId };
    const methods: Record<string, unknown> = {};
    for (const [resultMethodName, meta] of Object.entries(COMPARISON_METHODS_META)) {
      if (meta.traits.some((t) => !returnTraits.includes(t))) continue;
      methods[resultMethodName] = operandChecked(
        resultMethodName,
        meta.create(resultAst, returnCodec),
        place,
      );
    }
    return methods;
  };
}

type RelationAccessor<TContract extends Contract<SqlStorage>> = RelationFilterAccessor<
  TContract,
  string,
  string
> & { readonly [member: string]: unknown };

const RELATION_ACCESSOR_METHOD_NAMES: ReadonlySet<string> = new Set([
  'some',
  'every',
  'none',
  'count',
]);

function createRelationFilterAccessor<
  TContract extends Contract<SqlStorage>,
  ParentModelName extends string,
>(
  context: ExecutionContext<TContract>,
  parentNamespaceId: string,
  parentModelName: ParentModelName,
  scope: TableScope,
  parentTable: AliasedTable,
  relationName: string,
  relation: ResolvedModelRelation,
  outer: CallPlace,
): RelationAccessor<TContract> {
  const placeOf = (
    method: RelationFilterMethod,
  ): CallPlace & { readonly method: RelationFilterMethod } => ({
    method,
    oneRow: outer.oneRow,
    nestedWrite: outer.nestedWrite,
    relation: relationName,
    relationPath: [...(outer.relationPath ?? []), { relation: relationName, method }],
  });
  const relatedTableName = resolveModelTableName(
    context.contract,
    relation.toNamespace,
    relation.to,
  );
  const correlate = () =>
    correlateRelatedRows(
      context,
      parentNamespaceId,
      parentModelName,
      scope,
      parentTable,
      relatedTableName,
      relation,
    );

  const predicateOf = (
    method: RelationFilterMethod,
    args: readonly unknown[],
  ): RelationPredicateInput<TContract, string, string> | undefined => {
    const [predicate] = args;
    if (args.length > 0 && typeof predicate !== 'function') {
      assertFilter(predicate, { ...placeOf(method), model: relation.to, method });
    }
    return blindCast<
      RelationPredicateInput<TContract, string, string> | undefined,
      'an argument that was passed is a function or a filter object'
    >(predicate);
  };
  const exists = (mode: RelationFilterMode, args: readonly unknown[]) =>
    buildExistsExpr(
      context,
      relation,
      scope,
      correlate(),
      mode,
      predicateOf(mode, args),
      placeOf(mode),
    );

  const filters: RelationFilterAccessor<TContract, string, string> = {
    some: (...args: readonly unknown[]) => exists('some', args),
    every: (...args) => exists('every', args),
    none: (...args: readonly unknown[]) => exists('none', args),
  };

  if (isToOneCardinality(relation.cardinality)) {
    return new Proxy(filters, {
      get(target, prop) {
        if (typeof prop !== 'string') return undefined;
        if (Object.hasOwn(target, prop)) return Reflect.get(target, prop);
        if (RELATION_ACCESSOR_METHOD_NAMES.has(prop)) return undefined;
        if (
          isProbedByRuntime(prop) &&
          !Object.hasOwn(
            getModelFieldColumns(context.contract, relation.toNamespace, relation.to),
            prop,
          )
        ) {
          return probedValue(target, prop);
        }
        return relatedOrderableField(context, relation, relatedTableName, correlate, prop);
      },
    });
  }

  return {
    ...filters,
    count: (...args: readonly unknown[]) => {
      const predicate = predicateOf('count', args);
      return createOrderable(() =>
        buildRelationCountExpr(context, relation, scope, correlate(), predicate, placeOf('count')),
      );
    },
  };
}

/**
 * Whether the JavaScript runtime or a common library reads `prop` from an object it is handed: `then` when a value is awaited or resolved as a promise, `toJSON` when it is stringified, and the `Object.prototype` members such as `toString`. An accessor answers these like a plain object, so a name that is not a field is refused only when the caller asks for it.
 */
function isProbedByRuntime(prop: string): boolean {
  return prop === 'then' || prop === 'toJSON' || prop in Object.prototype;
}

function probedValue(target: object, prop: string): unknown {
  return prop === 'then' || prop === 'toJSON' ? undefined : Reflect.get(target, prop);
}

function createOrderable(buildExpr: () => AnyExpression): Orderable {
  return {
    asc: (options?: OrderOptions) => checkedOrderByItem('asc', buildExpr(), options),
    desc: (options?: OrderOptions) => checkedOrderByItem('desc', buildExpr(), options),
  };
}

function relatedOrderableField<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
  relation: ResolvedModelRelation,
  relatedTableName: string,
  correlate: () => CorrelatedRelatedRows,
  fieldName: string,
): Orderable | undefined {
  const columnName = columnOfCallerField(
    context.contract,
    relation.toNamespace,
    getModelFieldColumns(context.contract, relation.toNamespace, relation.to),
    relation.to,
    fieldName,
  );
  const column = resolveColumn(
    context.contract,
    relation.toNamespace,
    relatedTableName,
    columnName,
  );
  if (!column || !hasTrait(context, column.codecId, 'order')) return undefined;
  return createOrderable(() => {
    const rows = correlate();
    return SubqueryExpr.of(
      rows.source
        .withProjection([ProjectionItem.of(columnName, rows.child.column(columnName))])
        .withWhere(rows.correlation),
    );
  });
}

function buildRelationCountExpr<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
  relation: ResolvedModelRelation,
  scope: TableScope,
  rows: CorrelatedRelatedRows,
  predicate: RelationPredicateInput<TContract, string, string> | undefined,
  place: CallPlace & { readonly method: RelationFilterMethod },
): AnyExpression {
  const childWhere = toRelationWhereExpr(
    context,
    relation.toNamespace,
    relation.to,
    predicate,
    place,
    scope,
    rows.child,
  );
  return SubqueryExpr.of(
    rows.source
      .withProjection([ProjectionItem.of('count', plainAggregateExpr('count', undefined))])
      .withWhere(childWhere ? and(rows.correlation, childWhere) : rows.correlation),
  );
}

interface CorrelatedRelatedRows {
  readonly child: AliasedTable;
  readonly source: SelectAst;
  readonly correlation: AnyExpression;
  readonly keyColumn: string;
}

function correlateRelatedRows<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
  parentNamespaceId: string,
  parentModelName: string,
  scope: TableScope,
  parentTable: AliasedTable,
  relatedTableName: string,
  relation: ResolvedModelRelation,
): CorrelatedRelatedRows {
  const child = scope.aliasTable({
    namespaceId: relation.toNamespace,
    tableName: relatedTableName,
  });

  if (hasThrough(relation)) {
    const { through } = relation;
    const junction = scope.aliasTable({
      namespaceId: through.namespaceId,
      tableName: through.table,
    });
    const junctionJoinOn = buildPairedColumnExprs(
      junction,
      through.childColumns,
      child,
      through.targetColumns,
    );
    const parentLocalColumns = relation.on.localFields.map((field) =>
      columnOfContractField(context.contract, parentNamespaceId, parentModelName, field),
    );
    return {
      child,
      source: SelectAst.from(child.tableSource(context.contract)).withJoins([
        JoinAst.inner(junction.tableSource(context.contract), junctionJoinOn),
      ]),
      correlation: buildPairedColumnExprs(
        junction,
        through.parentColumns,
        parentTable,
        parentLocalColumns,
      ),
      keyColumn: firstJoinColumn(through.targetColumns, 'targetColumns'),
    };
  }

  return {
    child,
    source: SelectAst.from(child.tableSource(context.contract)),
    correlation: buildJoinWhere(
      context.contract,
      parentNamespaceId,
      parentModelName,
      parentTable,
      child,
      relation,
    ),
    keyColumn: firstJoinColumn(
      resolveRelationTargetColumns(context.contract, relation),
      'targetFields',
    ),
  };
}

function buildExistsExpr<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
  relation: ResolvedModelRelation,
  scope: TableScope,
  rows: CorrelatedRelatedRows,
  mode: RelationFilterMode,
  predicate: RelationPredicateInput<TContract, string, string> | undefined,
  place: CallPlace & { readonly method: RelationFilterMethod },
): AnyExpression {
  const childWhere = toRelationWhereExpr(
    context,
    relation.toNamespace,
    relation.to,
    predicate,
    place,
    scope,
    rows.child,
  );

  const filterPlan = planRelationFilterMode(rows.correlation, childWhere, mode);
  if (filterPlan.kind === 'constantTrue') {
    return AndExpr.true();
  }

  const subquery = rows.source
    .withProjection([ProjectionItem.of('_exists', rows.child.column(rows.keyColumn))])
    .withWhere(filterPlan.where);

  return filterPlan.notExists ? ExistsExpr.notExists(subquery) : ExistsExpr.exists(subquery);
}

function planRelationFilterMode(
  joinWhere: AnyExpression,
  childWhere: AnyExpression | undefined,
  mode: RelationFilterMode,
): RelationFilterPlan {
  if (mode === 'every') {
    if (!childWhere) {
      return { kind: 'constantTrue' };
    }
    return { kind: 'exists', notExists: true, where: and(joinWhere, not(childWhere)) };
  }

  if (mode === 'none') {
    return {
      kind: 'exists',
      notExists: true,
      where: childWhere ? and(joinWhere, childWhere) : joinWhere,
    };
  }

  return {
    kind: 'exists',
    notExists: false,
    where: childWhere ? and(joinWhere, childWhere) : joinWhere,
  };
}

function firstJoinColumn(columns: readonly string[], label: string): string {
  const first = columns[0];
  if (!first) {
    throw new InvariantError(`Relation metadata is missing ${label}`);
  }
  return first;
}

function buildPairedColumnExprs(
  leftTable: AliasedTable,
  leftColumns: readonly string[],
  rightTable: AliasedTable,
  rightColumns: readonly string[],
): AnyExpression {
  if (leftColumns.length !== rightColumns.length) {
    throw new InvariantError(
      `Relation metadata has mismatched join column counts: ${leftColumns.length} left column(s), ${rightColumns.length} right column(s)`,
    );
  }
  if (leftColumns.length === 0) {
    throw new InvariantError('Relation metadata is missing join columns');
  }
  const exprs: AnyExpression[] = [];
  for (let i = 0; i < leftColumns.length; i++) {
    const left = leftColumns[i];
    const right = rightColumns[i];
    if (!left || !right) {
      throw new InvariantError(`Relation metadata is missing a join column pair at index ${i}`);
    }
    exprs.push(BinaryExpr.eq(leftTable.column(left), rightTable.column(right)));
  }
  if (exprs.length === 1 && exprs[0]) {
    return exprs[0];
  }
  return and(...exprs);
}

function toRelationWhereExpr<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
  relatedNamespaceId: string,
  relatedModelName: string,
  predicate: RelationPredicateInput<TContract, string, string> | undefined,
  place: CallPlace & { readonly method: RelationFilterMethod },
  scope: TableScope,
  table: AliasedTable,
): AnyExpression | undefined {
  if (!predicate) {
    return undefined;
  }

  // Both callback and shorthand paths use the trait-gated accessor.
  const accessor = createModelAccessorInScope(
    context,
    relatedNamespaceId,
    relatedModelName,
    undefined,
    scope,
    table,
    undefined,
    place,
  );

  if (typeof predicate === 'function') {
    const condition = predicate(
      accessor,
      callbackToolsFor(context, relatedModelName, table, place),
    );
    assertReturnedCondition(condition, { ...place, model: relatedModelName });
    return conditionExpr(condition);
  }

  // Shorthand object — skip fields without eq
  assertModelFieldNames(context.contract, relatedNamespaceId, relatedModelName, predicate);
  const exprs: AnyExpression[] = [];
  for (const [fieldName, value] of Object.entries(predicate)) {
    const fieldAccessors = blindCast<
      Record<string, FieldConditionMethods>,
      'relation shorthand fields are read from the dynamic model accessor proxy'
    >(accessor);
    const fieldAccessor = fieldAccessors[fieldName];
    if (!fieldAccessor) {
      throw new InvariantError(
        `Shorthand filter on "${relatedModelName}.${fieldName}": the field's column is missing from its table`,
      );
    }

    if (value === null) {
      if (!fieldAccessor.isNull) {
        throw new InvariantError(
          `Shorthand filter on "${relatedModelName}.${fieldName}": isNull is unexpectedly missing — this is a bug in trait gating`,
        );
      }
      exprs.push(fieldAccessor.isNull().buildAst());
      continue;
    }

    if (!fieldAccessor.eq) {
      throw ormError(
        'ORM.FILTER_UNSUPPORTED',
        `Shorthand filter on "${relatedModelName}.${fieldName}": field does not support equality comparisons`,
        { meta: { model: relatedModelName, field: fieldName, trait: 'equality' } },
      );
    }
    exprs.push(fieldAccessor.eq(value).buildAst());
  }

  if (exprs.length === 0) {
    return undefined;
  }

  return exprs.length === 1 ? exprs[0] : and(...exprs);
}

function buildJoinWhere<TContract extends Contract<SqlStorage>>(
  contract: TContract,
  parentNamespaceId: string,
  parentModelName: string,
  parentTable: AliasedTable,
  relatedTable: AliasedTable,
  relation: ResolvedModelRelation,
): AnyExpression {
  const localFields = relation.on?.localFields ?? [];
  const targetFields = relation.on?.targetFields ?? [];

  const joinExprs: AnyExpression[] = [];
  const count = Math.min(localFields.length, targetFields.length);

  for (let i = 0; i < count; i++) {
    const localField = localFields[i];
    const targetField = targetFields[i];
    if (!localField || !targetField) {
      continue;
    }

    const localColumn = columnOfContractField(
      contract,
      parentNamespaceId,
      parentModelName,
      localField,
    );
    const targetColumn = columnOfContractField(
      contract,
      relation.toNamespace,
      relation.to,
      targetField,
    );

    joinExprs.push(
      BinaryExpr.eq(relatedTable.column(targetColumn), parentTable.column(localColumn)),
    );
  }

  if (joinExprs.length === 0) {
    throw new InvariantError('Relation metadata is missing join columns');
  }

  const firstExpr = joinExprs[0];
  if (joinExprs.length === 1 && firstExpr !== undefined) {
    return firstExpr;
  }

  return and(...joinExprs);
}
