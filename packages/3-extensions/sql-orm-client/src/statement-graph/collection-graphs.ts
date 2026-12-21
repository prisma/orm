import type { Contract } from '@internal/contract/types';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  ColumnRef,
  LockingClause,
  type ProjectionItem,
  SelectAst,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { checkLimitOffset } from '@internal/sql-relational-core/family-wiring';
import { interactiveTransactionsAvailable } from '@internal/sql-runtime';
import { InvariantError } from '@internal/utils/invariant-error';
import {
  hasContractCapability,
  isAutoIncrementColumn,
  resolvePolymorphismInfo,
  resolvePrimaryKeyColumns,
  resolveRowIdentityColumns,
  type UniqueStructure,
  uniqueStructuresOf,
} from '../collection-contract';
import type { DescribeCollectionRowsOptions } from '../collection-dispatch';
import { loadsIncludesPerRelation } from '../include-strategy';
import {
  countMutationWhere,
  type InsertConflictSkip,
  insertAst,
  projectTableColumn,
  projectTableColumns,
  returningProjection,
  updateAssignments,
  upsertAst,
} from '../mutation-statements';
import { ormError } from '../orm-errors';
import { variantReturning } from '../query-plan-source';
import type { ParsedMutationInput, ParsedRelationMutation } from '../relation-mutations';
import type { AliasedTable } from '../table-scope';
import { type CollectionState, emptyState } from '../types';
import { rowIdentity } from '../written-keys';
import { requireRowsThatCanConflict } from './conflict-keys';
import { CrossJoin } from './cross-join';
import { DeletedRows } from './deleted-rows';
import type { ColumnMapping, NodeId } from './edge';
import { ExistingRowCheck } from './existing-row-check';
import { type CheckRefusals, FilterCheck, filterRefusals } from './filter-check';
import { FilterData, keyCondition } from './filter-data';
import { Find } from './find';
import { Graph } from './graph';
import { addIncludeNodes, identityMissing } from './include-nodes';
import { Insert } from './insert';
import {
  type Builder,
  deleteRows,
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
  type ParentRow,
  rejectForeignKeyWithRelationMutation,
} from './nested-mutations';
import { PayloadData } from './payload-data';
import type { Requires } from './requires';
import { Rows } from './rows';
import {
  createRowOf,
  createRowsOf,
  type MtiCreateContext,
  mappedUpdateRow,
  modelOf,
  updateValuesOf,
  variantCreateRowsOf,
  withUpdateDefaults,
} from './storage-rows';
import { UnionAll } from './union-all';
import { pinsUniqueKey } from './unique-condition';
import { WholeRows } from './whole-rows';

export function updateAllGraph(
  collection: DescribeCollectionRowsOptions,
  set: Readonly<Record<string, unknown>>,
  returns: Returns,
): Graph {
  const { context, state } = collection;
  const b = builderOf(collection);
  if (Object.keys(set).length === 0) {
    b.graph.setResult(
      withIncludeNodes(b, collection, findRows(b, selectRowsAst(collection, state), noInputs)),
    );
    return b.graph;
  }
  if (returns === 'rows') {
    requireIdentityColumnsForIncludes(collection);
  }
  const where = whereOf(collection);
  const readsKeys = returns === 'rows' && identityColumnsOf(collection).length > 0;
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
  set: Readonly<Record<string, unknown>>,
  { filters, links }: KeyFilters,
  returns: Returns,
  where: AnyExpression | undefined,
): NodeId {
  return updateRows(b, modelOf(collection), set, {
    where,
    filters,
    links,
    payloads: [],
    owner: { operation: 'updateAll', modelName: collection.modelName },
    returns,
    shape: shapeOf(collection),
    afterWrite: undefined,
  });
}

export function deleteAllGraph(collection: DescribeCollectionRowsOptions, returns: Returns): Graph {
  const { state } = collection;
  const b = builderOf(collection);
  if (returns === 'count') {
    b.graph.setResult(addDeleteAll(b, collection, { filters: [], links: [] }, whereOf(collection)));
    return b.graph;
  }
  const where = whereOf(collection);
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
  set: Readonly<Record<string, unknown>>,
  keyFilters: KeyFilters,
): void {
  const find = addFindOfFirstRelated(b, collection, 'updateFirst()', keyFilters);
  updateRows(b, modelOf(collection), set, {
    where: whereOf(collection),
    filters: [{ from: find, columns: sameRowColumns(collection) }, ...keyFilters.filters],
    links: keyFilters.links,
    payloads: [],
    owner: { operation: 'updateFirst', modelName: collection.modelName },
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
): NodeId {
  requireIdentityColumns(collection, method);
  return findRows(b, selectIdentityAst(collection, { ...collection.state, limit: 1 }), {
    filter: filters.map(({ from, columns }) => new FilterData(from, columns)),
    requires: [],
    links,
  });
}

export function updateFirstGraph(
  collection: DescribeCollectionRowsOptions,
  data: Readonly<Record<string, unknown>>,
  relationMutations: readonly ParsedRelationMutation[] = [],
): Graph {
  rejectForeignKeyWithRelationMutation(data, relationMutations);
  const { state } = collection;
  const b = builderOf(collection);
  const set = mappedUpdateRow(collection, data);
  const bare = Object.keys(set).length === 0 && relationMutations.length === 0;
  if (!bare) {
    requireIdentityColumns(collection, 'updateFirst()');
    requireIdentityColumnsForIncludes(collection);
  }
  const first = addFindOfFirstRow(b, collection, bare ? selectRowsAst : selectIdentityAst);
  if (first === undefined) {
    return b.graph;
  }
  const { find, where } = first;
  if (bare) {
    b.graph.setResult(withIncludeNodes(b, collection, find));
    return b.graph;
  }

  const model = modelOf(collection);
  const parent: ParentRow = { rowBeforeWrite: find, setValues: set };
  const before = addBeforeWrite(b, model, parent, relationMutations);
  const values = withUpdateDefaults(collection, set, before);
  const owner = { operation: 'updateFirst', modelName: collection.modelName };
  if (Object.keys(values).length === 0 && before.keys.length === 0) {
    addAfterWrite(b, model, { ...parent, node: find }, relationMutations);
    b.graph.setResult(
      state.includes.length === 0 && !before.unlinksAfterWrite
        ? find
        : readBack(b, model, find, identityColumnsOf(collection), {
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
      filters: [{ from: find, columns: sameRowColumns(collection) }],
      links: [],
      payloads: before.keys,
      owner,
      returns: 'rows',
      shape: shapeOf(collection),
      afterWrite: (updated) =>
        addAfterWrite(b, model, { ...parent, node: updated }, relationMutations),
    }),
  );
  return b.graph;
}

export function deleteFirstGraph(collection: DescribeCollectionRowsOptions): Graph {
  const { state } = collection;
  const b = builderOf(collection);
  requireIdentityColumns(collection, 'deleteFirst()');
  const first = addFindOfFirstRow(b, collection, selectRowsAst);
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
  const rows = createRowsOf(collection, data);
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
        modelName: collection.modelName,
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
            modelName: collection.modelName,
          },
        ),
    }),
  );
  return b.graph;
}

export function createGraph(
  collection: DescribeCollectionRowsOptions,
  parsed: ParsedMutationInput,
): Graph {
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
          addFilterCheck(b, collection, inserted, identityColumnsOf(collection), 'create()', {
            operation: 'create',
            modelName: collection.modelName,
          }),
      },
    ),
  );
  return b.graph;
}

export interface NestedVariantCreate {
  readonly graph: Graph;
  readonly keys: readonly KeyFilter[];
  readonly requires: readonly Requires[];
  readonly added: (base: NodeId) => void;
}

export function createAllVariantGraph(
  collection: DescribeCollectionRowsOptions,
  variantTable: AliasedTable,
  mti: MtiCreateContext,
  data: readonly Readonly<Record<string, unknown>>[],
  nested?: NestedVariantCreate,
): Graph {
  const { context, modelName, state } = collection;
  const variantModelName = mti.variant.modelName;
  const rows = variantCreateRowsOf(collection, mti, variantTable, data);
  const { contract } = context;
  const { root } = state.tables;
  const graph = nested?.graph ?? new Graph(contract);
  const keyColumns = resolvePrimaryKeyColumns(
    contract,
    root.storage.namespaceId,
    root.storage.tableName,
  );
  const keyMappings = keyColumns.map(
    (column): ColumnMapping => [
      projectTableColumn(contract, root, column),
      projectTableColumn(contract, variantTable, column),
    ],
  );
  const baseColumns = returningProjection(contract, modelName, root, undefined);
  const variantColumns = variantReturning(contract, variantTable, variantModelName, keyColumns);

  const owner = { operation: 'createAll', modelName };
  const bases: NodeId[] = [];
  const joins = rows.flatMap((row) => {
    const baseInsert = new Insert(
      [insertAst(contract, root, [row.base], undefined).withReturning(baseColumns)],
      owner,
    );
    const base = graph.add(baseInsert, {
      payload: (nested?.keys ?? []).map(({ from, columns }) => new PayloadData(from, columns)),
      state: graph.stateEdgesFor(baseInsert),
      requires: [...(nested?.requires ?? [])],
    });
    const variantInsert = new Insert(
      [insertAst(contract, variantTable, [row.variant], undefined).withReturning(variantColumns)],
      { operation: 'createAll', modelName: variantModelName },
    );
    const variant = graph.add(variantInsert, {
      payload: [new PayloadData(base, keyMappings)],
      state: graph.stateEdgesFor(variantInsert),
    });
    bases.push(base);
    if (nested !== undefined) {
      nested.added(base);
      return [];
    }
    return [
      graph.add(new CrossJoin(), {
        left: new Rows(base, sameColumns(baseColumns)),
        right: new Rows(variant, sameColumns(variantColumns)),
      }),
    ];
  });

  for (const base of bases) {
    addFilterCheck({ graph, context }, collection, base, keyColumns, 'createAll()', owner);
  }

  const [only, ...others] = joins;
  if (only !== undefined && others.length === 0) {
    graph.setResult(only);
  } else if (only !== undefined) {
    const joined = sameColumns([...baseColumns, ...variantColumns]);
    graph.setResult(
      graph.add(new UnionAll(), { rows: joins.map((join) => new Rows(join, joined)) }),
    );
  }
  return graph;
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
  const create = createRowOf(
    context,
    modelOf(collection),
    state.variantValue,
    createData,
    new Map(),
  );
  const update = updateValuesOf(collection, updateData);
  const { contract } = context;
  const { root } = state.tables;
  const b = builderOf(collection);
  requireIdentityColumnsForIncludes(collection);
  const targeted = hasContractCapability(contract, 'db.insertOnConflictTarget');
  if (!targeted) {
    requireOnlyCollidingKey(context, modelOf(collection), create, conflictColumns, 'upsert()');
  }
  const updateSet =
    Object.keys(update).length > 0
      ? updateAssignments(contract, root, update)
      : Object.fromEntries(
          conflictColumns.slice(0, 1).map((column) => [column, ColumnRef.of('excluded', column)]),
        );
  const owner = { operation: 'upsert', modelName: collection.modelName };
  addExistingRowCheck(b, collection, create, conflictColumns, owner);
  const upsert = new Insert(
    [upsertAst(contract, root, create, targeted ? conflictColumns : [], updateSet)],
    owner,
  );
  const upserted = b.graph.add(upsert, { state: b.graph.stateEdgesFor(upsert) });
  const readKey = upsertReadKey(collection, create, conflictColumns);
  addFilterCheck(b, collection, upserted, readKey, 'upsert()', owner);
  addVariantRowCheck(b, collection, upserted, readKey, conflictColumns, owner);
  b.graph.setResult(
    readBack(b, modelOf(collection), upserted, readKey, {
      shape: shapeOf(collection),
      by: 'keys',
      owner,
    }),
  );
  return b.graph;
}

const noInputs = { filter: [], requires: [] };

/** Whether the collection has a filter the caller gave, apart from an STI variant's own discriminator filter, which a create on the variant satisfies by writing the discriminator. */
function hasCallerFilter(state: CollectionState): boolean {
  return state.filters.some((filter) => filter !== state.variantFilter);
}

/**
 * The columns an upsert reads its row back by, for its result and for a filter's check: the row's identity, which the upsert returns, where the contract requires `db.returning`; otherwise its conflict columns, whose values the create gives. A null conflict value matches no row by `=`, so without `db.returning` a filtered upsert with one is refused.
 */
function upsertReadKey(
  collection: DescribeCollectionRowsOptions,
  create: Readonly<Record<string, unknown>>,
  conflictColumns: readonly string[],
): readonly string[] {
  const { context, state, modelName } = collection;
  const identity = identityColumnsOf(collection);
  if (hasContractCapability(context.contract, 'db.returning') && identity.length > 0) {
    return identity;
  }
  if (!hasCallerFilter(state)) {
    return conflictColumns;
  }
  const nullColumn = conflictColumns.find((column) => (create[column] ?? null) === null);
  if (nullColumn !== undefined) {
    throw ormError(
      'ORM.OPERATION_UNSUPPORTED',
      `upsert() through a filtered collection on model "${modelName}" cannot check its row against the filter: its conflict column "${nullColumn}" is null, so the row cannot be read back by its conflict values, and without RETURNING the database does not report the row's key. Give the conflict column a value, or call upsert() on the collection without the filter.`,
      { meta: { method: 'upsert()', model: modelName, reason: 'null-conflict-value' } },
    );
  }
  return conflictColumns;
}

/** Refuses a write through a filtered collection on a contract that does not require interactive transactions: the write and its check run in one, which rolls the write back when a row is outside the filter. */
function requireInteractiveTransactions(
  contract: Contract<SqlStorage>,
  method: string,
  modelName: string,
): void {
  if (interactiveTransactionsAvailable(contract)) {
    return;
  }
  throw ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(
      `\`${method}\` through a filtered collection on model "${modelName}"`,
      ['conn.interactiveTransactions'],
      'It writes the rows, then reads them back with the filter in the same transaction, and rolls the write back when a row is outside the filter.',
    ),
    { meta: { capability: 'conn.interactiveTransactions', method, model: modelName } },
  );
}

/**
 * When the collection has a caller's filter, adds the statement that reads the rows `written` wrote back by `keyColumns` with that filter, and fails when one is outside it. The write and the check run in one transaction, so the failure rolls the write back.
 */
function addFilterCheck(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  written: NodeId,
  keyColumns: readonly string[],
  method: string,
  owner: { readonly operation: string; readonly modelName: string },
): void {
  const { state, modelName } = collection;
  if (!hasCallerFilter(state)) {
    return;
  }
  addCheck(
    b,
    collection,
    {
      filters: state.filters,
      variantValue: state.variantValue,
      variantFilter: state.variantFilter,
    },
    { written, keyColumns, method, owner },
    filterRefusals(method, modelName),
  );
}

/**
 * Adds the check that the row an upsert on a variant wrote is a row of the variant. The variants share the model's key, so the upsert's conflict values can be held by a row of another variant, which the upsert would otherwise update. A caller's filter is checked before the upsert, by `addExistingRowCheck`, so this check is added only without one.
 */
function addVariantRowCheck(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  written: NodeId,
  keyColumns: readonly string[],
  conflictColumns: readonly string[],
  owner: { readonly operation: string; readonly modelName: string },
): void {
  const { context, modelName, namespaceId, state } = collection;
  const { variantFilter, variantValue } = state;
  const variant =
    variantValue === undefined
      ? undefined
      : resolvePolymorphismInfo(context.contract, namespaceId, modelName)?.variants.get(
          variantValue,
        );
  if (variant === undefined || variantFilter === undefined || hasCallerFilter(state)) {
    return;
  }
  const variantModel = variant.modelName;
  const conflict = conflictColumns.join(', ');
  addCheck(
    b,
    collection,
    { filters: [variantFilter], variantValue, variantFilter },
    { written, keyColumns, method: 'upsert()', owner },
    {
      outside: () =>
        ormError(
          'ORM.VARIANT_KEY_CONFLICT',
          `upsert() on variant "${variantModel}" of model "${modelName}" found its conflict values (${conflict}) on a row of another variant, so it wrote nothing`,
          {
            why: `The variants of model "${modelName}" share its key, and upsert() on a variant may only create or update a row of that variant. The database checked the row the upsert wrote in the same transaction and rolled the upsert back.`,
            fix: `Give conflict values no row of another variant holds, or update that row through "${modelName}" without variant().`,
            meta: { operation: 'upsert', model: modelName, variant: variantModel },
          },
        ),
      noTransaction: () =>
        ormError(
          'ORM.OPERATION_UNSUPPORTED',
          `upsert() on variant "${variantModel}" of model "${modelName}" needs a transaction, to roll the upsert back when its conflict values are on a row of another variant, and the queryable it runs on cannot open one`,
          {
            meta: {
              method: 'upsert()',
              model: modelName,
              variant: variantModel,
              reason: 'no-transaction',
            },
          },
        ),
    },
  );
}

function addCheck(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  condition: Pick<CollectionState, 'filters' | 'variantValue' | 'variantFilter'>,
  {
    written,
    keyColumns,
    method,
    owner,
  }: {
    readonly written: NodeId;
    readonly keyColumns: readonly string[];
    readonly method: string;
    readonly owner: { readonly operation: string; readonly modelName: string };
  },
  refusals: CheckRefusals,
): void {
  const { context, modelName } = collection;
  const model = modelOf(collection);
  const { root } = model.tables;
  if (keyColumns.length === 0) {
    const table = root.storage.tableName;
    throw ormError(
      'ORM.ROW_IDENTITY_MISSING',
      `Cannot check ${method} through a filtered collection of model "${modelName}": table "${table}" has no primary key, and no unique constraint whose columns are all NOT NULL, to read the written rows back by.`,
      { meta: { model: modelName, table, method } },
    );
  }
  requireInteractiveTransactions(context.contract, method, modelName);
  const ast = selectAstOf(
    context,
    model,
    { ...emptyState(model.tables), ...condition },
    'identity',
  );
  const mappings = projectTableColumns(context.contract, root, keyColumns).map(
    (column): ColumnMapping => [column, column],
  );
  const check = new FilterCheck(ast, mappings, owner, refusals);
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
  if (!hasCallerFilter(state)) {
    return;
  }
  const { contract } = context;
  requireInteractiveTransactions(contract, 'upsert()', collection.modelName);
  const model = modelOf(collection);
  const { root } = model.tables;
  const columns = projectTableColumns(contract, root, conflictColumns);
  const condition = keyCondition(
    columns.map((column): ColumnMapping => [column, column]),
    create,
  );
  const locked = (ast: SelectAst) =>
    hasContractCapability(contract, 'db.forUpdate')
      ? ast.withLocking([LockingClause.of('forUpdate', { of: [root.alias] })])
      : ast;
  const existing = locked(
    SelectAst.from(root.tableSource(contract)).withProjection(columns).withWhere(condition),
  );
  const filtered = selectAstOf(
    context,
    model,
    {
      ...emptyState(model.tables),
      filters: state.filters,
      variantValue: state.variantValue,
      variantFilter: state.variantFilter,
    },
    'identity',
  );
  const inside = locked(
    filtered.withWhere(
      filtered.where === undefined ? condition : AndExpr.of([filtered.where, condition]),
    ),
  );
  const check = new ExistingRowCheck(existing, inside, owner);
  b.graph.add(check, { state: b.graph.stateEdgesFor(check), requires: [] });
}

/** Refuses a filtered `createAndCount()` of several rows whose keys the database generates on a contract without `db.returning`: the check reads the rows back by their keys, and the database reports a generated key only for a one-row insert. `createAll()` of such rows is refused for the same reason, so it is no way around. */
function requireKeysToCheckCountedRows(
  collection: DescribeCollectionRowsOptions,
  rows: readonly Readonly<Record<string, unknown>>[],
): void {
  const { context, state, modelName } = collection;
  if (
    !hasCallerFilter(state) ||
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
  if (!hasCallerFilter(state) || hasContractCapability(context.contract, 'db.returning')) {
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

function addFindOfFirstRow(
  b: Builder,
  collection: DescribeCollectionRowsOptions,
  select: typeof selectIdentityAst,
): { readonly find: NodeId; readonly where: AnyExpression | undefined } | undefined {
  const { context, state } = collection;
  checkLimitOffset('limit', state.limit);
  if (state.limit === 0) {
    return undefined;
  }
  const where = whereOf(collection);
  if (
    state.offset === undefined &&
    state.cursor === undefined &&
    pinsUniqueKey(context.contract, state.tables.root, where)
  ) {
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
