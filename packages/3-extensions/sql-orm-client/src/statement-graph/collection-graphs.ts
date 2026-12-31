import type { Contract } from '@internal/contract/types';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import type { SqlStorage, StorageColumn } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  CastExpr,
  ColumnRef,
  DerivedTableSource,
  ExistsExpr,
  LiteralExpr,
  LockingClause,
  opaqueSql,
  ParamRef,
  ProjectionItem,
  RawExpr,
  renderOpaqueSql,
  SelectAst,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { checkLimitOffset } from '@internal/sql-relational-core/family-wiring';
import { booleanCodecIdOf } from '@internal/sql-relational-core/functions';
import { interactiveTransactionsAvailable } from '@internal/sql-runtime';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import {
  addressedName,
  hasContractCapability,
  isAutoIncrementColumn,
  resolveConflictTargetWhere,
  resolvePolymorphismInfo,
  resolvePrimaryKeyColumns,
  resolveRowIdentityColumns,
  type UniqueStructure,
  uniqueStructuresOf,
} from '../collection-contract';
import type { DescribeCollectionRowsOptions } from '../collection-dispatch';
import { requireVariantTable } from '../collection-tables';
import { loadsIncludesPerRelation } from '../include-strategy';
import {
  countMutationWhere,
  type InsertConflictSkip,
  projectTableColumn,
  projectTableColumns,
  returningProjection,
  updateAssignments,
  upsertAst,
} from '../mutation-statements';
import { ormError } from '../orm-errors';
import { variantReturning } from '../query-plan-source';
import {
  type ParsedMutationInput,
  type ParsedRelationMutation,
  partitionByOwnership,
} from '../relation-mutations';
import { storageTableForContract, tableSourceForContract } from '../storage-resolution';
import type { AliasedTable } from '../table-scope';
import { type CollectionState, emptyState } from '../types';
import { hasCallerCondition } from '../write-guards';
import { rowIdentity, type WrittenRowOwner } from '../written-keys';
import { requireRowsThatCanConflict } from './conflict-keys';
import { CrossJoin } from './cross-join';
import { DeletedRows } from './deleted-rows';
import type { ColumnMapping, NodeId } from './edge';
import { ExistingRowCheck } from './existing-row-check';
import { FilterData, keyCondition } from './filter-data';
import { Find } from './find';
import { Graph } from './graph';
import { addIncludeNodes, identityMissing } from './include-nodes';
import { Insert } from './insert';
import {
  allColumns,
  type Builder,
  deleteRows,
  deleteRowsReturning,
  findRows,
  insertRows,
  type KeyFilter,
  type KeyFilters,
  type Model,
  type Returns,
  readBack,
  type Shape,
  selectAstOf,
  updateRows,
} from './model-statements';
import {
  addAfterWrite,
  addBeforeWrite,
  addCreateWithRelations,
  addVariantCreates,
  type BeforeWrite,
  noKeysFromParent,
  type ParentRow,
  rejectForeignKeyWithRelationMutation,
  type VariantInserts,
} from './nested-mutations';
import { PayloadData } from './payload-data';
import { Rows } from './rows';
import {
  columnsReturnedByDelete,
  skipsLookupOfUpdateAll,
  skipsLookupOfUpdateFirst,
} from './skipped-steps';
import {
  createRowOf,
  createRowsOf,
  hasUpdateDefault,
  mappedUpdateRow,
  modelOf,
  type OwnTableVariant,
  onTable,
  ownTableOf,
  ownTableVariantOf,
  rowDefaults,
  type UpdateValues,
  updatesNothing,
  updateValuesOf,
  variantCreateRowOf,
  variantModelOf,
} from './storage-rows';
import { UnionAll } from './union-all';
import { pinsUniqueKey } from './unique-condition';
import { WholeRows } from './whole-rows';
import {
  type CheckedVariant,
  type CheckRefusals,
  filterRefusals,
  returningMissing,
  variantRefusals,
  WrittenRowCheck,
} from './written-row-check';

export function updateAllGraph(
  collection: DescribeCollectionRowsOptions,
  set: UpdateValues,
  returns: Returns,
): Graph {
  const { context, state } = collection;
  const b = builderOf(collection);
  if (updatesNothing(set)) {
    b.graph.setResult(
      withIncludeNodes(b, collection, findRows(b, selectRowsAst(collection, state), noInputs)),
    );
    return b.graph;
  }
  if (returns === 'rows') {
    requireIdentityColumnsForIncludes(collection);
  }
  const where = whereOf(collection);
  const readsKeys =
    returns === 'rows' &&
    identityColumnsOf(collection).length > 0 &&
    set.variantTable === undefined &&
    !skipsLookupOfUpdateAll(context.contract);
  const keys = readsKeys
    ? [
        {
          from: findRows(
            b,
            SelectAst.from(state.tables.root.tableSource(context.contract))
              .withProjection(identityProjection(collection))
              .withWhere(where),
            noInputs,
          ),
          columns: sameRowColumns(collection),
        },
      ]
    : [];
  b.graph.setResult(addUpdateAll(b, collection, set, { filters: keys, links: [] }, returns, where));
  return b.graph;
}

export function addUpdateAll(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  set: UpdateValues,
  { filters, links }: KeyFilters,
  returns: Returns,
  where: AnyExpression | undefined,
): NodeId {
  const owner = { operation: 'updateAll', modelName: nameOf(collection) };
  if (set.variantTable === undefined) {
    return updateRows(b, modelOf(collection), set.base, {
      where,
      filters,
      links,
      payloads: [],
      owner,
      returns,
      shape: shapeOf(collection),
      afterWrite: undefined,
    });
  }
  requireIdentityColumns(collection, 'updateAll()');
  const lock = lockOfFind(collection);
  const select = SelectAst.from(collection.state.tables.root.tableSource(b.context.contract))
    .withProjection(identityProjection(collection))
    .withWhere(where);
  const find = findRows(b, lock === undefined ? select : select.withLocking(lock), {
    filter: filters.map(({ from, columns }) => new FilterData(from, columns)),
    requires: [],
    links,
  });
  return updateBothTables(b, collection, { ...set, variantTable: set.variantTable }, find, {
    where,
    keyFilters: { filters, links },
    returns,
    owner,
  });
}

/**
 * The row lock the find of an update that writes a variant's own table takes, so that the rows it writes are the rows it found, as the single `UPDATE` of a variant that shares the base table re-checks its filter on the rows it locks. `undefined` where the contract cannot lock, or where the find's statement cannot carry a lock because of `distinct` or `distinctOn`; there the base `UPDATE` keeps the filter and the variant's own table is written by the keys the base `UPDATE` returned.
 */
function lockOfFind(
  collection: DescribeCollectionRowsOptions,
): readonly LockingClause[] | undefined {
  const { context, state } = collection;
  if (
    !hasContractCapability(context.contract, 'db.forUpdate') ||
    (state.distinct?.length ?? 0) > 0 ||
    (state.distinctOn?.length ?? 0) > 0
  ) {
    return undefined;
  }
  return [LockingClause.of('forUpdate', { of: [state.tables.root.alias] })];
}

/**
 * The keys a write to a variant's own table follows when no base `UPDATE` checks the filter again: the keys `found` read, found again with the filter and locked, unless `found` locked them already or the contract cannot lock. The second find has no `distinct`, so it can carry the lock the first could not.
 */
function lockedKeys(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  found: NodeId,
  where: AnyExpression | undefined,
): NodeId {
  const { context, state } = collection;
  if (
    lockOfFind(collection) !== undefined ||
    !hasContractCapability(context.contract, 'db.forUpdate')
  ) {
    return found;
  }
  const { root } = state.tables;
  return findRows(
    b,
    SelectAst.from(root.tableSource(context.contract))
      .withProjection(identityProjection(collection))
      .withWhere(where)
      .withLocking([LockingClause.of('forUpdate', { of: [root.alias] })]),
    {
      filter: [new FilterData(found, sameRowColumns(collection))],
      requires: [],
    },
  );
}

function addVariantTableUpdate(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  values: Readonly<Record<string, unknown>>,
  variantTable: AliasedTable,
  found: NodeId,
  owner: WrittenRowOwner,
  payloads: readonly KeyFilter[] = [],
): NodeId {
  const model = modelOf(collection);
  return updateRows(b, onTable(model, variantTable), values, {
    where: undefined,
    filters: [
      {
        from: found,
        columns: sameRowColumns(collection).map(([source]) => [
          source,
          projectTableColumn(b.context.contract, variantTable, source.alias),
        ]),
      },
    ],
    links: [],
    payloads,
    owner,
    returns: 'count',
    shape: allColumns,
    afterWrite: undefined,
  });
}

/**
 * Updates the rows `found` holds the keys of, in the base table and in the own table of the variant the collection is narrowed to, and reads them back. The base `UPDATE` keeps `where`; the variant's own table, joined to the base table by its key, is written by the keys the base `UPDATE` returned, or, when only the variant's table changes, by the keys of `lockedKeys`.
 */
function updateBothTables(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  set: UpdateValues & { readonly variantTable: AliasedTable },
  found: NodeId,
  {
    where,
    keyFilters,
    returns,
    owner,
  }: {
    readonly where: AnyExpression | undefined;
    readonly keyFilters: KeyFilters;
    readonly returns: Returns;
    readonly owner: WrittenRowOwner;
  },
): NodeId {
  const model = modelOf(collection);
  const base =
    Object.keys(set.base).length === 0
      ? undefined
      : updateRows(b, model, set.base, {
          where,
          filters: [{ from: found, columns: sameRowColumns(collection) }, ...keyFilters.filters],
          links: keyFilters.links,
          payloads: [],
          owner,
          returns: 'count',
          shape: allColumns,
          afterWrite: undefined,
        });
  const written = base ?? lockedKeys(b, collection, found, where);
  const variant =
    Object.keys(set.variant).length === 0
      ? undefined
      : addVariantTableUpdate(b, collection, set.variant, set.variantTable, written, owner);
  return returns === 'count'
    ? (base ?? variant ?? found)
    : readBack(b, model, written, identityColumnsOf(collection), {
        shape: shapeOf(collection),
        by: 'filter',
        owner,
      });
}

export function deleteAllGraph(collection: DescribeCollectionRowsOptions, returns: Returns): Graph {
  const { context, modelName, state } = collection;
  const b = builderOf(collection);
  if (returns === 'count') {
    b.graph.setResult(addDeleteAll(b, collection, { filters: [], links: [] }, whereOf(collection)));
    return b.graph;
  }
  const where = whereOf(collection);
  const returned = columnsReturnedByDelete(context.contract, modelName, state, {
    everyMatch: true,
  });
  if (returned !== undefined) {
    b.graph.setResult(deleteRowsReturning(b, state.tables, where, returned));
    return b.graph;
  }
  const find = findRows(b, selectRowsAst(collection, state).withWhere(where), noInputs);
  const read = withIncludeNodes(b, collection, find);
  b.graph.setResult(read);
  if (identityColumnsOf(collection).length === 0) {
    addDeleteAll(b, collection, { filters: [], links: [] }, where);
    return b.graph;
  }
  const deleted = addDeleteAll(
    b,
    collection,
    { filters: [{ from: find, columns: sameRowColumns(collection) }], links: [] },
    where,
  );
  keepRowsTheDeleteRemoved(b, collection, { find, read, deleted });
  return b.graph;
}

export function addDeleteAll(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  keyFilters: KeyFilters,
  where: AnyExpression | undefined,
): NodeId {
  return deleteRows(b, collection.state.tables, { where, ...keyFilters });
}

export function addUpdateFirst(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  set: UpdateValues,
  keyFilters: KeyFilters,
): void {
  const owner = { operation: 'updateFirst', modelName: nameOf(collection) };
  if (set.variantTable !== undefined) {
    const locked = addFindOfFirstRelated(
      b,
      collection,
      'updateFirst()',
      keyFilters,
      lockOfFind(collection),
    );
    updateBothTables(b, collection, { ...set, variantTable: set.variantTable }, locked, {
      where: whereOf(collection),
      keyFilters,
      returns: 'count',
      owner,
    });
    return;
  }
  const find = addFindOfFirstRelated(b, collection, 'updateFirst()', keyFilters);
  updateRows(b, modelOf(collection), set.base, {
    where: whereOf(collection),
    filters: [{ from: find, columns: sameRowColumns(collection) }, ...keyFilters.filters],
    links: keyFilters.links,
    payloads: [],
    owner,
    returns: 'count',
    shape: shapeOf(collection),
    afterWrite: undefined,
  });
}

export function addDeleteFirst(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  keyFilters: KeyFilters,
  unlinkFound?: (found: NodeId) => void,
): void {
  const find = addFindOfFirstRelated(b, collection, 'deleteFirst()', keyFilters);
  unlinkFound?.(find);
  const byFoundKey = [{ from: find, columns: sameRowColumns(collection) }];
  deleteRows(
    b,
    collection.state.tables,
    unlinkFound === undefined
      ? {
          where: whereOf(collection),
          filters: [...byFoundKey, ...keyFilters.filters],
          links: keyFilters.links,
        }
      : { where: undefined, filters: byFoundKey, links: [] },
  );
}

function addFindOfFirstRelated(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  method: string,
  { filters, links }: KeyFilters,
  locking?: readonly LockingClause[],
): NodeId {
  requireIdentityColumns(collection, method);
  const state = { ...collection.state, limit: 1, ...(locking === undefined ? {} : { locking }) };
  return findRows(b, selectIdentityAst(collection, state), {
    filter: filters.map(({ from, columns }) => new FilterData(from, columns)),
    requires: [],
    links,
  });
}

export function updateFirstGraph(
  collection: DescribeCollectionRowsOptions,
  data: Readonly<Record<string, unknown>>,
  relationMutations: readonly ParsedRelationMutation[] = [],
  variantRelationMutations: readonly ParsedRelationMutation[] = [],
): Graph {
  rejectForeignKeyWithRelationMutation(data, [...relationMutations, ...variantRelationMutations]);
  const { context, state } = collection;
  const b = builderOf(collection);
  const { base: set, variant } = mappedUpdateRow(collection, data);
  const bare =
    Object.keys(set).length === 0 &&
    Object.keys(variant).length === 0 &&
    relationMutations.length === 0 &&
    variantRelationMutations.length === 0;
  if (!bare) {
    requireIdentityColumns(collection, 'updateFirst()');
    requireIdentityColumnsForIncludes(collection);
  }
  const ownTable = ownTableOf(collection);
  const mayWriteOwnTable =
    ownTable !== undefined &&
    (Object.keys(variant).length > 0 ||
      partitionByOwnership(variantRelationMutations).parentOwned.length > 0 ||
      ((Object.keys(set).length > 0 ||
        partitionByOwnership(relationMutations).parentOwned.length > 0) &&
        hasUpdateDefault(context.contract, ownTable)));
  const owner = { operation: 'updateFirst', modelName: nameOf(collection) };
  const readsFoundRow = bare || relationMutations.length > 0 || variantRelationMutations.length > 0;
  const named = namedRowOf(collection);
  const skipsLookup =
    !readsFoundRow && skipsLookupOfUpdateFirst(context.contract, state, named.byUniqueKey);
  const first = skipsLookup
    ? { find: undefined, where: named.where }
    : addFindOfFirstRow(
        b,
        collection,
        named,
        bare ? selectRowsAst : selectIdentityAst,
        mayWriteOwnTable ? lockOfFind(collection) : undefined,
      );
  if (first === undefined) {
    return b.graph;
  }
  const { find, where } = first;
  if (bare && find !== undefined) {
    b.graph.setResult(withIncludeNodes(b, collection, find));
    return b.graph;
  }
  const row =
    mayWriteOwnTable && find !== undefined
      ? lockedKeys(b, collection, find, whereOf(collection))
      : find;

  const model = modelOf(collection);
  const parent: ParentRow = { rowBeforeWrite: row, setValues: set };
  const before = addBeforeWrite(b, model, parent, relationMutations, state.variantValue);
  const variantModel =
    state.variantValue === undefined
      ? undefined
      : variantModelOf(context.contract, model, state.variantValue);
  const variantParent: ParentRow = {
    rowBeforeWrite: row,
    setValues: ownTable === undefined ? set : variant,
  };
  const variantBefore =
    variantModel === undefined || variantRelationMutations.length === 0
      ? nothingBefore
      : addBeforeWrite(
          b,
          variantModel,
          variantParent,
          variantRelationMutations,
          state.variantValue,
        );
  const baseBefore: BeforeWrite =
    ownTable === undefined
      ? {
          keys: [...before.keys, ...variantBefore.keys],
          nullColumns: { ...before.nullColumns, ...variantBefore.nullColumns },
          unlinksAfterWrite: before.unlinksAfterWrite || variantBefore.unlinksAfterWrite,
        }
      : before;
  const defaults = rowDefaults(context, [set, variant], [before, variantBefore]);
  const values = defaults.withDefaults(model, set, baseBefore);
  const variantValues =
    ownTable === undefined
      ? {}
      : defaults.withDefaults(onTable(model, ownTable), variant, variantBefore);
  const writesOwnTable =
    ownTable !== undefined &&
    (Object.keys(variantValues).length > 0 || variantBefore.keys.length > 0);
  const writeVariant = (written: NodeId): NodeId =>
    writesOwnTable
      ? addVariantTableUpdate(
          b,
          collection,
          variantValues,
          ownTable,
          written,
          owner,
          variantBefore.keys,
        )
      : written;
  const writeRelatedRows = (base: NodeId, own: NodeId) => {
    addAfterWrite(b, model, { ...parent, node: base }, relationMutations);
    if (variantModel !== undefined && variantRelationMutations.length > 0) {
      addAfterWrite(b, variantModel, { ...variantParent, node: own }, variantRelationMutations);
    }
  };
  const readsOwnTable =
    ownTable !== undefined || (state.variantValue === undefined && state.tables.variants.size > 0);
  if (row !== undefined && Object.keys(values).length === 0 && baseBefore.keys.length === 0) {
    writeRelatedRows(row, writeVariant(row));
    b.graph.setResult(
      state.includes.length === 0 &&
        !baseBefore.unlinksAfterWrite &&
        !variantBefore.unlinksAfterWrite &&
        !readsOwnTable
        ? row
        : readBack(b, model, row, identityColumnsOf(collection), {
            shape: shapeOf(collection),
            by: 'filter',
            owner,
          }),
    );
    return b.graph;
  }

  b.graph.setResult(
    updateRows(b, model, values, {
      where,
      filters: row === undefined ? [] : [{ from: row, columns: sameRowColumns(collection) }],
      links: [],
      payloads: baseBefore.keys,
      owner,
      returns: 'rows',
      shape: shapeOf(collection),
      afterWrite: (updated) => writeRelatedRows(updated, writeVariant(updated)),
    }),
  );
  return b.graph;
}

const nothingBefore: BeforeWrite = { keys: [], nullColumns: {}, unlinksAfterWrite: false };

export function deleteFirstGraph(collection: DescribeCollectionRowsOptions): Graph {
  const { context, modelName, state } = collection;
  const b = builderOf(collection);
  requireIdentityColumns(collection, 'deleteFirst()');
  const named = namedRowOf(collection);
  const returned = columnsReturnedByDelete(context.contract, modelName, state, {
    everyMatch: named.byUniqueKey,
  });
  if (returned !== undefined) {
    b.graph.setResult(deleteRowsReturning(b, state.tables, named.where, returned));
    return b.graph;
  }
  const first = addFindOfFirstRow(b, collection, named, selectRowsAst);
  if (first === undefined) {
    return b.graph;
  }
  const { find, where } = first;
  const read = withIncludeNodes(b, collection, find);
  b.graph.setResult(read);
  const deleted = deleteRows(b, state.tables, {
    where,
    filters: [{ from: find, columns: sameRowColumns(collection) }],
    links: [],
  });
  keepRowsTheDeleteRemoved(b, collection, { find, read, deleted });
  return b.graph;
}

/** On a database with `RETURNING`, unless the delete took the place of the read, keeps only the rows read that the delete removed, with the values it returned. */
function keepRowsTheDeleteRemoved(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  {
    find,
    read,
    deleted,
  }: { readonly find: NodeId; readonly read: NodeId; readonly deleted: NodeId },
): void {
  const { graph } = b;
  if (
    graph.result === deleted ||
    !hasContractCapability(collection.context.contract, 'db.returning')
  ) {
    return;
  }
  const found = graph.nodeAt(find);
  if (!(found instanceof Find)) {
    throw new InvariantError(`node ${find} read the rows a Delete removes, and is not a Find`);
  }
  const { alias } = collection.state.tables.root;
  const identity = sameRowColumns(collection);
  const columns = new Map<string, ColumnMapping>(
    identity.map((mapping) => [mapping[0].alias, mapping]),
  );
  for (const item of found.ast.projection) {
    if (item.expr.kind === 'column-ref' && item.expr.table === alias && !columns.has(item.alias)) {
      columns.set(item.alias, [item, item]);
    }
  }
  graph.setResult(
    graph.add(new DeletedRows(identity.map(([column]) => column.alias)), {
      found: new WholeRows(read),
      deleted: new Rows(deleted, [...columns.values()]),
    }),
  );
}

export function createAllGraph(
  collection: DescribeCollectionRowsOptions,
  data: readonly Readonly<Record<string, unknown>>[],
  conflict: InsertConflictSkip | undefined,
  returns: Returns,
): Graph {
  const b = builderOf(collection);
  if (data.length === 0) {
    return b.graph;
  }
  const rows = createRowsOf(collection, data, returns === 'rows' ? 'createAll' : 'createAndCount');
  if (conflict !== undefined) {
    const method = returns === 'rows' ? 'createAll()' : 'createAndCount()';
    const { modelName, state } = collection;
    requireRowsThatCanConflict(
      collection.context.contract,
      { action: method, modelName, meta: { method, model: modelName } },
      state.tables.root.storage,
      { onConflict: 'skip', columns: conflict.columns },
      rows,
      () => [],
    );
    refuseFilteredSkipWithoutReturning(collection, method);
  }
  if (returns === 'rows') {
    requireIdentityColumnsForIncludes(collection);
  }
  if (returns === 'count') {
    requireKeysToCheckCountedRows(collection, rows);
  }
  b.graph.setResult(
    insertRows(b, modelOf(collection), rows, {
      conflict,
      keys: [],
      requires: [],
      owner: {
        operation: rows.length === 1 ? 'create' : 'createAll',
        modelName: nameOf(collection),
      },
      returns,
      shape: shapeOf(collection),
      afterWrite: (inserted) =>
        addFilterCheck(
          b,
          collection,
          inserted,
          identityColumnsOf(collection),
          returns === 'rows' ? 'createAll()' : 'createAndCount()',
          {
            operation: rows.length === 1 ? 'create' : 'createAll',
            modelName: nameOf(collection),
          },
          undefined,
        ),
    }),
  );
  return b.graph;
}

export function createGraph(
  collection: DescribeCollectionRowsOptions,
  parsed: ParsedMutationInput,
): Graph {
  const ownTableVariant = ownTableVariantOf(collection);
  if (ownTableVariant !== undefined) {
    return createVariantGraph(collection, ownTableVariant, [parsed], 'create');
  }
  const b = builderOf(collection);
  requireIdentityColumnsForIncludes(collection);
  b.graph.setResult(
    addCreateWithRelations(
      b,
      modelOf(collection),
      { rowBeforeWrite: undefined, setValues: {} },
      parsed,
      {
        keysFromParent: [],
        returns: 'rows',
        shape: shapeOf(collection),
        variantValue: collection.state.variantValue,
        checkWritten: (inserted) =>
          addFilterCheck(
            b,
            collection,
            inserted,
            identityColumnsOf(collection),
            'create()',
            { operation: 'create', modelName: nameOf(collection) },
            undefined,
          ),
      },
    ),
  );
  return b.graph;
}

export function createVariantGraph(
  collection: DescribeCollectionRowsOptions,
  ownTableVariant: OwnTableVariant,
  rows: readonly ParsedMutationInput[],
  operation: 'create' | 'createAll',
): Graph {
  const { context, modelName, state } = collection;
  const { contract } = context;
  const { root } = state.tables;
  const b = builderOf(collection);
  requireIdentityColumnsForIncludes(collection);
  const inserts: VariantInserts[] = [];
  addVariantCreates(
    b,
    { rowBeforeWrite: undefined, setValues: {} },
    { collection, ownTableVariant, operation },
    rows,
    noKeysFromParent,
    (inserted) => inserts.push(inserted),
  );
  const [first, ...others] = inserts;
  if (first === undefined) {
    return b.graph;
  }
  const keyColumns = resolvePrimaryKeyColumns(
    contract,
    root.storage.namespaceId,
    root.storage.tableName,
  );
  const owner = { operation, modelName: nameOf(collection) };
  for (const { base } of inserts) {
    addFilterCheck(b, collection, base, keyColumns, `${operation}()`, owner, undefined);
  }
  const callbacksMayChangeRows = rows.some(
    ({ relationMutations, variantRelationMutations }) =>
      relationMutations.length > 0 || variantRelationMutations.length > 0,
  );
  if (state.selectedFields !== undefined || state.includes.length > 0 || callbacksMayChangeRows) {
    const key = sameColumns(projectTableColumns(contract, root, keyColumns));
    const written =
      others.length === 0
        ? first.base
        : b.graph.add(new UnionAll(), { rows: inserts.map(({ base }) => new Rows(base, key)) });
    b.graph.setResult(
      readBack(b, modelOf(collection), written, keyColumns, {
        shape: shapeOf(collection),
        by: 'keys',
        owner,
      }),
    );
    return b.graph;
  }
  const baseColumns = returningProjection(contract, modelName, root, undefined);
  const variantColumns = variantReturning(
    contract,
    requireVariantTable(state.tables, ownTableVariant.variant.value),
    ownTableVariant.variant.modelName,
    keyColumns,
  );
  const joins = inserts.map(({ base, variant }) =>
    b.graph.add(new CrossJoin(), {
      left: new Rows(base, sameColumns(baseColumns)),
      right: new Rows(variant, sameColumns(variantColumns)),
    }),
  );
  const [only] = joins;
  b.graph.setResult(
    only !== undefined && joins.length === 1
      ? only
      : b.graph.add(new UnionAll(), {
          rows: joins.map(
            (join) => new Rows(join, sameColumns([...baseColumns, ...variantColumns])),
          ),
        }),
  );
  return b.graph;
}

function sameColumns(columns: readonly ProjectionItem[]): ColumnMapping[] {
  return columns.map((column) => [column, column]);
}

export function upsertGraph(
  collection: DescribeCollectionRowsOptions,
  createData: Readonly<Record<string, unknown>>,
  updateData: Readonly<Record<string, unknown>>,
  conflictColumns: readonly string[],
): Graph {
  const { context, state } = collection;
  const model = modelOf(collection);
  const b = builderOf(collection);
  const update = updateValuesOf(collection, updateData);
  const owner = { operation: 'upsert', modelName: nameOf(collection) };
  const ownTableVariant = ownTableVariantOf(collection);
  requireIdentityColumnsForIncludes(collection);
  if (ownTableVariant !== undefined) {
    return upsertVariantGraph(
      b,
      collection,
      ownTableVariant,
      createData,
      update,
      conflictColumns,
      owner,
    );
  }
  const create = createRowOf(
    context,
    model,
    state.variantValue,
    createData,
    new Map(),
    'upsert',
    [],
  );
  addExistingRowCheck(b, collection, create, conflictColumns, owner);
  const upserted = addUpsert(b, model, create, update.base, conflictColumns, [], owner);
  const readKey = upsertReadKey(collection, create, conflictColumns);
  const variant = checkedVariantOf(collection);
  if (hasCallerCondition(state)) {
    addFilterCheck(b, collection, upserted, readKey, 'upsert()', owner, conflictColumns);
  } else if (variant !== undefined) {
    addVariantRowCheck(b, collection, variant, upserted, readKey, conflictColumns, owner);
  }
  b.graph.setResult(
    readBack(b, model, upserted, readKey, { shape: shapeOf(collection), by: 'keys', owner }),
  );
  return b.graph;
}

/**
 * An upsert of a row of a variant stored in its own table. The base row's upsert settles whether the row exists, and locks it. The check that it is a row of the variant comes before the variant row is written, and a caller's filter, which may read the variant's fields, is checked after.
 */
function upsertVariantGraph(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  ownTableVariant: OwnTableVariant,
  createData: Readonly<Record<string, unknown>>,
  update: UpdateValues,
  conflictColumns: readonly string[],
  owner: WrittenRowOwner,
): Graph {
  const { contract } = b.context;
  const model = modelOf(collection);
  const variant = checkedVariantOf(collection);
  if (variant === undefined) {
    throw new InvariantError('a collection narrowed to a variant has the condition of the variant');
  }
  if (!hasContractCapability(contract, 'db.returning')) {
    throw returningMissing(variant, model.modelName);
  }
  const { root } = model.tables;
  const variantTable = requireVariantTable(model.tables, variant.value);
  const key = resolvePrimaryKeyColumns(contract, root.storage.namespaceId, root.storage.tableName);
  const create = variantCreateRowOf(
    collection,
    ownTableVariant,
    variantTable,
    createData,
    new Map(),
    'upsert',
    [],
  );
  addExistingRowCheck(b, collection, create.base, conflictColumns, owner);
  const upserted = addUpsert(b, model, create.base, update.base, conflictColumns, [], owner);
  addVariantRowCheck(b, collection, variant, upserted, key, conflictColumns, owner);
  addUpsert(
    b,
    variantModelOf(contract, model, variant.value),
    create.variant,
    update.variant,
    key,
    [
      {
        from: upserted,
        columns: key.map((column) => [
          projectTableColumn(contract, root, column),
          projectTableColumn(contract, variantTable, column),
        ]),
      },
    ],
    owner,
  );
  addFilterCheck(b, collection, upserted, key, 'upsert()', owner, undefined);
  b.graph.setResult(
    readBack(b, model, upserted, key, { shape: shapeOf(collection), by: 'keys', owner }),
  );
  return b.graph;
}

/** Inserts a row in the model's table, or updates the row its conflict columns match. With nothing to update, a column is assigned its own value, so that the row is locked and returned. */
function addUpsert(
  b: Builder,
  model: Model,
  create: Readonly<Record<string, unknown>>,
  update: Readonly<Record<string, unknown>>,
  conflictColumns: readonly string[],
  keys: readonly KeyFilter[],
  owner: WrittenRowOwner,
): NodeId {
  const { graph, context } = b;
  const { contract } = context;
  const { root } = model.tables;
  const targeted = hasContractCapability(contract, 'db.insertOnConflictTarget');
  if (!targeted) {
    requireOnlyCollidingKey(context, model, create, conflictColumns, 'upsert()');
  }
  const updateSet =
    Object.keys(update).length > 0
      ? updateAssignments(contract, root, update)
      : assignmentOfOwnValue(contract, model, conflictColumns);
  const upsert = new Insert(
    [upsertAst(contract, root, create, targeted ? conflictColumns : [], updateSet)],
    owner,
  );
  return graph.add(upsert, {
    payload: keys.map(({ from, columns }) => new PayloadData(from, columns)),
    state: graph.stateEdgesFor(upsert),
  });
}

const noInputs = { filter: [], requires: [] };

/** The name of the collection's model for messages: the variant's, on a collection narrowed to one. */
function nameOf({ context, namespaceId, modelName, state }: DescribeCollectionRowsOptions): string {
  return addressedName(context.contract, namespaceId, modelName, state.variantValue);
}

/**
 * The columns an upsert reads its row back by, for its result and for a filter's check: the row's identity, which the upsert returns, where the contract requires `db.returning`; otherwise its conflict columns, whose values the create gives. A null conflict value matches no row by `=`, so without `db.returning` a filtered upsert with one is refused.
 */
function upsertReadKey(
  collection: DescribeCollectionRowsOptions,
  create: Readonly<Record<string, unknown>>,
  conflictColumns: readonly string[],
): readonly string[] {
  const { context } = collection;
  const identity = identityColumnsOf(collection);
  if (hasContractCapability(context.contract, 'db.returning') && identity.length > 0) {
    return identity;
  }
  const refusals = upsertCheckRefusals(collection, conflictColumns);
  const nullColumn = conflictColumns.find((column) => (create[column] ?? null) === null);
  if (refusals !== undefined && nullColumn !== undefined) {
    throw refusals.nullConflictValue(nullColumn);
  }
  return conflictColumns;
}

/**
 * An assignment that changes no value. On a polymorphic base it is the discriminator's, because PostgreSQL takes a stronger row lock when the statement assigns a key column, one that conflicts with the lock of a foreign key check on the row. A discriminator that is part of a unique constraint counts as a key column too, so there the stronger lock remains. It reads the stored value: the row can be of another variant, and `excluded` holds the created row's discriminator.
 */
function assignmentOfOwnValue(
  contract: Contract<SqlStorage>,
  { namespaceId, modelName, tables }: Model,
  conflictColumns: readonly string[],
): Readonly<Record<string, AnyExpression>> {
  const discriminator = resolvePolymorphismInfo(
    contract,
    namespaceId,
    modelName,
  )?.discriminatorColumn;
  if (discriminator !== undefined) {
    return { [discriminator]: tables.root.column(discriminator) };
  }
  return Object.fromEntries(
    conflictColumns.slice(0, 1).map((column) => [column, ColumnRef.of('excluded', column)]),
  );
}

/** The refusals of the check an upsert's row gets after the upsert: against the caller's filter when there is one, else against the variant's condition when the collection is narrowed to a variant, else none. */
function upsertCheckRefusals(
  collection: DescribeCollectionRowsOptions,
  conflictColumns: readonly string[],
): CheckRefusals | undefined {
  if (hasCallerCondition(collection.state)) {
    return filterRefusals('upsert()', nameOf(collection));
  }
  const variant = checkedVariantOf(collection);
  return variant === undefined
    ? undefined
    : variantRefusals(variant, collection.modelName, conflictColumns);
}

/** The variant a collection is narrowed to, with its condition on the base table's discriminator. */
type VariantCondition = CheckedVariant & { readonly filter: AnyExpression };

function checkedVariantOf(collection: DescribeCollectionRowsOptions): VariantCondition | undefined {
  const { context, modelName, namespaceId, state } = collection;
  const { variantFilter, variantValue } = state;
  if (variantValue === undefined || variantFilter === undefined) {
    return undefined;
  }
  const variant = resolvePolymorphismInfo(context.contract, namespaceId, modelName)?.variants.get(
    variantValue,
  );
  return variant === undefined
    ? undefined
    : { value: variantValue, modelName: variant.modelName, filter: variantFilter };
}

/**
 * When the collection has a caller's filter, adds the statement that reads the rows `written` wrote back by `keyColumns` with that filter, and fails when one is outside it. With `otherVariantConflictColumns`, a row outside the filter that is of another variant fails with `ORM.VARIANT_KEY_CONFLICT`, naming those columns. The write and the check run in one transaction, so the failure rolls the write back.
 */
function addFilterCheck(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  written: NodeId,
  keyColumns: readonly string[],
  method: string,
  owner: { readonly operation: string; readonly modelName: string },
  otherVariantConflictColumns: readonly string[] | undefined,
): void {
  const { state, modelName } = collection;
  if (!hasCallerCondition(state)) {
    return;
  }
  const variant = checkedVariantOf(collection);
  addCheck(
    b,
    collection,
    (keys) =>
      selectAstOf(
        b.context,
        modelOf(collection),
        {
          ...emptyState(state.tables),
          filters: state.filters,
          variantValue: state.variantValue,
          variantFilter: state.variantFilter,
        },
        'identity',
      ).withProjection(keys),
    { written, keyColumns, owner },
    filterRefusals(method, nameOf(collection)),
    otherVariantConflictColumns === undefined || variant === undefined
      ? undefined
      : {
          rows: (keys) => variantRowsAst(b, collection, variant, keys),
          refusal: () =>
            variantRefusals(variant, modelName, otherVariantConflictColumns).outside(1, 1),
        },
  );
}

/** Reads the rows of `variant` by its condition on the base table alone, whether or not a variant stored in its own table has its row there. */
function variantRowsAst(
  { context }: Builder,
  { state }: DescribeCollectionRowsOptions,
  { filter }: VariantCondition,
  columns: readonly ProjectionItem[],
): SelectAst {
  return SelectAst.from(state.tables.root.tableSource(context.contract))
    .withProjection(columns)
    .withWhere(filter);
}

/**
 * Adds the check that the row an upsert on a variant wrote is a row of the variant. The variants share the model's key, so the upsert's conflict values can be held by a row of another variant, which the upsert would otherwise update. With a caller's filter, the upsert's other refusals are the filtered collection's.
 */
function addVariantRowCheck(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  variant: VariantCondition,
  written: NodeId,
  keyColumns: readonly string[],
  conflictColumns: readonly string[],
  owner: { readonly operation: string; readonly modelName: string },
): void {
  const refusals = variantRefusals(variant, collection.modelName, conflictColumns);
  addCheck(
    b,
    collection,
    (keys) => variantRowsAst(b, collection, variant, keys),
    { written, keyColumns, owner },
    { ...refusals, ...upsertCheckRefusals(collection, conflictColumns), outside: refusals.outside },
    undefined,
  );
}

type KeyRead = (keys: readonly ProjectionItem[]) => SelectAst;

function addCheck(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  rows: KeyRead,
  {
    written,
    keyColumns,
    owner,
  }: {
    readonly written: NodeId;
    readonly keyColumns: readonly string[];
    readonly owner: { readonly operation: string; readonly modelName: string };
  },
  refusals: CheckRefusals,
  otherVariant: { readonly rows: KeyRead; readonly refusal: () => Error } | undefined,
): void {
  const { context } = collection;
  const { root } = collection.state.tables;
  if (keyColumns.length === 0) {
    throw refusals.identityMissing(root.storage.tableName);
  }
  if (!interactiveTransactionsAvailable(context.contract)) {
    throw refusals.capabilityMissing();
  }
  const keys = projectTableColumns(context.contract, root, keyColumns);
  const mappings = keys.map((column): ColumnMapping => [column, column]);
  const check = new WrittenRowCheck(
    rows(keys),
    mappings,
    owner,
    refusals,
    otherVariant === undefined
      ? undefined
      : { ast: otherVariant.rows(keys), refusal: otherVariant.refusal },
  );
  b.graph.add(check, { keys: new Rows(written, mappings), state: b.graph.stateEdgesFor(check) });
}

/**
 * When the collection has a caller's filter, adds the statements that read the row an upsert's conflict values match before the upsert runs, and fail when it exists and is outside the filter. The read locks the row where the contract requires `db.forUpdate`, so another transaction cannot change it before the upsert does.
 */
function addExistingRowCheck(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  create: Readonly<Record<string, unknown>>,
  conflictColumns: readonly string[],
  owner: { readonly operation: string; readonly modelName: string },
): void {
  const { context, state } = collection;
  if (!hasCallerCondition(state)) {
    return;
  }
  const { contract } = context;
  if (!interactiveTransactionsAvailable(contract)) {
    throw filterRefusals('upsert()', nameOf(collection)).capabilityMissing();
  }
  const model = modelOf(collection);
  const { root } = model.tables;
  const columns = projectTableColumns(contract, root, conflictColumns);
  const partialIndexWhere = resolveConflictTargetWhere(
    contract,
    root.storage.namespaceId,
    root.storage.tableName,
    conflictColumns,
  );
  const keyMatch = keyCondition(
    columns.map((column): ColumnMapping => [column, column]),
    create,
  );
  const partialCondition =
    partialIndexWhere === undefined
      ? undefined
      : rawPartialIndexPredicate(context, partialIndexWhere);
  const condition =
    partialCondition === undefined ? keyMatch : AndExpr.of([keyMatch, partialCondition]);
  const matchingCondition =
    partialIndexWhere === undefined
      ? keyMatch
      : AndExpr.of([
          keyMatch,
          scopedPartialIndexPredicate(context, contract, root, conflictColumns, partialIndexWhere),
        ]);
  const locked = (ast: SelectAst) =>
    hasContractCapability(contract, 'db.forUpdate')
      ? ast.withLocking([LockingClause.of('forUpdate', { of: [root.alias] })])
      : ast;
  const existingCondition =
    partialIndexWhere === undefined
      ? condition
      : AndExpr.of([
          condition,
          proposedRowSatisfiesPartialIndex(context, contract, root, create, partialIndexWhere),
        ]);
  const existing = locked(
    SelectAst.from(root.tableSource(contract)).withProjection(columns).withWhere(existingCondition),
  );
  const matching = (rows: SelectAst): SelectAst =>
    locked(
      rows.withWhere(
        rows.where === undefined ? matchingCondition : AndExpr.of([rows.where, matchingCondition]),
      ),
    );
  const inside = matching(
    selectAstOf(
      context,
      model,
      {
        ...emptyState(model.tables),
        filters: state.filters,
        variantValue: state.variantValue,
        variantFilter: state.variantFilter,
      },
      'identity',
    ),
  );
  const variant = checkedVariantOf(collection);
  const ofVariant =
    variant === undefined
      ? undefined
      : {
          rows: matching(variantRowsAst(b, collection, variant, columns)),
          refusal: variantRefusals(variant, collection.modelName, conflictColumns).outside,
        };
  const check = new ExistingRowCheck(existing, inside, owner, ofVariant);
  b.graph.add(check, { state: b.graph.stateEdgesFor(check), requires: [] });
}

/** The partial unique index predicate as SQL over the statement's exposed table columns. */
function rawPartialIndexPredicate(
  context: ExecutionContext,
  partialIndexWhere: string,
): AnyExpression {
  return new RawExpr({
    parts: ['(', renderOpaqueSql(opaqueSql(partialIndexWhere)), ')'],
    returns: { codecId: booleanCodecIdOf(context), nullable: false },
  });
}

/**
 * The partial index predicate applied to a row joined from a variant table: a bare predicate column can be ambiguous in a join, so it is evaluated against a root-table-only row with the same conflict values.
 */
function scopedPartialIndexPredicate(
  context: ExecutionContext,
  contract: Contract<SqlStorage>,
  root: AliasedTable,
  conflictColumns: readonly string[],
  partialIndexWhere: string,
): AnyExpression {
  const innerAlias = '__partial_index_row';
  const sameRow = conflictColumns.map((column) =>
    BinaryExpr.eq(ColumnRef.of(innerAlias, column), ColumnRef.of(root.alias, column)),
  );
  return ExistsExpr.exists(
    SelectAst.from(
      tableSourceForContract(
        contract,
        root.storage.namespaceId,
        root.storage.tableName,
        innerAlias,
      ),
    )
      .withProjection([ProjectionItem.of('matches', LiteralExpr.of(1))])
      .withWhere(AndExpr.of([...sameRow, rawPartialIndexPredicate(context, partialIndexWhere)])),
  );
}

/**
 * The partial index predicate applied to the row `create` proposes: a row outside the index conflicts with no indexed row, so the existing-row check must not reject it. The row is evaluated by the database as a one-row derived table, using the create values, literal column defaults, and SQL function defaults.
 */
function proposedRowSatisfiesPartialIndex(
  context: ExecutionContext,
  contract: Contract<SqlStorage>,
  root: AliasedTable,
  create: Readonly<Record<string, unknown>>,
  partialIndexWhere: string,
): AnyExpression {
  const storageTable = storageTableForContract(
    contract,
    root.storage.namespaceId,
    root.storage.tableName,
  );
  const projected = projectTableColumns(contract, root, Object.keys(storageTable.columns));
  const row = projected.map((item) => {
    const column = storageTable.columns[item.alias];
    if (column === undefined) {
      throw new InvariantError(
        `table "${root.storage.tableName}" has no column "${item.alias}" for its partial index row`,
      );
    }
    const castType = partialIndexRowType(column, item.codec?.many === true);
    const value =
      Object.hasOwn(create, item.alias) && create[item.alias] !== undefined
        ? create[item.alias]
        : column.default?.kind === 'literal'
          ? column.default.value
          : undefined;
    let expr: AnyExpression;
    if (value !== undefined) {
      expr = CastExpr.as(
        ParamRef.of(value, { name: item.alias, ...ifDefined('codec', item.codec) }),
        castType,
      );
    } else if (column.default?.kind === 'function') {
      expr =
        column.default.expression === 'autoincrement()'
          ? CastExpr.as(LiteralExpr.of(1), castType)
          : CastExpr.as(
              new RawExpr({
                parts: ['(', renderOpaqueSql(opaqueSql(column.default.expression)), ')'],
                returns: { codecId: column.codecId, nullable: column.nullable },
              }),
              castType,
            );
    } else {
      expr = CastExpr.as(LiteralExpr.of(null), castType);
    }
    return ProjectionItem.of(item.alias, expr, item.codec);
  });
  const proposed = DerivedTableSource.as('__proposed_row', SelectAst.noFrom().withProjection(row));
  return ExistsExpr.exists(
    SelectAst.from(proposed)
      .withProjection([ProjectionItem.of('matches', LiteralExpr.of(1))])
      .withWhere(rawPartialIndexPredicate(context, partialIndexWhere)),
  );
}

/** The SQL type to cast a proposed-row value to, using the column's full target type: parameters such as length or precision and a native enum name are part of the cast. */
function partialIndexRowType(column: StorageColumn, many: boolean): string {
  const { dataType, typeParams } = column;
  const separator = dataType.lastIndexOf('/');
  const base = separator === -1 ? dataType : dataType.slice(separator + 1);
  const suffix = many ? '[]' : '';
  if (base === 'enum' && typeof typeParams?.['typeName'] === 'string') {
    return `${qualifiedTypeName(typeParams['typeName'])}${suffix}`;
  }
  if (base === 'raw' && typeof typeParams?.['sql'] === 'string') {
    return `${typeParams['sql']}${suffix}`;
  }
  const length = numericTypeParam(typeParams, 'length');
  if (length !== undefined) {
    return `${base}(${length})${suffix}`;
  }
  const precision = numericTypeParam(typeParams, 'precision');
  if (precision !== undefined) {
    const scale = numericTypeParam(typeParams, 'scale');
    return `${base}(${precision}${scale === undefined ? '' : `, ${scale}`})${suffix}`;
  }
  return `${base}${suffix}`;
}

function numericTypeParam(
  typeParams: Readonly<Record<string, unknown>> | undefined,
  name: string,
): number | undefined {
  const value = typeParams?.[name];
  return typeof value === 'number' ? value : undefined;
}

function qualifiedTypeName(typeName: string): string {
  const dot = typeName.indexOf('.');
  return dot === -1
    ? quoteTypeIdentifier(typeName)
    : `${quoteTypeIdentifier(typeName.slice(0, dot))}.${quoteTypeIdentifier(typeName.slice(dot + 1))}`;
}

function quoteTypeIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** Refuses a filtered `createAndCount()` of several rows whose keys the database generates on a contract without `db.returning`: the check reads the rows back by their keys, and the database reports a generated key only for a one-row insert. `createAll()` of such rows is refused for the same reason, so it is no way around. */
function requireKeysToCheckCountedRows(
  collection: DescribeCollectionRowsOptions,
  rows: readonly Readonly<Record<string, unknown>>[],
): void {
  const { context, state, modelName } = collection;
  if (
    !hasCallerCondition(state) ||
    rows.length < 2 ||
    hasContractCapability(context.contract, 'db.returning')
  ) {
    return;
  }
  const generated = identityColumnsOf(collection).find((column) =>
    rows.some((row) => row[column] === undefined),
  );
  if (generated === undefined) {
    return;
  }
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `createAndCount() of several rows through a filtered collection on model "${modelName}" cannot check them against the filter: it reads the rows back by their keys, their key column "${generated}" is generated, and without RETURNING the database reports a generated key only for a one-row insert. Give each row its key, or call create() for each row.`,
    { meta: { method: 'createAndCount()', model: modelName, reason: 'generated-keys-unknown' } },
  );
}

/** Refuses a filtered write that skips conflicting rows on a contract without `db.returning`: the insert then reports every row it was given, skipped ones included, and the check would read back the existing row a skipped one collided with. No database the ORM supports has `db.insertOnConflictSkip` without `db.returning`. */
function refuseFilteredSkipWithoutReturning(
  collection: DescribeCollectionRowsOptions,
  method: string,
): void {
  const { context, state, modelName } = collection;
  if (!hasCallerCondition(state) || hasContractCapability(context.contract, 'db.returning')) {
    return;
  }
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `${method} with onConflict "skip" through a filtered collection on model "${modelName}" cannot check its rows against the filter without RETURNING: it cannot tell the rows it inserted from the ones it skipped. Call it on the collection without the filter.`,
    { meta: { method, model: modelName, reason: 'skipped-rows-unknown' } },
  );
}

function builderOf(collection: DescribeCollectionRowsOptions): Builder {
  return { graph: new Graph(collection.context.contract), context: collection.context };
}

function shapeOf(collection: DescribeCollectionRowsOptions): Shape {
  const { selectedFields, includes, variantValue } = collection.state;
  return { selectedFields, includes, variantValue };
}

function identityProjection(collection: DescribeCollectionRowsOptions): readonly ProjectionItem[] {
  const { context, state } = collection;
  return projectTableColumns(context.contract, state.tables.root, identityColumnsOf(collection));
}

/**
 * Without capability `insertOnConflictTarget`, the database's conflict clause fires on any unique key, so a write that updates on conflict is allowed only when the named columns are the only key the create values can collide on: every other primary key or unique constraint contains an auto-increment column the create values leave out.
 */
export function requireOnlyCollidingKey(
  context: ExecutionContext,
  { modelName, tables }: Model,
  create: Readonly<Record<string, unknown>>,
  conflictColumns: readonly string[],
  action: string,
): void {
  const { namespaceId, tableName } = tables.root.storage;
  const named = new Set(conflictColumns);
  const canCollide = (structure: UniqueStructure): boolean => {
    if (structure.kind === 'expression-index') return true;
    const { columns } = structure;
    return (
      !(columns.length === named.size && columns.every((column) => named.has(column))) &&
      !columns.some(
        (column) =>
          (!Object.hasOwn(create, column) || create[column] === undefined) &&
          isAutoIncrementColumn(context.contract, namespaceId, tableName, column),
      )
    );
  };
  const colliding = uniqueStructuresOf(context.contract, namespaceId, tableName).find(canCollide);
  if (colliding === undefined) return;
  const collidingText =
    colliding.kind === 'expression-index'
      ? colliding.expression.startsWith('(')
        ? colliding.expression
        : `(${colliding.expression})`
      : `(${colliding.columns.join(', ')})`;
  throw ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(
      `\`${action}\` on model "${modelName}"`,
      ['db.insertOnConflictTarget'],
      `Without it the conflict clause applies to every unique key, and the create values can also collide on ${collidingText}, which would update a row other than the one conflictOn names.`,
    ),
    { meta: { capability: 'insertOnConflictTarget', action } },
  );
}

/** Refuses includes on a table with no identity, by which a write reads its rows back. */
export function requireIdentityColumnsForIncludes(collection: DescribeCollectionRowsOptions): void {
  const { modelName, state } = collection;
  const [include] = state.includes;
  if (include !== undefined && identityColumnsOf(collection).length === 0) {
    throw identityMissing(modelName, state.tables.root.storage.tableName, include.relationName);
  }
}

interface NamedRow {
  readonly where: AnyExpression | undefined;
  /** Whether `where` names the one row that `updateFirst()` and `deleteFirst()` write, so that finding it needs no order and no limit. */
  readonly byUniqueKey: boolean;
}

function namedRowOf(collection: DescribeCollectionRowsOptions): NamedRow {
  const { context, state } = collection;
  const where = whereOf(collection);
  return {
    where,
    byUniqueKey:
      state.offset === undefined &&
      state.cursor === undefined &&
      pinsUniqueKey(context.contract, state.tables.root, where),
  };
}

function addFindOfFirstRow(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  { where, byUniqueKey }: NamedRow,
  select: typeof selectIdentityAst,
  locking?: readonly LockingClause[],
): { readonly find: NodeId; readonly where: AnyExpression | undefined } | undefined {
  const state =
    locking === undefined ? collection.state : { ...collection.state, locking: [...locking] };
  checkLimitOffset('limit', state.limit);
  if (state.limit === 0) {
    return undefined;
  }
  if (byUniqueKey) {
    const unordered = { ...state, limit: undefined, orderBy: undefined };
    return {
      find: findRows(b, select(collection, unordered).withWhere(where), noInputs),
      where,
    };
  }
  return {
    find: findRows(b, select(collection, { ...state, limit: 1 }), noInputs),
    where: undefined,
  };
}

function requireIdentityColumns(collection: DescribeCollectionRowsOptions, method: string): void {
  const { context, modelName, state } = collection;
  const { namespaceId, tableName } = state.tables.root.storage;
  rowIdentity(context.contract, namespaceId, tableName, modelName, method);
}

function selectIdentityAst(
  collection: DescribeCollectionRowsOptions,
  state: CollectionState,
): SelectAst {
  return selectAstOf(collection.context, modelOf(collection), state, 'identity');
}

function selectRowsAst(
  collection: DescribeCollectionRowsOptions,
  state: CollectionState,
): SelectAst {
  const statementState = loadsIncludesPerRelation(collection.context.contract, state.includes)
    ? { ...state, includes: [] }
    : state;
  return selectAstOf(collection.context, modelOf(collection), statementState, 'selection');
}

function withIncludeNodes(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  read: NodeId,
): NodeId {
  const { context, state } = collection;
  if (!loadsIncludesPerRelation(context.contract, state.includes)) {
    return read;
  }
  return addIncludeNodes(b, read, modelOf(collection), state.includes);
}

function identityColumnsOf(collection: DescribeCollectionRowsOptions): readonly string[] {
  const { namespaceId, tableName } = collection.state.tables.root.storage;
  return resolveRowIdentityColumns(collection.context.contract, namespaceId, tableName);
}

function sameRowColumns(collection: DescribeCollectionRowsOptions): ColumnMapping[] {
  return sameRowColumnsOf(collection.context.contract, collection.state.tables.root);
}

export function sameRowColumnsOf(
  contract: Contract<SqlStorage>,
  root: AliasedTable,
): ColumnMapping[] {
  const { namespaceId, tableName } = root.storage;
  return sameColumns(
    projectTableColumns(
      contract,
      root,
      resolveRowIdentityColumns(contract, namespaceId, tableName),
    ),
  );
}

export function whereOf(collection: DescribeCollectionRowsOptions): AnyExpression | undefined {
  const { context, state } = collection;
  return countMutationWhere(context.contract, state.tables, state.filters, state.variantValue);
}
