import type { Contract } from '@internal/contract/types';
import type { CodecRef } from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlAggregateLowering } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import {
  AndExpr,
  type AnyExpression,
  type AnyJsonValueProjection,
  BinaryExpr,
  CodecJsonValueProjection,
  ColumnRef,
  DerivedTableSource,
  JoinAst,
  JsonArrayAggExpr,
  JsonDocumentProjection,
  JsonObjectExpr,
  LiteralExpr,
  NativeJsonValueProjection,
  OrderByItem,
  type ProjectionExpr,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
  type TableSource,
  WindowFuncExpr,
} from '@internal/sql-relational-core/ast';
import { codecRefForStorageColumn } from '@internal/sql-relational-core/family-wiring';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { SqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import { assertDefined, invariant } from '@internal/utils/assertions';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { plainAggregateExpr, resolveAggregate } from './aggregate-codecs';
import {
  addressedModel,
  assertDistinctOnCapability,
  getColumnsReadOnTable,
  getModelColumnFields,
  getOwnColumnFields,
  POLYMORPHIC_DISCRIMINATOR_ALIAS,
  type PolymorphismInfo,
  resolvePolymorphismInfo,
  resolvePrimaryKeyColumns,
  resolveRowIdentityColumns,
} from './collection-contract';
import {
  type CollectionTables,
  requireVariantTable,
  variantColumnLabel,
} from './collection-tables';
import { combineBranchEntries } from './combine-branches';
import { assertLockCompatible } from './lock-guards';
import { assertDistinctOnCompatibleOrder } from './order-by-guards';
import { ormError } from './orm-errors';
import { buildOrmQueryPlan, deriveParamsFromAst } from './query-plan-meta';
import {
  buildDedupedTableSource,
  buildMtiJoins,
  buildPrimaryKeyJoinOn,
  buildStateWhere,
  wrapWithRowNumberDedup,
} from './query-plan-source';
import { augmentSelectionForJoinColumns } from './selection-shaping';
import type { AliasedTable, TableScope } from './table-scope';
import type {
  CollectionState,
  IncludeCombineBranch,
  IncludeExpr,
  IncludeRowsBranch,
  IncludeScalar,
  IncludeScalarBranch,
} from './types';

/**
 * The rule for which JSON projection variant an include entry carries. Every
 * site that puts a value into a `json_build_object` or a `json_agg` goes
 * through here, and the renderers read the variant to decide how the value
 * reaches JSON.
 *
 * - `codec`: the value is a column whose storage codec is known, so the
 *   renderer can ask that codec's descriptor for the projection producing its
 *   canonical JSON. The `CodecRef` is resolved at planning time by
 *   `codecRefForStorageColumn` and carried on the `ProjectionItem` through
 *   every wrap between the column and here.
 * - `document`: the value is already a JSON document — a nested include's
 *   correlated subquery, a combine branch, or the object a child row set is
 *   aggregated from. Its parts were made canonical at the level that produced
 *   them; this level only nests it.
 * - `native`: the value has no codec identity. The case that reaches it is an
 *   aggregate the target declares no overload for — SQLite computes `sum` over
 *   a text column from whatever leading numbers the rows held, and declines to
 *   type the result. Native is what a value with no codec identity means, which
 *   is a different thing from defaulting a codec to identity — that, the
 *   project forbids. An aggregate the target does declare carries the codec the
 *   registry resolved for it, like any other value.
 *
 * A document never carries a codec and a codec-bearing column is never a
 * document, so the first two cases cannot both apply.
 */
function jsonEntryProjection(
  value: ProjectionExpr,
  identity: { readonly codec?: CodecRef | undefined; readonly document?: boolean },
): AnyJsonValueProjection {
  if (identity.codec !== undefined) {
    return new CodecJsonValueProjection(value, identity.codec);
  }
  if (identity.document === true) {
    return new JsonDocumentProjection(value);
  }
  return new NativeJsonValueProjection(value);
}

function buildProjection(
  contract: Contract<SqlStorage>,
  model: readonly [namespaceId: string, modelName: string],
  table: AliasedTable,
  selectedFields: readonly string[] | undefined,
  projectedThrough?: string,
): ProjectionItem[] {
  const { namespaceId, tableName } = table.storage;
  const columns =
    selectedFields !== undefined
      ? [...selectedFields]
      : getColumnsReadOnTable(contract, ...model, tableName, namespaceId);

  return columns.map((column) =>
    ProjectionItem.of(
      column,
      projectedThrough === undefined
        ? table.column(column)
        : ColumnRef.of(projectedThrough, column),
      codecRefForStorageColumn(contract.storage, namespaceId, tableName, column),
    ),
  );
}

interface PolymorphicProjectionSelection {
  readonly baseSelectedFields: readonly string[] | undefined;
  readonly selectedMtiColumnsByVariant: ReadonlyMap<string, ReadonlySet<string>> | undefined;
  readonly needsHiddenDiscriminator: boolean;
}

function appendUnique(values: string[], value: string): void {
  if (!values.includes(value)) {
    values.push(value);
  }
}

function resolvePolymorphicProjectionSelection(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  polyInfo: PolymorphismInfo,
  state: CollectionState,
): PolymorphicProjectionSelection {
  if (state.selectedFields === undefined) {
    return {
      baseSelectedFields: undefined,
      selectedMtiColumnsByVariant: undefined,
      needsHiddenDiscriminator: false,
    };
  }

  const baseColumnToField = getModelColumnFields(contract, namespaceId, modelName);
  const variantColumnMaps = Array.from(polyInfo.variants.values(), (variant) => ({
    variant,
    columnToField: getOwnColumnFields(contract, variant.namespaceId, variant.modelName),
  }));
  const baseSelectedFields: string[] = [];
  const selectedMtiColumnsByVariant = new Map<string, Set<string>>();
  let hasVariantOwnedSelection = false;

  for (const column of state.selectedFields) {
    const isBaseColumn = Object.hasOwn(baseColumnToField, column);
    if (isBaseColumn) {
      appendUnique(baseSelectedFields, column);
    }

    let isVariantColumn = false;
    for (const { variant, columnToField } of variantColumnMaps) {
      if (!Object.hasOwn(columnToField, column)) {
        continue;
      }

      isVariantColumn = true;
      hasVariantOwnedSelection = true;
      if (variant.strategy === 'sti') {
        appendUnique(baseSelectedFields, column);
        continue;
      }

      let selectedColumns = selectedMtiColumnsByVariant.get(variant.value);
      if (selectedColumns === undefined) {
        selectedColumns = new Set();
        selectedMtiColumnsByVariant.set(variant.value, selectedColumns);
      }
      selectedColumns.add(column);
    }

    if (!isBaseColumn && !isVariantColumn) {
      throw new InvariantError(
        `Selected column "${column}" is mapped by no field of model "${modelName}" or its variants; select() resolves field names before they reach the projection`,
      );
    }
  }

  return {
    baseSelectedFields,
    selectedMtiColumnsByVariant,
    needsHiddenDiscriminator:
      state.variantValue === undefined &&
      hasVariantOwnedSelection &&
      !baseSelectedFields.includes(polyInfo.discriminatorColumn),
  };
}

function buildHiddenDiscriminatorProjection(
  contract: Contract<SqlStorage>,
  table: AliasedTable,
  polyInfo: PolymorphismInfo,
  needed: boolean,
): ReadonlyArray<ProjectionItem> {
  if (!needed) {
    return [];
  }

  return [
    ProjectionItem.of(
      POLYMORPHIC_DISCRIMINATOR_ALIAS,
      table.column(polyInfo.discriminatorColumn),
      codecRefForStorageColumn(
        contract.storage,
        table.storage.namespaceId,
        table.storage.tableName,
        polyInfo.discriminatorColumn,
      ),
    ),
  ];
}

function buildIncludeOrderArtifacts(
  relationName: string,
  rowAlias: string,
  childOrderBy: readonly OrderByItem[] | undefined,
): {
  readonly childOrderBy: ReadonlyArray<OrderByItem> | undefined;
  readonly hiddenOrderProjection: ReadonlyArray<ProjectionItem>;
  readonly aggregateOrderBy: ReadonlyArray<OrderByItem> | undefined;
} {
  if (!childOrderBy || childOrderBy.length === 0) {
    return {
      childOrderBy: undefined,
      hiddenOrderProjection: [],
      aggregateOrderBy: undefined,
    };
  }

  const hiddenOrderProjection = childOrderBy.map((orderItem, index) =>
    ProjectionItem.of(`${relationName}__order_${index}`, orderItem.expr),
  );
  const aggregateOrderBy = hiddenOrderProjection.map((projection, index) => {
    const orderItem = childOrderBy[index];
    if (!orderItem) {
      throw new InvariantError(`Missing include order metadata at index ${index}`);
    }
    return orderItem.withExpr(ColumnRef.of(rowAlias, projection.alias));
  });

  return {
    childOrderBy,
    hiddenOrderProjection,
    aggregateOrderBy,
  };
}

interface IncludeParent {
  readonly tables: CollectionTables;
  readonly projectedThrough?: string;
}

function localColumnsForRowInclude(include: IncludeExpr): readonly string[] {
  return include.through?.parentLocalColumns ?? include.localColumns;
}

function buildIncludeJoinExpr(
  include: IncludeExpr,
  child: AliasedTable,
  parentLocalRefs: readonly ColumnRef[],
): AnyExpression {
  invariant(
    parentLocalRefs.length === include.targetColumns.length,
    `Include '${include.relationName}' has mismatched join column counts: ${parentLocalRefs.length} local, ${include.targetColumns.length} target`,
  );
  const joinExprs = include.targetColumns.map((targetColumn, i) => {
    const parentLocalRef = parentLocalRefs[i];
    assertDefined(parentLocalRef, `Include '${include.relationName}': no local column at ${i}`);
    return BinaryExpr.eq(child.column(targetColumn), parentLocalRef);
  });
  const [firstExpr] = joinExprs;
  assertDefined(firstExpr, `Include '${include.relationName}' has no join columns`);
  return joinExprs.length === 1 ? firstExpr : AndExpr.of(joinExprs);
}

function localTable(tables: CollectionTables, include: IncludeExpr): AliasedTable {
  return include.localVariantValue === undefined
    ? tables.root
    : requireVariantTable(tables, include.localVariantValue);
}

function resolveParentLocalRefs(
  parent: IncludeParent,
  include: IncludeExpr,
  localColumns: readonly string[],
): readonly ColumnRef[] {
  const local = localTable(parent.tables, include);
  const { projectedThrough } = parent;
  return localColumns.map((column) => {
    if (projectedThrough === undefined) {
      return local.column(column);
    }
    return ColumnRef.of(
      projectedThrough,
      local === parent.tables.root ? column : variantColumnLabel(local, column),
    );
  });
}

function requireJunction(include: IncludeExpr): AliasedTable {
  if (include.junction === undefined) {
    throw new InvariantError(
      `Include '${include.relationName}' goes through a junction table but carries no aliased table for it`,
    );
  }
  return include.junction;
}

function buildNestedIncludeProjections(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  includes: readonly IncludeExpr[],
): ReadonlyArray<ProjectionItem> {
  return includes.map(
    (nested) =>
      buildCorrelatedIncludeProjection(contract, aggregates, scope, parent, nested).projection,
  );
}

/**
 * The aliases a level's nested includes contribute. Each such subquery
 * projects a JSON document — an object for a scalar include, an array of
 * objects for a row include — which is what tells the enclosing level to nest
 * the value rather than convert it.
 */
function documentAliasesOf(nestedProjections: ReadonlyArray<ProjectionItem>): ReadonlySet<string> {
  return new Set(nestedProjections.map((item) => item.alias));
}

/**
 * Resolve the MTI variant joins + `variant_table__column` projection for an
 * include whose target model is polymorphic, mirroring the parent path in
 * `compileSelectWithIncludes`. The discriminator column and any STI
 * variant-specific columns live on the base table and reach the row through
 * the ordinary base-column projection (`buildProjection`); only the MTI
 * variant tables need a join.
 */
function buildChildPolymorphismJoinsAndProjection(
  contract: Contract<SqlStorage>,
  include: IncludeExpr,
): {
  readonly joins: ReadonlyArray<JoinAst>;
  readonly projection: ReadonlyArray<ProjectionItem>;
  readonly hiddenProjection: ReadonlyArray<ProjectionItem>;
  readonly baseSelectedFields: readonly string[] | undefined;
} {
  const polyInfo = resolvePolymorphismInfo(
    contract,
    include.relatedNamespaceId,
    include.relatedModelName,
  );
  if (!polyInfo) {
    return {
      joins: [],
      projection: [],
      hiddenProjection: [],
      baseSelectedFields: include.nested.selectedFields,
    };
  }

  const selection = resolvePolymorphicProjectionSelection(
    contract,
    include.relatedNamespaceId,
    include.relatedModelName,
    polyInfo,
    include.nested,
  );
  const { joins, projection } = buildMtiJoins(
    contract,
    include.nested.tables,
    polyInfo,
    include.nested.variantValue,
    selection.selectedMtiColumnsByVariant,
  );
  return {
    joins,
    projection,
    hiddenProjection: buildHiddenDiscriminatorProjection(
      contract,
      include.nested.tables.root,
      polyInfo,
      selection.needsHiddenDiscriminator,
    ),
    baseSelectedFields: selection.baseSelectedFields,
  };
}

/**
 * The child-level join columns the nested include subqueries correlate
 * through. A `distinctOn` dedup table exposes only what it projects, so when
 * an explicit `select()` omits a join column it must be force-included under
 * its own name for the outer correlation to resolve — and it stays hidden,
 * because the outer read never projects it into the row shape. Variant-owned
 * join keys are carried separately by `buildRequiredMtiJoinKeyProjection`.
 */
function buildRequiredChildJoinColumnProjection(
  contract: Contract<SqlStorage>,
  childState: CollectionState,
): ReadonlyArray<ProjectionItem> {
  const child = childState.tables.root;
  const aliases = new Set<string>();
  const projection: ProjectionItem[] = [];
  for (const nested of childState.includes) {
    if (nested.localVariantValue !== undefined) {
      continue;
    }
    for (const column of localColumnsForRowInclude(nested)) {
      if (aliases.has(column)) {
        continue;
      }
      aliases.add(column);
      projection.push(
        ProjectionItem.of(
          column,
          child.column(column),
          codecRefForStorageColumn(
            contract.storage,
            child.storage.namespaceId,
            child.storage.tableName,
            column,
          ),
        ),
      );
    }
  }
  return projection;
}

function buildRequiredMtiJoinKeyProjection(
  contract: Contract<SqlStorage>,
  tables: CollectionTables,
  includes: readonly IncludeExpr[],
): ReadonlyArray<ProjectionItem> {
  const aliases = new Set<string>();
  const projection: ProjectionItem[] = [];
  for (const nested of includes) {
    if (nested.localVariantValue === undefined) {
      continue;
    }
    const variantTable = requireVariantTable(tables, nested.localVariantValue);
    for (const column of localColumnsForRowInclude(nested)) {
      const alias = variantColumnLabel(variantTable, column);
      if (aliases.has(alias)) {
        continue;
      }
      aliases.add(alias);
      projection.push(
        ProjectionItem.of(
          alias,
          variantTable.column(column),
          codecRefForStorageColumn(
            contract.storage,
            variantTable.storage.namespaceId,
            variantTable.storage.tableName,
            column,
          ),
        ),
      );
    }
  }
  return projection;
}

function mergeProjectionByAlias(
  projection: readonly ProjectionItem[],
  additional: readonly ProjectionItem[],
): ProjectionItem[] {
  const aliases = new Set(projection.map((item) => item.alias));
  const merged = [...projection];
  for (const item of additional) {
    if (!aliases.has(item.alias)) {
      aliases.add(item.alias);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Build the correlated WHERE and junction JOIN artifacts for a many-to-many
 * include. The resulting WHERE correlates the junction to the parent rows
 * (AND-ed across all column pairs for composite keys). The junction JOIN
 * connects child rows to the junction via the child columns.
 */
function buildManyToManyJunctionArtifacts(
  contract: Contract<SqlStorage>,
  parentLocalRefs: readonly ColumnRef[],
  child: AliasedTable,
  junction: AliasedTable,
  through: NonNullable<IncludeExpr['through']>,
): {
  readonly whereExpr: AnyExpression;
  readonly junctionJoin: JoinAst;
} {
  const { table: junctionTable, parentColumns, childColumns, targetColumns } = through;

  invariant(
    childColumns.length === targetColumns.length,
    `M:N junction '${junctionTable}': childColumns (${childColumns.length}) and targetColumns (${targetColumns.length}) must have equal length`,
  );
  invariant(
    parentColumns.length === parentLocalRefs.length,
    `M:N junction '${junctionTable}': parentColumns (${parentColumns.length}) and parentLocalColumns (${parentLocalRefs.length}) must have equal length`,
  );

  const joinOnPairs = childColumns.map((junctionCol, i) => {
    const targetCol = targetColumns[i];
    assertDefined(
      targetCol,
      `M:N junction '${junctionTable}': missing target column at index ${i}`,
    );
    return BinaryExpr.eq(junction.column(junctionCol), child.column(targetCol));
  });
  const firstJoinPair = joinOnPairs[0];
  const joinOn: AnyExpression =
    joinOnPairs.length === 1 && firstJoinPair ? firstJoinPair : AndExpr.of(joinOnPairs);

  const correlationPairs = parentColumns.map((junctionCol, i) => {
    const parentLocalRef = parentLocalRefs[i];
    assertDefined(
      parentLocalRef,
      `M:N junction '${junctionTable}': missing parent-local column ref at index ${i}`,
    );
    return BinaryExpr.eq(junction.column(junctionCol), parentLocalRef);
  });
  const firstCorrelationPair = correlationPairs[0];
  const whereExpr: AnyExpression =
    correlationPairs.length === 1 && firstCorrelationPair
      ? firstCorrelationPair
      : AndExpr.of(correlationPairs);

  const junctionJoin = JoinAst.inner(junction.tableSource(contract), joinOn, false);

  return { whereExpr, junctionJoin };
}

/**
 * How an include's child rows are tied to their parent: by a reference to the outer parent row, which the one-query include aggregates into JSON, or by a join to the parent table that returns the parent's identity, which a query per relation filters on.
 */
type IncludeTie = 'outerReference' | 'parentJoin';

const PARENT_KEY_ALIAS_PREFIX = '__prisma_parent_key_';

function buildIncludeChildRowsSelect(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  include: IncludeExpr,
  tie: IncludeTie,
): {
  readonly childRows: SelectAst;
  readonly childProjection: ReadonlyArray<ProjectionItem>;
  /** Aliases in `childProjection` whose value is itself a JSON document. */
  readonly documentAliases: ReadonlySet<string>;
  readonly rowsAlias: string;
  readonly aggregateOrderBy: ReadonlyArray<OrderByItem> | undefined;
  readonly parentKey: ReadonlyArray<ProjectionItem>;
} {
  const childState = include.nested;
  if (childState.distinctOn !== undefined && childState.distinctOn.length > 0) {
    assertDistinctOnCapability(contract, 'distinctOn');
    assertDistinctOnCompatibleOrder(childState.orderBy, childState.distinctOn.length);
  }
  const child = childState.tables.root;
  const parentLocalRefs = resolveParentLocalRefs(
    parent,
    include,
    localColumnsForRowInclude(include),
  );
  const tied = tieToParent(contract, tie, parent, include, child);
  const rowsAlias = scope.alias(`${include.relationName}__rows`);
  const { childOrderBy, hiddenOrderProjection, aggregateOrderBy } = buildIncludeOrderArtifacts(
    include.relationName,
    rowsAlias,
    tied.ordered(childState.orderBy),
  );
  const childWhere = buildStateWhere(contract, childState);

  let relationExpr: AnyExpression;
  let junctionJoins: JoinAst[] = [];

  if (include.through !== undefined) {
    const artifacts = buildManyToManyJunctionArtifacts(
      contract,
      parentLocalRefs,
      child,
      requireJunction(include),
      include.through,
    );
    relationExpr = artifacts.whereExpr;
    junctionJoins = [artifacts.junctionJoin];
  } else {
    relationExpr = buildIncludeJoinExpr(include, child, parentLocalRefs);
  }
  const { whereExpr, parentJoins } = tied.relate(relationExpr, childWhere);

  // `distinct()` on a non-leaf include cannot be lowered as
  // `SELECT DISTINCT <scalars>, json_agg(<grandchild>) FROM ...`:
  // Postgres rejects equality on the `json` aggregate column. Instead,
  // pre-dedupe scalar child rows in a wrapped subquery — force-including
  // the grandchild join keys so the outer aggregates can correlate back
  // to the deduped rows — and attach grandchild aggregates onto that
  // wrapped result. `DISTINCT` runs over scalar columns only, no `json`
  // column is in scope, and the user-visible row shape stays bit-for-bit
  // equivalent to the multi-query stitcher's output (which applies the
  // same force-include + strip-hidden pattern in JS).
  const isDistinctNonLeaf =
    tied.nestsIncludes &&
    childState.distinct !== undefined &&
    childState.distinct.length > 0 &&
    childState.includes.length > 0;

  if (isDistinctNonLeaf && whereExpr !== undefined) {
    return {
      ...buildDistinctNonLeafChildRowsSelect({
        contract,
        aggregates,
        scope,
        include,
        rowsAlias,
        childOrderBy,
        hiddenOrderProjection,
        aggregateOrderBy,
        whereExpr,
        junctionJoins,
      }),
      parentKey: [],
    };
  }

  const polyJoinsAndProjection = buildChildPolymorphismJoinsAndProjection(contract, include);
  const scalarProjection = buildProjection(
    contract,
    addressedModel(
      contract,
      include.relatedNamespaceId,
      include.relatedModelName,
      include.nested.variantValue,
    ),
    child,
    polyJoinsAndProjection.baseSelectedFields,
  );

  // Recurse: each nested include produces a correlated subquery
  // projection. The nested aggregates are attached to *this* child
  // SELECT, so they correlate against the child's own aliased tables — or,
  // under the `distinctOn` derived-table wrap below, against the deduped
  // rows, which the child alias denotes there. They are built once either
  // way: one projection item per nested include.
  const dedupesNestedIncludes =
    childState.distinctOn !== undefined &&
    childState.distinctOn.length > 0 &&
    tied.nestsIncludes &&
    childState.includes.length > 0;
  const nestedProjections = tied.nestsIncludes
    ? buildNestedIncludeProjections(
        contract,
        aggregates,
        scope,
        dedupesNestedIncludes
          ? { tables: childState.tables, projectedThrough: child.alias }
          : { tables: childState.tables },
        childState.includes,
      )
    : [];

  // Internal discriminator data participates in variant mapping but has no
  // model-field mapping, so it disappears before the row reaches the caller.
  // Hidden order-by projections stay separate because they must not enter the
  // JSON object at all.
  // The child's own columns. The nested include subqueries join them only in
  // a row read straight from the child tables; the `distinctOn` derived-table
  // wrap attaches them outside the dedup query instead.
  const ownChildProjection: ReadonlyArray<ProjectionItem> = [
    ...tied.parentKey,
    ...scalarProjection,
    ...polyJoinsAndProjection.projection,
    ...polyJoinsAndProjection.hiddenProjection,
  ];
  const childProjection: ReadonlyArray<ProjectionItem> = [
    ...ownChildProjection,
    ...(dedupesNestedIncludes ? [] : nestedProjections),
  ];

  let childRows = SelectAst.from(child.tableSource(contract))
    .withProjection([...childProjection, ...hiddenOrderProjection])
    .withWhere(whereExpr);
  const joins = [...polyJoinsAndProjection.joins, ...junctionJoins, ...parentJoins];
  if (joins.length > 0) {
    childRows = childRows.withJoins(joins);
  }

  const partitionByParent = tied.parentKey.map((key) => key.expr);
  // The `distinctOn` derived-table wrap re-binds the outer projection to the
  // deduped rows; `childProjection` is the projection of a row read straight
  // from the child tables, and the wrap builds its own inner and outer ones.
  let outerChildProjection: ReadonlyArray<ProjectionItem> = childProjection;
  if (childState.distinctOn && childState.distinctOn.length > 0) {
    let distinctOnOrderBy = childOrderBy;
    if (nestedProjections.length > 0) {
      // Postgres computes the select list before the sort and the DISTINCT ON
      // step when the statement has no LIMIT, so the nested include subqueries
      // would run for every candidate row. Dedupe in a derived table aliased
      // back to the child alias and run the nested includes outside it, once
      // per kept row: the dedup query projects none of them.
      //
      // The derived table exposes only what it projects, but the outer read
      // still references child columns an explicit `select()` may omit: the
      // nested include subqueries correlate through the child's join columns,
      // and the outer read reuses the child ordering expressions. Force those
      // join columns into the dedup projection under their own names, rebind
      // the polymorphism projection (whose joins stay inside), the nested
      // correlations, and the ordering to the derived table's own columns —
      // the same force-include + rebind shape the non-leaf `distinct()` path
      // uses, with the forced columns stripped from the row shape.
      const derivedAlias = child.alias;
      let deduped = SelectAst.from(child.tableSource(contract))
        .withProjection(
          mergeProjectionByAlias(
            [...ownChildProjection, ...hiddenOrderProjection],
            [
              ...buildRequiredChildJoinColumnProjection(contract, childState),
              ...buildRequiredMtiJoinKeyProjection(
                contract,
                childState.tables,
                childState.includes,
              ),
            ],
          ),
        )
        .withDistinctOn([
          ...partitionByParent,
          ...childState.distinctOn.map((column) => child.column(column)),
        ]);
      if (whereExpr !== undefined) {
        deduped = deduped.withWhere(whereExpr);
      }
      if (joins.length > 0) {
        deduped = deduped.withJoins(joins);
      }
      if (childOrderBy) {
        deduped = deduped.withOrderBy(childOrderBy);
      }
      // At this level the child alias denotes the deduped rows, so every
      // remaining child-level reference is re-bound to the derived table's
      // own columns: the variant columns (their joins are gone here), the
      // nested include correlations, and the ordering, which survives only
      // as the forwarded hidden order columns.
      const derivedChildProjection: ProjectionItem[] = [
        ...scalarProjection,
        ...[...polyJoinsAndProjection.projection, ...polyJoinsAndProjection.hiddenProjection].map(
          (item) =>
            ProjectionItem.of(item.alias, ColumnRef.of(derivedAlias, item.alias), item.codec),
        ),
        ...nestedProjections,
      ];
      childRows = SelectAst.from(DerivedTableSource.as(child.alias, deduped)).withProjection([
        ...derivedChildProjection,
        ...hiddenOrderProjection.map((item) =>
          ProjectionItem.of(item.alias, ColumnRef.of(derivedAlias, item.alias), item.codec),
        ),
      ]);
      distinctOnOrderBy = childOrderBy?.map((item, index) =>
        item.withExpr(ColumnRef.of(derivedAlias, `${include.relationName}__order_${index}`)),
      );
      outerChildProjection = derivedChildProjection;
    } else {
      childRows = childRows.withDistinctOn([
        ...partitionByParent,
        ...childState.distinctOn.map((column) => child.column(column)),
      ]);
    }
    if (distinctOnOrderBy) {
      childRows = childRows.withOrderBy(distinctOnOrderBy);
    }
  } else if (childState.distinct && childState.distinct.length > 0) {
    // Prisma-style `.distinct(cols)`: keep one representative row per
    // (distinct cols) group. Plain SQL `DISTINCT` over the projected row
    // set dedupes nothing when the projection includes columns outside
    // `distinct cols` (typically an `id`), so we lower to a
    // `ROW_NUMBER() OVER (PARTITION BY <cols> ORDER BY …) = 1` wrap.
    // The user's `orderBy` (if any) feeds the OVER clause so it picks
    // the right representative; we reapply it on the wrapped SELECT
    // for any subsequent LIMIT/OFFSET. See `wrapWithRowNumberDedup`.
    const rankedAlias = scope.alias(`${include.relationName}__distinct`);
    childRows = wrapWithRowNumberDedup({
      base: childRows,
      distinctColumnRefs: [
        ...partitionByParent,
        ...childState.distinct.map((column) => child.column(column)),
      ],
      rankingOrderBy: childOrderBy ?? [],
      rankedAlias,
    });
    if (childOrderBy) {
      childRows = childRows.withOrderBy(
        childOrderBy.map((item, index) =>
          item.withExpr(ColumnRef.of(rankedAlias, `${include.relationName}__order_${index}`)),
        ),
      );
    }
  } else if (childOrderBy) {
    childRows = childRows.withOrderBy(childOrderBy);
  }
  if (tied.pagesInStatement && childState.limit !== undefined) {
    childRows = childRows.withLimit(childState.limit);
  }
  if (tied.pagesInStatement && childState.offset !== undefined) {
    childRows = childRows.withOffset(childState.offset);
  }

  return {
    childRows,
    childProjection: outerChildProjection,
    documentAliases: documentAliasesOf(nestedProjections),
    rowsAlias,
    aggregateOrderBy,
    parentKey: tied.parentKey,
  };
}

interface IncludeTieArtifacts {
  readonly parentKey: ReadonlyArray<ProjectionItem>;
  /** Whether nested includes are subqueries of this statement, rather than statements of their own. */
  readonly nestsIncludes: boolean;
  /** Whether `limit` and `offset` apply to this statement's rows, rather than to each parent's rows. */
  readonly pagesInStatement: boolean;
  ordered(order: readonly OrderByItem[] | undefined): readonly OrderByItem[] | undefined;
  relate(
    relationExpr: AnyExpression,
    childWhere: AnyExpression | undefined,
  ): { readonly whereExpr: AnyExpression | undefined; readonly parentJoins: readonly JoinAst[] };
}

function tieToParent(
  contract: Contract<SqlStorage>,
  tie: IncludeTie,
  parent: IncludeParent,
  include: IncludeExpr,
  child: AliasedTable,
): IncludeTieArtifacts {
  if (tie === 'outerReference') {
    return {
      parentKey: [],
      nestsIncludes: true,
      pagesInStatement: true,
      ordered: (order) => order,
      relate: (relationExpr, childWhere) => ({
        whereExpr: childWhere ? AndExpr.of([relationExpr, childWhere]) : relationExpr,
        parentJoins: [],
      }),
    };
  }
  const parentRoot = parent.tables.root;
  const local = localTable(parent.tables, include);
  const parentKey = parentKeyOf(contract, parentRoot);
  const childIdentity = resolveRowIdentityColumns(
    contract,
    child.storage.namespaceId,
    child.storage.tableName,
  );
  const rootJoins =
    local === parentRoot
      ? []
      : [
          JoinAst.inner(
            parentRoot.tableSource(contract),
            buildPrimaryKeyJoinOn(
              parentRoot,
              local,
              resolvePrimaryKeyColumns(
                contract,
                parentRoot.storage.namespaceId,
                parentRoot.storage.tableName,
              ),
            ),
          ),
        ];
  return {
    parentKey,
    nestsIncludes: false,
    pagesInStatement: false,
    ordered: (order) => [
      ...parentKey.map((key) => OrderByItem.asc(key.expr)),
      ...(order ?? []),
      ...childIdentity.map((column) => OrderByItem.asc(child.column(column))),
    ],
    relate: (relationExpr, childWhere) => ({
      whereExpr: childWhere,
      parentJoins: [JoinAst.inner(local.tableSource(contract), relationExpr), ...rootJoins],
    }),
  };
}

function parentKeyOf(
  contract: Contract<SqlStorage>,
  parentRoot: AliasedTable,
): readonly ProjectionItem[] {
  const { namespaceId, tableName } = parentRoot.storage;
  return resolveRowIdentityColumns(contract, namespaceId, tableName).map((column, index) =>
    ProjectionItem.of(
      `${PARENT_KEY_ALIAS_PREFIX}${index}`,
      parentRoot.column(column),
      codecRefForStorageColumn(contract.storage, namespaceId, tableName, column),
    ),
  );
}

/**
 * Pages each parent's rows: a `ROW_NUMBER` window partitioned by the parent's identity, over the child rows as a derived table, keeps the rows after `offset` up to `limit`. With both given as numbers one window does; when either is an expression a second window numbers the rows the offset kept, since the AST has no addition.
 */
function pagePerParent(
  scope: TableScope,
  rows: ReturnType<typeof buildIncludeChildRowsSelect>,
  state: CollectionState,
): SelectAst {
  const { childRows, childProjection, rowsAlias, aggregateOrderBy, parentKey } = rows;
  const { limit, offset } = state;
  if (limit === undefined && offset === undefined) {
    return childRows.withProjection(
      childRows.projection.filter((item) =>
        childProjection.some((column) => column.alias === item.alias),
      ),
    );
  }
  const visible = childProjection.map((item) =>
    ProjectionItem.of(item.alias, ColumnRef.of(rowsAlias, item.alias), item.codec),
  );
  const level: RowsLevel = {
    select: SelectAst.from(
      DerivedTableSource.as(rowsAlias, withoutOrderUnlessDistinctOn(childRows, state)),
    ).withProjection(visible),
    keys: parentKey.map((key) => ColumnRef.of(rowsAlias, key.alias)),
    order: aggregateOrderBy ?? [],
  };
  const oneWindow =
    offset === undefined ||
    limit === undefined ||
    (typeof offset === 'number' && typeof limit === 'number');
  const kept = numberedRows(scope, `${rowsAlias}__page`, level, parentKey, (rowNumber) =>
    oneWindow
      ? oneWindowCondition(rowNumber, offset, limit)
      : BinaryExpr.gt(rowNumber, limitOffsetExpr(offset)),
  );
  if (oneWindow || limit === undefined) {
    return kept.select;
  }
  return numberedRows(
    scope,
    `${rowsAlias}__limit`,
    {
      select: kept.select.withOrderBy([]),
      keys: parentKey.map((key) => ColumnRef.of(kept.alias, key.alias)),
      order: [OrderByItem.asc(ColumnRef.of(kept.alias, PAGE_ROW_NUMBER_ALIAS))],
    },
    parentKey,
    (rowNumber) => BinaryExpr.lte(rowNumber, limitOffsetExpr(limit)),
  ).select;
}

/** `DISTINCT ON` keeps the first row of each group in its statement's own order, so that order stays. */
function withoutOrderUnlessDistinctOn(select: SelectAst, state: CollectionState): SelectAst {
  return state.distinctOn !== undefined && state.distinctOn.length > 0
    ? select
    : select.withOrderBy([]);
}

interface RowsLevel {
  readonly select: SelectAst;
  readonly keys: readonly AnyExpression[];
  readonly order: readonly OrderByItem[];
}

const PAGE_ROW_NUMBER_ALIAS = '__prisma_page_rn';

function pagesOrRemovesDuplicates(state: CollectionState): boolean {
  return (
    state.limit !== undefined ||
    state.offset !== undefined ||
    (state.distinct !== undefined && state.distinct.length > 0) ||
    (state.distinctOn !== undefined && state.distinctOn.length > 0)
  );
}

function oneWindowCondition(
  rowNumber: AnyExpression,
  offset: CollectionState['offset'],
  limit: CollectionState['limit'],
): AnyExpression {
  const skipped = typeof offset === 'number' ? offset : 0;
  const conditions = [
    ...(offset === undefined ? [] : [BinaryExpr.gt(rowNumber, limitOffsetExpr(offset))]),
    ...(limit === undefined
      ? []
      : [
          BinaryExpr.lte(
            rowNumber,
            typeof limit === 'number' ? LiteralExpr.of(skipped + limit) : limitOffsetExpr(limit),
          ),
        ]),
  ];
  const [only, ...others] = conditions;
  return only !== undefined && others.length === 0 ? only : AndExpr.of(conditions);
}

function limitOffsetExpr(value: NonNullable<CollectionState['limit']>): AnyExpression {
  return typeof value === 'number' ? LiteralExpr.of(value) : value;
}

function numberedRows(
  scope: TableScope,
  preferredAlias: string,
  level: RowsLevel,
  parentKey: readonly ProjectionItem[],
  keep: (rowNumber: AnyExpression) => AnyExpression,
): { readonly select: SelectAst; readonly alias: string } {
  const alias = scope.alias(preferredAlias);
  const visible = level.select.projection.filter((item) => item.alias !== PAGE_ROW_NUMBER_ALIAS);
  const numbered = level.select.withProjection([
    ...visible,
    ProjectionItem.of(
      PAGE_ROW_NUMBER_ALIAS,
      WindowFuncExpr.rowNumber({ partitionBy: [...level.keys], orderBy: [...level.order] }),
    ),
  ]);
  const rowNumber = ColumnRef.of(alias, PAGE_ROW_NUMBER_ALIAS);
  const select = SelectAst.from(DerivedTableSource.as(alias, numbered))
    .withProjection([
      ...visible.map((item) =>
        ProjectionItem.of(item.alias, ColumnRef.of(alias, item.alias), item.codec),
      ),
      ProjectionItem.of(PAGE_ROW_NUMBER_ALIAS, rowNumber),
    ])
    .withWhere(keep(rowNumber))
    .withOrderBy([
      ...parentKey.map((key) => OrderByItem.asc(ColumnRef.of(alias, key.alias))),
      OrderByItem.asc(rowNumber),
    ]);
  return { select, alias };
}

function buildDistinctNonLeafChildRowsSelect(options: {
  readonly contract: Contract<SqlStorage>;
  readonly aggregates: SqlAggregateDescriptorRegistry;
  readonly scope: TableScope;
  readonly include: IncludeExpr;
  readonly rowsAlias: string;
  readonly childOrderBy: ReadonlyArray<OrderByItem> | undefined;
  readonly hiddenOrderProjection: ReadonlyArray<ProjectionItem>;
  readonly aggregateOrderBy: ReadonlyArray<OrderByItem> | undefined;
  readonly whereExpr: AnyExpression;
  readonly junctionJoins: ReadonlyArray<JoinAst>;
}): {
  readonly childRows: SelectAst;
  readonly childProjection: ReadonlyArray<ProjectionItem>;
  readonly documentAliases: ReadonlySet<string>;
  readonly rowsAlias: string;
  readonly aggregateOrderBy: ReadonlyArray<OrderByItem> | undefined;
} {
  const {
    contract,
    aggregates,
    scope,
    include,
    rowsAlias,
    childOrderBy,
    hiddenOrderProjection,
    aggregateOrderBy,
    whereExpr,
    junctionJoins,
  } = options;
  const childState = include.nested;
  const child = childState.tables.root;

  // Force-include every base/STI grandchild local column into the distinct
  // projection so the outer aggregates can join against the deduped rows.
  // MTI local columns are carried separately under internal table-qualified
  // aliases so they remain available for correlation without becoming visible.
  const grandchildJoinColumns = Array.from(
    new Set(
      childState.includes.flatMap((nested) =>
        nested.localVariantValue === undefined ? localColumnsForRowInclude(nested) : [],
      ),
    ),
  );
  const { selectedForQuery } = augmentSelectionForJoinColumns(
    childState.selectedFields,
    grandchildJoinColumns,
  );

  // INNER: per-column-distinct scalar select with force-included join
  // keys + hidden order-by projections. No nested aggregates yet — the
  // ROW_NUMBER-based dedup only sees scalar columns; pre-deduped rows
  // are the input to the outer wrap.
  //
  // We use `ROW_NUMBER() OVER (PARTITION BY <distinct cols> ORDER BY …)
  // = 1` rather than SQL `DISTINCT` because the latter dedupes by the
  // full projected row — and we force-include grandchild join keys
  // (e.g. `post.id` so the `comments` correlated subquery can correlate). With those
  // join keys in the projection, plain `DISTINCT` would never collapse
  // rows whose ids differ, making `.distinct('title')` a no-op. The
  // window-function form partitions strictly on the user's chosen
  // columns and is therefore correct regardless of what else lives in
  // the projection.
  const visiblePolyProjection = buildChildPolymorphismJoinsAndProjection(contract, include);
  const queryInclude: IncludeExpr = {
    ...include,
    nested: { ...childState, selectedFields: selectedForQuery },
  };
  const queryPolyProjection = buildChildPolymorphismJoinsAndProjection(contract, queryInclude);
  const innerScalarProjection = buildProjection(
    contract,
    addressedModel(
      contract,
      include.relatedNamespaceId,
      include.relatedModelName,
      include.nested.variantValue,
    ),
    child,
    queryPolyProjection.baseSelectedFields,
  );
  const innerMtiProjection = mergeProjectionByAlias(
    queryPolyProjection.projection,
    buildRequiredMtiJoinKeyProjection(contract, childState.tables, childState.includes),
  );
  let baseInner = SelectAst.from(child.tableSource(contract))
    .withProjection([
      ...innerScalarProjection,
      ...innerMtiProjection,
      ...queryPolyProjection.hiddenProjection,
      ...hiddenOrderProjection,
    ])
    .withWhere(whereExpr);
  const distinctExtraJoins = [...queryPolyProjection.joins, ...junctionJoins];
  if (distinctExtraJoins.length > 0) {
    baseInner = baseInner.withJoins(distinctExtraJoins);
  }

  // `childState.distinct` is non-empty by the `isDistinctNonLeaf` guard
  // at the only caller (`buildIncludeChildRowsSelect`); assert here so
  // the partition expression list below is well-typed without a cast.
  const distinctColumns = childState.distinct;
  if (distinctColumns === undefined || distinctColumns.length === 0) {
    throw new InvariantError(
      'buildDistinctNonLeafChildRowsSelect requires a non-empty `distinct` selection',
    );
  }
  const rankedAlias = scope.alias(`${include.relationName}__ranked`);
  let innerSelect = wrapWithRowNumberDedup({
    base: baseInner,
    distinctColumnRefs: distinctColumns.map((column) => child.column(column)),
    rankingOrderBy: childOrderBy ?? [],
    rankedAlias,
  });
  if (childOrderBy) {
    // Reapply user's orderBy on the deduped result so LIMIT/OFFSET are
    // deterministic. Reference the hidden-order alias columns the
    // wrapper forwarded under their original names from `rankedAlias`.
    innerSelect = innerSelect.withOrderBy(
      childOrderBy.map((item, index) =>
        item.withExpr(ColumnRef.of(rankedAlias, `${include.relationName}__order_${index}`)),
      ),
    );
  }
  if (childState.limit !== undefined) {
    innerSelect = innerSelect.withLimit(childState.limit);
  }
  if (childState.offset !== undefined) {
    innerSelect = innerSelect.withOffset(childState.offset);
  }

  const distinctAlias = scope.alias(`${include.relationName}__distinct`);

  // OUTER: user-visible scalar projection (using the original
  // `selectedFields`, which strips any force-included hidden columns) +
  // nested aggregates correlated against the distinct alias instead of
  // the underlying table.
  const outerScalarProjection = buildProjection(
    contract,
    addressedModel(
      contract,
      include.relatedNamespaceId,
      include.relatedModelName,
      include.nested.variantValue,
    ),
    child,
    visiblePolyProjection.baseSelectedFields,
    distinctAlias,
  );
  const outerNestedProjections = buildNestedIncludeProjections(
    contract,
    aggregates,
    scope,
    { tables: childState.tables, projectedThrough: distinctAlias },
    childState.includes,
  );

  // Forward the MTI variant columns the inner wrap carried under their
  // `variant_table__column` aliases onto the outer SELECT, now sourced
  // from the deduped distinct alias (their join is gone at this level).
  const outerPolyProjection = visiblePolyProjection.projection.map((proj) =>
    ProjectionItem.of(proj.alias, ColumnRef.of(distinctAlias, proj.alias), proj.codec),
  );
  const outerHiddenProjection = visiblePolyProjection.hiddenProjection.map((proj) =>
    ProjectionItem.of(proj.alias, ColumnRef.of(distinctAlias, proj.alias), proj.codec),
  );

  // Forward hidden order columns from the inner distinct subquery to the
  // outer SELECT so `aggregateOrderBy` (which still references `rowsAlias`)
  // can resolve them when the outer wrap materialises `(childRows) AS rowsAlias`.
  const outerHiddenOrderProjection = hiddenOrderProjection.map((proj) =>
    ProjectionItem.of(proj.alias, ColumnRef.of(distinctAlias, proj.alias), proj.codec),
  );

  const childProjection: ReadonlyArray<ProjectionItem> = [
    ...outerScalarProjection,
    ...outerPolyProjection,
    ...outerHiddenProjection,
    ...outerNestedProjections,
  ];

  const childRows = SelectAst.from(
    DerivedTableSource.as(distinctAlias, innerSelect),
  ).withProjection([...childProjection, ...outerHiddenOrderProjection]);

  return {
    childRows,
    childProjection,
    documentAliases: documentAliasesOf(outerNestedProjections),
    rowsAlias,
    aggregateOrderBy,
  };
}

/**
 * The aggregate of a scalar include, after the checks its `distinctOn` needs. The reducer's result is a value in its own right, so it enters the result under the codec the target declares for it (without which a count past 2^53 would arrive as a rounded JSON number) and through whatever expression that target wants built for it.
 */
function scalarAggregateOf(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  include: IncludeExpr,
  scalar: IncludeScalar<unknown>,
) {
  const { state } = scalar;
  if (state.distinctOn !== undefined && state.distinctOn.length > 0) {
    assertDistinctOnCapability(contract, 'distinctOn');
    assertDistinctOnCompatibleOrder(state.orderBy, state.distinctOn.length);
  }
  return resolveAggregate({
    aggregates,
    contract,
    namespaceId: include.relatedNamespaceId,
    tableName: include.relatedTableName,
    fn: scalar.fn,
    column: scalar.column,
  });
}

/** The statement of a scalar include read one query per relation: the aggregate of each parent's rows, grouped by the parent key. */
function relatedScalarSelect(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  include: IncludeExpr,
  scalar: IncludeScalar<unknown>,
): SelectAst {
  const {
    codec: resultCodec,
    input: inputCodec,
    lower: resultLowering,
  } = scalarAggregateOf(contract, aggregates, include, scalar);
  const state = scalar.state;
  const child = state.tables.root;
  const rows = buildIncludeChildRowsSelect(
    contract,
    aggregates,
    scope,
    parent,
    {
      ...include,
      nested: {
        ...state,
        selectedFields: scalar.column === undefined ? [] : [scalar.column],
        includes: [],
      },
      scalar: undefined,
      combine: undefined,
    },
    'parentJoin',
  );
  const { parentKey } = rows;
  if (!pagesOrRemovesDuplicates(state)) {
    const aggregate = buildIncludeAggregateExpr(
      scalar,
      scalar.column === undefined ? undefined : child.column(scalar.column),
      resultLowering,
      inputCodec,
    );
    return rows.childRows
      .withProjection([
        ...parentKey,
        ProjectionItem.of(RELATED_AGGREGATE_ALIAS, aggregate, resultCodec),
      ])
      .withGroupBy(parentKey.map((key) => key.expr))
      .withOrderBy([]);
  }
  const scalarAlias = scope.alias(`${include.relationName}__scalar`);
  const groupKeys = parentKey.map((key) =>
    ProjectionItem.of(key.alias, ColumnRef.of(scalarAlias, key.alias), key.codec),
  );
  const aggregate = buildIncludeAggregateExpr(
    scalar,
    scalar.column === undefined ? undefined : ColumnRef.of(scalarAlias, scalar.column),
    resultLowering,
    inputCodec,
  );
  return SelectAst.from(
    DerivedTableSource.as(
      scalarAlias,
      withoutOrderUnlessDistinctOn(pagePerParent(scope, rows, state), state),
    ),
  )
    .withProjection([
      ...groupKeys,
      ProjectionItem.of(RELATED_AGGREGATE_ALIAS, aggregate, resultCodec),
    ])
    .withGroupBy(groupKeys.map((key) => key.expr));
}

/**
 * Build the inner SELECT for a scalar include reducer (any operation the aggregate registry
 * contributes).
 *
 * Emits one row containing `json_build_object('value', AGG(...))`
 * over the child relation correlated to the parent via the FK. The
 * JSON wrap lets the value flow through the existing include-payload
 * decoder unchanged (it JSON.parses the column and the scalar branch
 * pulls `.value` out).
 *
 * The refine state's pipeline composes through to the aggregate's
 * input set: `where` / `orderBy` / `limit` / `offset` / `distinct` shape
 * the rows the aggregate sees, matching the natural compositional
 * semantic of
 *
 *   `db.User.include('posts', p => p.where(W).limit(N).count())  // ≤ N`
 *
 * When `limit` / `offset` / `distinct` is set, the aggregate's input
 * cannot just be the bare correlated table — a top-level `LIMIT` on
 * the aggregating SELECT only trims the (already one-row) output, not
 * the rows being aggregated. We therefore wrap the source in a
 * derived SELECT that materialises the shaped row set, then
 * aggregate over that. `orderBy` alone (no `limit` / `offset` /
 * `distinct`) is dropped at the SQL level since reordering does not
 * change which rows are aggregated.
 */
function buildIncludeChildScalarSelect(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  include: IncludeExpr,
  scalar: IncludeScalar<unknown>,
): SelectAst {
  const {
    codec: resultCodec,
    input: inputCodec,
    lower: resultLowering,
  } = scalarAggregateOf(contract, aggregates, include, scalar);
  const state = scalar.state;
  const child = state.tables.root;
  const parentLocalRefs = resolveParentLocalRefs(
    parent,
    include,
    localColumnsForRowInclude(include),
  );
  const childWhere = buildStateWhere(contract, state);

  let whereExpr: AnyExpression;
  let junctionJoins: JoinAst[] = [];

  if (include.through !== undefined) {
    const artifacts = buildManyToManyJunctionArtifacts(
      contract,
      parentLocalRefs,
      child,
      requireJunction(include),
      include.through,
    );
    whereExpr = childWhere ? AndExpr.of([artifacts.whereExpr, childWhere]) : artifacts.whereExpr;
    junctionJoins = [artifacts.junctionJoin];
  } else {
    const joinExpr = buildIncludeJoinExpr(include, child, parentLocalRefs);
    whereExpr = childWhere ? AndExpr.of([joinExpr, childWhere]) : joinExpr;
  }

  const hasPagination = state.limit !== undefined || state.offset !== undefined;
  const hasDistinct =
    (state.distinct !== undefined && state.distinct.length > 0) ||
    (state.distinctOn !== undefined && state.distinctOn.length > 0);
  const needsInnerScoping = hasPagination || hasDistinct;

  if (!needsInnerScoping) {
    const aggregateExpr = buildIncludeAggregateExpr(
      scalar,
      scalar.column === undefined ? undefined : child.column(scalar.column),
      resultLowering,
      inputCodec,
    );
    const jsonObjectExpr = JsonObjectExpr.fromEntries([
      JsonObjectExpr.entry('value', jsonEntryProjection(aggregateExpr, { codec: resultCodec })),
    ]);
    let select = SelectAst.from(child.tableSource(contract))
      .withProjection([ProjectionItem.of(include.relationName, jsonObjectExpr)])
      .withWhere(whereExpr);
    if (junctionJoins.length > 0) {
      select = select.withJoins(junctionJoins);
    }
    return select;
  }

  // Inner SELECT: materialise the shaped row set. Project only what
  // the outer aggregate needs (the aggregate's column, or a constant
  // for COUNT). ORDER BY columns are accessible via the FROM scope
  // and don't need to be in the projection. Distinct columns are
  // accessible to ROW_NUMBER OVER PARTITION BY the same way.
  //
  // Exception: when `state.distinct` (Prisma-style ROW_NUMBER dedup)
  // is combined with `orderBy`, we must reapply the ordering on the
  // wrapped (post-dedup) result so subsequent LIMIT / OFFSET slices
  // the ordered deduped rows. Postgres has no contract that rows
  // exit the `WHERE rn=1` wrap in any particular order. To do that
  // we carry hidden order columns through the wrap and re-reference
  // them on the wrapped alias — mirrors the row-include lowering in
  // `buildIncludeChildRowsSelect`'s distinct branch.
  const innerAlias = scope.alias(`${include.relationName}__scalar`);
  const needsHiddenOrderProjection =
    state.distinct !== undefined &&
    state.distinct.length > 0 &&
    state.orderBy !== undefined &&
    state.orderBy.length > 0;
  const hiddenOrderProjection: ReadonlyArray<ProjectionItem> = needsHiddenOrderProjection
    ? state.orderBy.map((item, index) =>
        ProjectionItem.of(`${include.relationName}__order_${index}`, item.expr),
      )
    : [];
  const innerProjection: ProjectionItem[] = [
    ...(scalar.column !== undefined
      ? [ProjectionItem.of(scalar.column, child.column(scalar.column))]
      : [ProjectionItem.of('__row', LiteralExpr.of(1))]),
    ...hiddenOrderProjection,
  ];

  let inner = SelectAst.from(child.tableSource(contract))
    .withProjection(innerProjection)
    .withWhere(whereExpr);
  if (junctionJoins.length > 0) {
    inner = inner.withJoins(junctionJoins);
  }

  if (state.distinctOn !== undefined && state.distinctOn.length > 0) {
    inner = inner.withDistinctOn(state.distinctOn.map((column) => child.column(column)));
    if (state.orderBy !== undefined && state.orderBy.length > 0) {
      inner = inner.withOrderBy(state.orderBy);
    }
  } else if (state.distinct !== undefined && state.distinct.length > 0) {
    // Prisma-style `.distinct(cols)`: ROW_NUMBER dedup, mirroring
    // `buildIncludeChildRowsSelect`'s distinct lowering. The ranking
    // orderBy feeds the OVER clause so dedup picks the right
    // representative; the reapplied orderBy below sequences the
    // surviving rows for LIMIT / OFFSET.
    const rankedAlias = scope.alias(`${include.relationName}__scalar_distinct`);
    inner = wrapWithRowNumberDedup({
      base: inner,
      distinctColumnRefs: state.distinct.map((column) => child.column(column)),
      rankingOrderBy: state.orderBy ?? [],
      rankedAlias,
    });
    if (state.orderBy !== undefined && state.orderBy.length > 0) {
      inner = inner.withOrderBy(
        state.orderBy.map((item, index) =>
          item.withExpr(ColumnRef.of(rankedAlias, `${include.relationName}__order_${index}`)),
        ),
      );
    }
  } else if (state.orderBy !== undefined && state.orderBy.length > 0) {
    inner = inner.withOrderBy(state.orderBy);
  }

  if (state.limit !== undefined) {
    inner = inner.withLimit(state.limit);
  }
  if (state.offset !== undefined) {
    inner = inner.withOffset(state.offset);
  }

  // Outer aggregating SELECT over the shaped inner row set.
  const outerAggregateExpr = buildIncludeAggregateExpr(
    scalar,
    scalar.column === undefined ? undefined : ColumnRef.of(innerAlias, scalar.column),
    resultLowering,
    inputCodec,
  );
  const outerJsonObjectExpr = JsonObjectExpr.fromEntries([
    JsonObjectExpr.entry('value', jsonEntryProjection(outerAggregateExpr, { codec: resultCodec })),
  ]);

  return SelectAst.from(DerivedTableSource.as(innerAlias, inner)).withProjection([
    ProjectionItem.of(include.relationName, outerJsonObjectExpr),
  ]);
}

function buildIncludeAggregateExpr(
  scalar: IncludeScalar<unknown>,
  expr: ColumnRef | undefined,
  lower: SqlAggregateLowering | undefined,
  inputCodec: CodecRef | undefined,
): AnyExpression {
  // A call without a column has no value to carry a codec, so the lowering is
  // told as much rather than told nothing. Whether the operation answers such
  // a call at all was the descriptor's to declare — resolution already failed
  // any pair the target does not answer.
  if (lower !== undefined) return lower({ expr, inputCodec });
  return plainAggregateExpr(scalar.fn, expr);
}

/**
 * Build the inner SELECT for a `combine({ a, b, ... })` include.
 *
 * Each branch produces a self-contained SELECT projecting one row
 * with one column aliased to the relation name. The branches are
 * stitched together as cross-joined derived tables (FROM <first>
 * INNER JOIN <second> ON TRUE ...), and the outer projection packs
 * them into a single `json_build_object` keyed by branch name. The
 * resulting subquery emits exactly one row per parent row containing
 * the combined JSON — embedded as a correlated subquery in the outer
 * projection.
 *
 * Row branches reuse the standalone row-include builder; scalar
 * branches reuse `buildIncludeChildScalarSelect` — the `{value: ...}`
 * envelope survives into the combined JSON and the decoder unwraps
 * it per scalar branch. Distinct/limit/offset semantics inside a row
 * branch fan out naturally because the row builder is invoked with
 * a synthetic IncludeExpr whose `nested` is the branch's state.
 */
function buildIncludeChildCombineSelect(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  include: IncludeExpr,
  branches: Readonly<Record<string, IncludeCombineBranch>>,
): SelectAst {
  const branchEntries = combineBranchEntries(branches);
  if (branchEntries.length === 0) {
    throw ormError(
      'ORM.INCLUDE_INVALID',
      `combine() include "${include.relationName}" has no branches`,
      {
        meta: { relation: include.relationName },
      },
    );
  }

  const compiledBranches = branchEntries.map(([name, branch]) => ({
    name,
    alias: scope.alias(`${include.relationName}__combine__${name}`),
    select: buildIncludeChildCombineBranchSelect(
      contract,
      aggregates,
      scope,
      parent,
      include,
      branch,
    ),
  }));

  const jsonObjectExpr = JsonObjectExpr.fromEntries(
    compiledBranches.map((branch) =>
      JsonObjectExpr.entry(
        branch.name,
        jsonEntryProjection(ColumnRef.of(branch.alias, include.relationName), { document: true }),
      ),
    ),
  );

  const [firstBranch, ...restBranches] = compiledBranches;
  if (!firstBranch) {
    // Unreachable given the empty-branches guard above; keeps the
    // type-narrowing honest for the destructuring read below.
    throw new InvariantError(`combine() include "${include.relationName}" has no branches`);
  }

  const joins = restBranches.map((branch) =>
    JoinAst.inner(DerivedTableSource.as(branch.alias, branch.select), AndExpr.true(), false),
  );

  return SelectAst.from(DerivedTableSource.as(firstBranch.alias, firstBranch.select))
    .withProjection([ProjectionItem.of(include.relationName, jsonObjectExpr)])
    .withJoins(joins);
}

/**
 * Compile one branch of a `combine({ ... })` into a SelectAst that
 * projects exactly one row with one column aliased to the parent
 * relation name. Dispatches to the standalone scalar / row builders
 * with the branch's state spliced into a synthetic IncludeExpr.
 */
function buildIncludeChildCombineBranchSelect(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  include: IncludeExpr,
  branch: IncludeRowsBranch | IncludeScalarBranch,
): SelectAst {
  if (branch.kind === 'scalar') {
    return buildIncludeChildScalarSelect(
      contract,
      aggregates,
      scope,
      parent,
      include,
      branch.selector,
    );
  }
  // Row branch: synthesize an IncludeExpr whose `nested` is the
  // branch's state, then build the standard row-aggregate inner shape.
  const syntheticInclude: IncludeExpr = {
    ...include,
    nested: branch.state,
    scalar: undefined,
    combine: undefined,
  };
  return buildIncludeChildRowsAggregateSelect(
    contract,
    aggregates,
    scope,
    parent,
    syntheticInclude,
  );
}

/**
 * Internal helper: build the inner aggregate SELECT that `json_agg`s
 * child rows into a single JSON-array column aliased to the relation
 * name. Used by both the standalone row correlated-subquery path and
 * by combine's row branches.
 */
function buildIncludeChildRowsAggregateSelect(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  include: IncludeExpr,
): SelectAst {
  const { childRows, childProjection, documentAliases, rowsAlias, aggregateOrderBy } =
    buildIncludeChildRowsSelect(contract, aggregates, scope, parent, include, 'outerReference');
  const jsonObjectExpr = JsonObjectExpr.fromEntries(
    childProjection.map((item) =>
      JsonObjectExpr.entry(
        item.alias,
        jsonEntryProjection(ColumnRef.of(rowsAlias, item.alias), {
          codec: item.codec,
          document: documentAliases.has(item.alias),
        }),
      ),
    ),
  );
  return SelectAst.from(DerivedTableSource.as(rowsAlias, childRows)).withProjection([
    ProjectionItem.of(
      include.relationName,
      JsonArrayAggExpr.of(
        jsonEntryProjection(jsonObjectExpr, { document: true }),
        'emptyArray',
        aggregateOrderBy,
      ),
    ),
  ]);
}

function buildCorrelatedIncludeProjection(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  scope: TableScope,
  parent: IncludeParent,
  include: IncludeExpr,
): {
  readonly projection: ProjectionItem;
} {
  if (include.scalar) {
    const scalarSelect = buildIncludeChildScalarSelect(
      contract,
      aggregates,
      scope,
      parent,
      include,
      include.scalar,
    );
    return {
      projection: ProjectionItem.of(include.relationName, SubqueryExpr.of(scalarSelect)),
    };
  }

  if (include.combine) {
    const combineSelect = buildIncludeChildCombineSelect(
      contract,
      aggregates,
      scope,
      parent,
      include,
      include.combine,
    );
    return {
      projection: ProjectionItem.of(include.relationName, SubqueryExpr.of(combineSelect)),
    };
  }

  const aggregateQuery = buildIncludeChildRowsAggregateSelect(
    contract,
    aggregates,
    scope,
    parent,
    include,
  );
  return {
    projection: ProjectionItem.of(include.relationName, SubqueryExpr.of(aggregateQuery)),
  };
}

function buildSelectAst(
  contract: Contract<SqlStorage>,
  modelName: string,
  state: CollectionState,
  options: {
    readonly joins?: ReadonlyArray<JoinAst>;
    readonly includeProjection?: ReadonlyArray<ProjectionItem>;
    /** The polymorphism projection (`buildRootPolymorphism`), kept separate so the `distinctOn` derived table can forward and re-bind it. */
    readonly polymorphismProjection?: ReadonlyArray<ProjectionItem>;
    /**
     * Columns forced into the `distinctOn` dedup query only, never projected
     * outside it: the variant join keys its include correlations reference.
     * The callers compute these from the read's actual includes — the state
     * this builder sees carries none.
     */
    readonly distinctOnHiddenProjection?: ReadonlyArray<ProjectionItem>;
    readonly where?: AnyExpression;
    /** Whether the read carries `include` subqueries in its select list. */
    readonly hasIncludes?: boolean;
  },
): SelectAst {
  const { root } = state.tables;
  const { namespaceId, tableName } = root.storage;
  if (state.distinctOn !== undefined && state.distinctOn.length > 0) {
    assertDistinctOnCapability(contract, 'distinctOn');
    assertDistinctOnCompatibleOrder(state.orderBy, state.distinctOn.length);
  }
  const addressed = addressedModel(contract, namespaceId, modelName, state.variantValue);
  const scalarProjection = buildProjection(contract, addressed, root, state.selectedFields);
  const polyProjection = options.polymorphismProjection ?? [];
  const where = options.where ?? buildStateWhere(contract, state);

  // `buildDedupedTableSource` wraps for `.distinct(cols)`, aliased back to the root alias.
  const modelColumns = getColumnsReadOnTable(contract, ...addressed, tableName, namespaceId);
  const modelColumnsProjection = modelColumns.map((column) =>
    ProjectionItem.of(column, root.column(column)),
  );
  const { source: dedupedSource, where: effectiveWhere } = buildDedupedTableSource(
    contract,
    state,
    where,
    modelColumnsProjection,
  );
  // With includes, `distinctOn` dedupes in a derived table instead, so the
  // include subqueries in the select list run once per kept row. The dedup
  // query inherits the polymorphism joins, so it must forward the values the
  // outer query still reads through them: the variant columns under their
  // table-qualified labels, plus the variant join keys the variant-owned
  // include correlations reference.
  const distinctOnSource =
    options.hasIncludes === true
      ? buildDistinctOnTableSource(
          state,
          dedupedSource,
          effectiveWhere,
          mergeProjectionByAlias(modelColumnsProjection, [
            ...polyProjection,
            ...(options.distinctOnHiddenProjection ?? []),
          ]),
          options.joins,
        )
      : undefined;
  const fromSource = distinctOnSource ?? dedupedSource;

  // Inside the `distinctOn` derived table the variant joins are gone, so the
  // polymorphism projection is read back through the root alias (which now
  // denotes the deduped rows) instead of the variant table aliases.
  const outerPolyProjection =
    distinctOnSource === undefined
      ? polyProjection
      : polyProjection.map((item) =>
          ProjectionItem.of(item.alias, ColumnRef.of(root.alias, item.alias), item.codec),
        );
  let ast = SelectAst.from(fromSource).withProjection([
    ...scalarProjection,
    ...outerPolyProjection,
    ...(options.includeProjection ?? []),
  ]);
  if (distinctOnSource === undefined && effectiveWhere) {
    ast = ast.withWhere(effectiveWhere);
  }
  if (state.orderBy) {
    ast = ast.withOrderBy(state.orderBy);
  }
  if (state.selectedFields === undefined) {
    ast = ast.withSelectAllIntent({ table: tableName });
  }
  if (distinctOnSource === undefined && state.distinctOn && state.distinctOn.length > 0) {
    ast = ast.withDistinctOn(state.distinctOn.map((column) => root.column(column)));
  }
  // `state.distinct` is handled via the `usesRowNumberDistinct` wrap
  // above; we do not apply SQL `DISTINCT` here.
  if (state.limit !== undefined) {
    ast = ast.withLimit(state.limit);
  }
  if (state.offset !== undefined) {
    ast = ast.withOffset(state.offset);
  }
  if (distinctOnSource === undefined && options.joins && options.joins.length > 0) {
    ast = ast.withJoins(options.joins);
  }
  if (state.locking !== undefined) {
    ast = ast.withLocking(state.locking);
  }

  return ast;
}

/**
 * The FROM source for a `distinctOn` read that carries include subqueries:
 * Postgres computes the select list before the sort and the DISTINCT ON step
 * when the statement has no LIMIT, so each include subquery would run for
 * every candidate row and all but one row per group would then be thrown
 * away. `SELECT DISTINCT ON` in a derived table aliased back to the root
 * alias keeps the includes outside the dedup, so they run once per kept row —
 * the same shape `distinct()` gets from `buildDedupedTableSource`.
 */
function buildDistinctOnTableSource(
  state: CollectionState,
  fromSource: TableSource | DerivedTableSource,
  where: AnyExpression | undefined,
  projection: ReadonlyArray<ProjectionItem>,
  joins: ReadonlyArray<JoinAst> | undefined,
): DerivedTableSource | undefined {
  if (state.distinctOn === undefined || state.distinctOn.length === 0) {
    return undefined;
  }
  const { root } = state.tables;
  let inner = SelectAst.from(fromSource)
    .withProjection(projection)
    .withDistinctOn(state.distinctOn.map((column) => root.column(column)));
  if (where !== undefined) {
    inner = inner.withWhere(where);
  }
  if (joins !== undefined && joins.length > 0) {
    inner = inner.withJoins(joins);
  }
  if (state.orderBy !== undefined && state.orderBy.length > 0) {
    inner = inner.withOrderBy(state.orderBy);
  }
  return DerivedTableSource.as(root.alias, inner);
}

function buildRootPolymorphism(
  contract: Contract<SqlStorage>,
  state: CollectionState,
  modelName: string,
): {
  readonly projectionState: CollectionState;
  readonly joins: ReadonlyArray<JoinAst>;
  readonly projection: ReadonlyArray<ProjectionItem>;
} {
  const { root } = state.tables;
  const { namespaceId } = root.storage;
  const polyInfo = resolvePolymorphismInfo(contract, namespaceId, modelName);
  if (!polyInfo) {
    return { projectionState: state, joins: [], projection: [] };
  }
  const selection = resolvePolymorphicProjectionSelection(
    contract,
    namespaceId,
    modelName,
    polyInfo,
    state,
  );
  const mtiArtifacts =
    polyInfo.mtiVariants.length > 0
      ? buildMtiJoins(
          contract,
          state.tables,
          polyInfo,
          state.variantValue,
          selection.selectedMtiColumnsByVariant,
        )
      : undefined;
  return {
    projectionState: { ...state, selectedFields: selection.baseSelectedFields },
    joins: mtiArtifacts?.joins ?? [],
    projection: [
      ...(mtiArtifacts?.projection ?? []),
      ...buildHiddenDiscriminatorProjection(
        contract,
        root,
        polyInfo,
        selection.needsHiddenDiscriminator,
      ),
    ],
  };
}

export function collectionSelectAst(
  contract: Contract<SqlStorage>,
  modelName: string,
  state: CollectionState,
): SelectAst {
  assertLockCompatible(state);
  if (state.distinctOn !== undefined && state.distinctOn.length > 0) {
    assertDistinctOnCapability(contract, 'distinctOn');
  }

  const polymorphism = buildRootPolymorphism(contract, state, modelName);
  return buildSelectAst(
    contract,
    modelName,
    { ...polymorphism.projectionState, includes: [] },
    { joins: polymorphism.joins, polymorphismProjection: polymorphism.projection },
  );
}

export function compileSelect(
  contract: Contract<SqlStorage>,
  modelName: string,
  state: CollectionState,
): SqlQueryPlan<Record<string, unknown>> {
  const ast = collectionSelectAst(contract, modelName, state);
  const { params } = deriveParamsFromAst(ast);
  return buildOrmQueryPlan(contract, ast, params);
}

export function collectionSelectWithIncludesAst(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  modelName: string,
  state: CollectionState,
): SelectAst {
  assertLockCompatible(state);
  const topLevelWhere = buildStateWhere(contract, state);
  const polymorphism = buildRootPolymorphism(contract, state, modelName);
  const includeProjection: ProjectionItem[] = [];

  // When `distinctOn` dedupes in a derived table, the polymorphism joins
  // stay inside it, so the include subqueries must correlate against the
  // derived table aliased back to the root alias — including the
  // variant-owned correlations, which read the forwarded variant join-key
  // columns through their table-qualified labels.
  const dedupesDistinctOnInDerivedTable =
    state.includes.length > 0 && state.distinctOn !== undefined && state.distinctOn.length > 0;
  const scope = state.tables.scope.copy();
  const parent: IncludeParent = dedupesDistinctOnInDerivedTable
    ? { tables: state.tables, projectedThrough: state.tables.root.alias }
    : { tables: state.tables };
  for (const include of state.includes) {
    const artifact = buildCorrelatedIncludeProjection(contract, aggregates, scope, parent, include);
    includeProjection.push(artifact.projection);
  }

  return buildSelectAst(
    contract,
    modelName,
    { ...polymorphism.projectionState, includes: [] },
    {
      joins: polymorphism.joins,
      polymorphismProjection: polymorphism.projection,
      includeProjection,
      distinctOnHiddenProjection: buildRequiredMtiJoinKeyProjection(
        contract,
        state.tables,
        state.includes,
      ),
      hasIncludes: state.includes.length > 0,
      ...ifDefined('where', topLevelWhere),
    },
  );
}

export function compileSelectWithIncludes(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  modelName: string,
  state: CollectionState,
): SqlQueryPlan<Record<string, unknown>> {
  const ast = collectionSelectWithIncludesAst(contract, aggregates, modelName, state);
  const { params } = deriveParamsFromAst(ast);
  return buildOrmQueryPlan(contract, ast, params);
}

export interface RelatedRowsSelect {
  readonly ast: SelectAst;
  readonly parentKey: readonly string[];
}

export const RELATED_AGGREGATE_ALIAS = '__prisma_aggregate';

export function relatedRowsSelect(
  contract: Contract<SqlStorage>,
  aggregates: SqlAggregateDescriptorRegistry,
  parentTables: CollectionTables,
  include: IncludeExpr,
): RelatedRowsSelect {
  if (include.combine !== undefined) {
    throw new InvariantError(
      `Include '${include.relationName}' is a combine(); each of its branches is read by a statement of its own`,
    );
  }
  const scope = include.nested.tables.scope.copy();
  const parent: IncludeParent = { tables: parentTables };
  const ast =
    include.scalar === undefined
      ? pagePerParent(
          scope,
          buildIncludeChildRowsSelect(contract, aggregates, scope, parent, include, 'parentJoin'),
          include.nested,
        )
      : relatedScalarSelect(contract, aggregates, scope, parent, include, include.scalar);
  return {
    ast,
    parentKey: parentKeyOf(contract, parentTables.root).map((key) => key.alias),
  };
}
