import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { TableSource } from '@internal/sql-relational-core/ast';
import { storageOf } from './changed-by';
import { Delete } from './delete';
import type { ColumnMapping, NodeId } from './edge';
import { FilterData } from './filter-data';
import { Find } from './find';
import { FindByKeys } from './find-by-keys';
import type { Graph } from './graph';
import { Insert } from './insert';
import type { Node } from './node';
import { Rows } from './rows';
import { conditionOnlyReadOf, readsByKey, sameTable, stateEdgeOf } from './rule-patterns';
import type { Rule } from './rules';
import { Update } from './update';

export type Write = Insert | Update | Delete;

/** A read of the rows that `write` wrote to `table`. It finds them by the values that `columns` have in the written rows. */
export interface ReadOfWrittenRows {
  readonly table: TableSource;
  readonly columns: readonly ColumnMapping[];
  readonly write: NodeId;
}

/**
 * Writes that return rows (`create()`, `createAll()`, `updateFirst()`, `updateAll()`, `upsert()`) read the rows back after writing them, because on a database without `RETURNING` a write does not report what it wrote.
 *
 * With `RETURNING` the write reports those rows itself, so the read-back is not needed. A read-back that loads includes stays, since `RETURNING` cannot load related rows.
 *
 * At present this rule never applies in production. The functions that build the graph of a call first ask `writeReadBackBy` in `skipped-steps.ts` whether the write can return the rows itself, and add no read-back when it can. The rule stays for two reasons: it catches a later builder that adds one without asking, and `skipped-steps-cases.ts` in the tests uses it to check that every write gives the same result whether or not its read-back is built.
 */
export function readBackRule(contract: Contract<SqlStorage>): Rule {
  return (graph, node, inputs) => {
    if (!(node instanceof Find || node instanceof FindByKeys)) {
      return undefined;
    }
    const table = node.ast.where === undefined ? conditionOnlyReadOf(node.ast) : undefined;
    const { state, ...data } = inputs;
    const [edge, ...others] = Object.values(data).flatMap((slot) => [slot ?? []].flat());
    if (
      table === undefined ||
      others.length > 0 ||
      !(edge instanceof FilterData || edge instanceof Rows)
    ) {
      return undefined;
    }
    const write = writeOfRowsReadByKey(graph, contract, {
      table,
      columns: edge.columns,
      write: edge.from,
    });
    const stateReadId = stateEdgeOf([state ?? []].flat(), table)?.from;
    if (
      write === undefined ||
      stateReadId === undefined ||
      ![graph.inputsOf(stateReadId)['write'] ?? []].flat().some(({ from }) => from === edge.from)
    ) {
      return undefined;
    }
    graph.replace(edge.from, write.withReturning(node.returns));
    return edge.from;
  };
}

/** The write that `read` names, if the read is by a unique key of the table written to and no later node can have changed that table. Such a write can return the rows itself with `RETURNING`, so no read is needed. The caller has to check first that the contract requires `db.returning`. */
export function findWriteToFoldReadInto(
  graph: Graph,
  contract: Contract<SqlStorage>,
  read: ReadOfWrittenRows,
): Write | undefined {
  const write = writeOfRowsReadByKey(graph, contract, read);
  return write !== undefined && graph.isLastToChange(read.write, storageOf(read.table))
    ? write
    : undefined;
}

/** The write that `read` names, or undefined when it wrote to another table or the read is not by a unique key. */
function writeOfRowsReadByKey(
  graph: Graph,
  contract: Contract<SqlStorage>,
  { table, columns, write: id }: ReadOfWrittenRows,
): Write | undefined {
  const write = graph.nodeAt(id);
  return isWriteTo(write, table) && readsByKey(contract, table, columns) ? write : undefined;
}

function isWriteTo(node: Node | undefined, table: TableSource): node is Write {
  return (
    (node instanceof Insert || node instanceof Update || node instanceof Delete) &&
    node.statements.every((ast) => ast.kind !== 'select' && sameTable(ast.table, table))
  );
}
