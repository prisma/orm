import { modelSourceNamed } from '@internal/sql-contract/family-wiring';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { InvariantError } from '@internal/utils/invariant-error';
import { type HiddenColumns, readsNoRows, relatedReadsOf } from '../collection-dispatch';
import { hasTrait } from '../column-codec';
import type { KeyList } from '../key-list';
import { projectTableColumns } from '../mutation-statements';
import { ormError } from '../orm-errors';
import { relatedRowsSelect } from '../query-plan-select';
import type { CollectionState, IncludeExpr } from '../types';
import type { ColumnMapping, NodeId } from './edge';
import { FindRelated } from './find-related';
import type { Graph } from './graph';
import type { Builder, Model } from './model-statements';
import { type Nest, NestJoin } from './nest-join';
import { IdentityMatch, ListMatch } from './parent-match';
import { Rows } from './rows';
import { WholeRows } from './whole-rows';

type ParentModel = Pick<Model, 'modelName' | 'tables'>;

/** Reads the rows of each include one query per relation, matched to the parent rows by the identity the database enforces, or without one by the values of the relation's columns. */
export function addIncludeNodes(
  b: Builder,
  parent: NodeId,
  parentModel: ParentModel,
  includes: readonly IncludeExpr[],
): NodeId {
  const reads = includes.flatMap(relatedReadsOf).filter((read) => !readsNoRows(read));
  if (reads.length === 0) {
    return parent;
  }
  const { graph, context } = b;
  const { contract } = context;
  const { tables } = parentModel;
  const children = reads.map(({ name, include }) => {
    const { ast, parentKey, keyList, identity } = relatedRowsSelect(
      contract,
      context.aggregateDescriptors,
      tables,
      include,
    );
    if (keyList !== undefined) {
      requireComparable(context, parentModel, include.relationName, keyList);
    }
    const match =
      keyList === undefined
        ? new IdentityMatch(
            projectTableColumns(contract, tables.root, identity).map(
              (item): ColumnMapping => [item, item],
            ),
          )
        : new ListMatch(keyList);
    const found = new FindRelated(ast, match);
    const read = graph.add(found, {
      keys: new Rows(parent, match.keyColumns),
      state: graph.stateEdgesFor(found),
    });
    const nest: Nest = {
      name,
      by: keyList === undefined ? { identity } : { numbered: keyList.columns },
      parentKey,
    };
    const rows =
      include.scalar === undefined
        ? addIncludeNodes(
            b,
            read,
            { modelName: include.relatedModelName, tables: include.nested.tables },
            include.nested.includes,
          )
        : read;
    return { rows, nest };
  });
  return graph.add(new NestJoin(children.map(({ nest }) => nest)), {
    left: new WholeRows(parent),
    children: children.map(({ rows }) => new WholeRows(rows)),
  });
}

/** Refuses a relation on a column whose type the database can't compare, or not with a value Prisma sends, because its rows could go missing without an error. */
function requireComparable(
  context: ExecutionContext,
  { modelName, tables }: ParentModel,
  include: string,
  keyList: KeyList,
): void {
  const column = keyList.columns.find(
    ({ decoded: { codec } }) =>
      codec !== undefined && (codec.many === true || !hasTrait(context, codec.codecId, 'equality')),
  )?.decoded.alias;
  if (column === undefined) return;
  const { namespaceId, tableName } = tables.root.storage;
  const isView =
    modelSourceNamed(context.contract.storage, namespaceId, tableName)?.entityKind === 'view';
  const reason = isView
    ? `"${tableName}" is a view`
    : `table "${tableName}" has no primary key, and no unique constraint whose columns are all NOT NULL`;
  throw ormError(
    'ORM.ROW_IDENTITY_MISSING',
    `Cannot load include "${include}" of model "${modelName}": ${reason}, so the included rows are matched by the relation's columns, and values of column "${column}" can't be compared for equality.`,
    {
      fix: `${isView ? 'Relate' : 'Add a primary key to the table, relate'} the models by a column of another type, or query the related model separately.`,
      meta: { model: modelName, [isView ? 'view' : 'table']: tableName, include, column },
    },
  );
}

/** A write needs the identity of its rows to return them with includes. */
export function identityMissing({ modelName, tables }: ParentModel, include: string) {
  const { tableName } = tables.root.storage;
  return ormError(
    'ORM.ROW_IDENTITY_MISSING',
    `Cannot load include "${include}" of model "${modelName}": table "${tableName}" has no primary key, and no unique constraint whose columns are all NOT NULL, to match the included rows to their parent rows by.`,
    { meta: { model: modelName, table: tableName, include } },
  );
}

/** The columns each level of a read with includes read only to match rows to their parents, which the caller did not select. */
export function hiddenColumnsOf(graph: Graph, id: NodeId, state: CollectionState): HiddenColumns {
  const node = graph.nodeAt(id);
  if (!(node instanceof NestJoin)) {
    return { columns: unselectedColumnsReadFrom(graph, id, state), nested: new Map() };
  }
  const { left, children } = graph.inputsOf(id);
  const childEdges = [children ?? []].flat();
  const [parentEdge] = [left ?? []].flat();
  if (parentEdge === undefined) {
    throw new InvariantError(`NestJoin ${id} has no parent rows`);
  }
  const readStates = new Map(
    state.includes.flatMap(relatedReadsOf).map(({ name, include }) => [name, include.nested]),
  );
  return {
    columns: unselectedColumnsReadFrom(graph, parentEdge.from, state),
    nested: new Map(
      node.nests.flatMap((nest, index) => {
        const edge = childEdges[index];
        const nestedState = readStates.get(nest.name);
        return edge === undefined || nestedState === undefined
          ? []
          : [[nest.name, hiddenColumnsOf(graph, edge.from, nestedState)] as const];
      }),
    ),
  };
}

function unselectedColumnsReadFrom(
  graph: Graph,
  id: NodeId,
  state: CollectionState,
): readonly string[] {
  const { selectedFields } = state;
  return graph
    .columnsReadFrom(id)
    .map((column) => column.alias)
    .filter((column) => selectedFields !== undefined && !selectedFields.includes(column));
}
