import {
  type AnyExpression,
  type JoinAst,
  type ProjectionItem,
  SelectAst,
  type TableSource,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import {
  hasContractCapability,
  resolveRowIdentityColumns,
  supportsDefaultInInsert,
} from '../collection-contract';
import type { CollectionTables } from '../collection-tables';
import { loadsIncludesPerRelation } from '../include-strategy';
import {
  deleteAst,
  groupRowsByColumnSignature,
  type InsertConflict,
  insertAst,
  projectTableColumns,
  returningProjection,
  updateAst,
} from '../mutation-statements';
import { collectionSelectAst, collectionSelectWithIncludesAst } from '../query-plan-select';
import type { AliasedTable } from '../table-scope';
import { type CollectionState, emptyState } from '../types';
import type { WrittenRowOwner } from '../written-keys';
import { Delete } from './delete';
import type { ColumnMapping, NodeId } from './edge';
import { FilterData } from './filter-data';
import { Find } from './find';
import { FindByKeys } from './find-by-keys';
import { type Graph, trialLazy, trialShort } from './graph';
import { addIncludeNodes } from './include-nodes';
import { Insert } from './insert';
import { JunctionFilterData } from './junction-filter-data';
import type { JunctionWrite } from './junction-write';
import { PayloadData } from './payload-data';
import type { Requires } from './requires';
import { Rows } from './rows';
import { writeReadBackBy } from './skipped-steps';
import { Update } from './update';

export interface Model {
  readonly namespaceId: string;
  readonly modelName: string;
  readonly tables: CollectionTables;
}

export interface KeyFilter {
  readonly from: NodeId;
  readonly columns: readonly ColumnMapping[];
}

export interface JunctionFilter extends KeyFilter {
  readonly junction: TableSource;
  /** Tables joined to `junction`, when its rows reach the target through another table. */
  readonly joins?: readonly JoinAst[];
  readonly targets: readonly ColumnMapping[];
}

export interface KeyFilters {
  readonly filters: readonly KeyFilter[];
  readonly links: readonly JunctionFilter[];
}

export interface Builder {
  readonly graph: Graph;
  readonly context: ExecutionContext;
}

export type Returns = 'rows' | 'count';

export interface Shape {
  readonly selectedFields: readonly string[] | undefined;
  readonly includes: CollectionState['includes'];
  readonly variantValue: string | undefined;
}

export const allColumns: Shape = {
  selectedFields: undefined,
  includes: [],
  variantValue: undefined,
};

export interface InsertWrite {
  readonly conflict: InsertConflict | undefined;
  readonly keys: readonly KeyFilter[];
  readonly junction: JunctionWrite | undefined;
  readonly requires: readonly Requires[];
  readonly owner: WrittenRowOwner;
  readonly returning?: readonly ProjectionItem[] | undefined;
}

export function addInsert(
  { graph, context }: Builder,
  table: AliasedTable,
  rows: readonly Record<string, unknown>[],
  { conflict, keys, junction, requires, owner, returning }: InsertWrite,
): NodeId {
  const { contract } = context;
  const groups = supportsDefaultInInsert(contract) ? [rows] : groupRowsByColumnSignature(rows);
  const inserted = new Insert(
    groups.map((group) => insertAst(contract, table, group, conflict, returning)),
    owner,
    junction,
  );
  if (trialLazy && graph.isEmpty && keys.length === 0 && requires.length === 0) {
    return graph.addLone(inserted);
  }
  return graph.add(inserted, {
    payload: keys.map(({ from, columns }) => new PayloadData(from, columns)),
    state: graph.stateEdgesFor(inserted),
    requires: [...requires],
  });
}

export interface RowsRead {
  readonly returns: Returns;
  readonly shape: Shape;
  readonly afterWrite: ((written: NodeId) => void) | undefined;
}

export interface InsertRows extends RowsRead, Omit<InsertWrite, 'junction'> {}

export function insertRows(
  b: Builder,
  model: Model,
  rows: readonly Record<string, unknown>[],
  { conflict, keys, requires, owner, returns, shape, afterWrite }: InsertRows,
): NodeId {
  const reported =
    trialShort &&
    b.graph.isEmpty &&
    conflict === undefined &&
    keys.length === 0 &&
    requires.length === 0 &&
    returns === 'rows' &&
    afterWrite === undefined &&
    reportsRows(b, model, shape);
  const inserted = addInsert(b, model.tables.root, rows, {
    conflict,
    keys,
    junction: undefined,
    requires,
    owner,
    returning: reported
      ? returningProjection(
          b.context.contract,
          model.modelName,
          model.tables.root,
          shape.selectedFields,
        )
      : undefined,
  });
  if (reported && b.graph.isLone(inserted)) return inserted;
  if (conflict !== undefined && 'link' in conflict) {
    if (afterWrite === undefined && returns === 'count') {
      return inserted;
    }
    const linked = readBack(b, model, inserted, conflict.columns, { shape, by: 'keys', owner });
    afterWrite?.(linked);
    return returns === 'count' ? inserted : linked;
  }
  afterWrite?.(inserted);
  return readBackRows(b, model, inserted, { returns, shape, by: 'keys', owner });
}

/** Whether a write of this model's own table can report the rows that `readBack` would read. */
function reportsRows({ context: { contract } }: Builder, model: Model, shape: Shape): boolean {
  const { root, variants } = model.tables;
  const { namespaceId, tableName } = root.storage;
  return (
    shape.includes.length === 0 &&
    (shape.variantValue === undefined ? variants.size === 0 : !variants.has(shape.variantValue)) &&
    hasContractCapability(contract, 'db.returning') &&
    resolveRowIdentityColumns(contract, namespaceId, tableName).length > 0
  );
}

export interface DeleteRows extends KeyFilters {
  readonly where: AnyExpression | undefined;
}

export interface UpdateRows extends RowsRead, DeleteRows {
  readonly payloads: readonly KeyFilter[];
  readonly owner: WrittenRowOwner;
}

export function updateRows(
  b: Builder,
  model: Model,
  values: Readonly<Record<string, unknown>>,
  { where, filters, links, payloads, owner, returns, shape, afterWrite }: UpdateRows,
): NodeId {
  const { graph, context } = b;
  const reported =
    trialShort &&
    graph.isEmpty &&
    filters.length === 0 &&
    links.length === 0 &&
    payloads.length === 0 &&
    returns === 'rows' &&
    afterWrite === undefined &&
    reportsRows(b, model, shape);
  const update = new Update(
    updateAst(
      context.contract,
      model.tables,
      values,
      where,
      reported
        ? returningProjection(
            context.contract,
            model.modelName,
            model.tables.root,
            shape.selectedFields,
          )
        : undefined,
    ),
    owner,
  );
  const lone =
    trialLazy &&
    graph.isEmpty &&
    filters.length === 0 &&
    links.length === 0 &&
    payloads.length === 0;
  const link = links.map(linkEdge);
  const updated = lone
    ? graph.addLone(update)
    : graph.add(update, {
        filter: filters.map(({ from, columns }) => new FilterData(from, columns)),
        link,
        payload: payloads.map(({ from, columns }) => new PayloadData(from, columns)),
        state: graph.stateEdgesFor(update, link),
      });
  if (reported && graph.isLone(updated)) return updated;
  afterWrite?.(updated);
  return readBackRows(b, model, updated, { returns, shape, by: 'filter', owner });
}

export function deleteRows(
  { graph, context }: Builder,
  tables: CollectionTables,
  { where, filters, links }: DeleteRows,
): NodeId {
  const deleted = new Delete(deleteAst(context.contract, tables, where));
  const link = links.map(linkEdge);
  return graph.add(deleted, {
    filter: filters.map(({ from, columns }) => new FilterData(from, columns)),
    link,
    state: graph.stateEdgesFor(deleted, link),
  });
}

function linkEdge({ from, columns, junction, joins, targets }: JunctionFilter): JunctionFilterData {
  return new JunctionFilterData(from, columns, junction, targets, joins);
}

export function findRows(
  { graph }: Builder,
  ast: SelectAst,
  {
    filter,
    requires,
    links = [],
  }: {
    readonly filter: FilterData[];
    readonly requires: Requires[];
    readonly links?: readonly JunctionFilter[];
  },
): NodeId {
  const find = new Find(ast);
  const link = links.map(linkEdge);
  return graph.add(find, { filter, link, state: graph.stateEdgesFor(find, link), requires });
}

export interface ReadBack {
  readonly shape: Shape;
  readonly by: 'keys' | 'filter';
  readonly owner: WrittenRowOwner;
}

export function readBack(
  b: Builder,
  model: Model,
  written: NodeId,
  keyColumns: readonly string[],
  { shape, by, owner }: ReadBack,
): NodeId {
  const { graph, context } = b;
  const { contract } = context;
  const { root, variants } = model.tables;
  const { selectedFields, variantValue } = shape;
  const perRelation = loadsIncludesPerRelation(contract, shape.includes);
  const includes = perRelation ? [] : shape.includes;
  const variantJoins = variantValue === undefined ? variants.size > 0 : variants.has(variantValue);
  const readsTableOnly = includes.length === 0 && !variantJoins;
  const mappings = projectTableColumns(contract, root, keyColumns).map(
    (column): ColumnMapping => [column, column],
  );
  const write = readsTableOnly
    ? writeReadBackBy(graph, contract, {
        table: root.tableSource(contract),
        columns: mappings,
        write: written,
        state: graph.isLone(written) ? undefined : graph.latestStateOf(root.storage),
      })
    : undefined;
  if (write !== undefined) {
    graph.replace(
      written,
      write.withReturning(returningProjection(contract, model.modelName, root, selectedFields)),
    );
    return perRelation ? addIncludeNodes(b, written, model, shape.includes) : written;
  }
  const ast = readsTableOnly
    ? SelectAst.from(root.tableSource(contract)).withProjection(
        returningProjection(contract, model.modelName, root, selectedFields),
      )
    : selectAstOf(
        context,
        model,
        { ...emptyState(model.tables), selectedFields, includes, variantValue },
        'selection',
      );
  const found =
    by === 'filter'
      ? findRows(b, ast, { filter: [new FilterData(written, mappings)], requires: [] })
      : addFindByKeys(graph, new FindByKeys(ast, mappings, owner), written, mappings);
  return perRelation ? addIncludeNodes(b, found, model, shape.includes) : found;
}

function addFindByKeys(
  graph: Graph,
  found: FindByKeys,
  written: NodeId,
  mappings: readonly ColumnMapping[],
): NodeId {
  return graph.add(found, { keys: new Rows(written, mappings), state: graph.stateEdgesFor(found) });
}

function readBackRows(
  b: Builder,
  model: Model,
  written: NodeId,
  { returns, shape, by, owner }: ReadBack & { readonly returns: Returns },
): NodeId {
  const { namespaceId, tableName } = model.tables.root.storage;
  const identity = resolveRowIdentityColumns(b.context.contract, namespaceId, tableName);
  return returns === 'count' || identity.length === 0
    ? written
    : readBack(b, model, written, identity, { shape, by, owner });
}

export type SelectedColumns = 'identity' | 'selection';

export function selectAstOf(
  context: ExecutionContext,
  model: Model,
  state: CollectionState,
  columns: SelectedColumns,
): SelectAst {
  const { contract } = context;
  const { modelName, tables } = model;
  if (columns === 'identity') {
    const { namespaceId, tableName } = tables.root.storage;
    return collectionSelectAst(contract, modelName, {
      ...state,
      includes: [],
      selectedFields: resolveRowIdentityColumns(contract, namespaceId, tableName),
    });
  }
  if (state.includes.length === 0) {
    return collectionSelectAst(contract, modelName, state);
  }
  return collectionSelectWithIncludesAst(contract, context.aggregateDescriptors, modelName, state);
}
