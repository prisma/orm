import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { Delete } from './delete';
import { Requires } from './requires';
import { foldsIntoCondition, keyEdgeFromFind, readsTableAsFound } from './rule-patterns';
import type { Rule } from './rules';
import { Update } from './update';

/**
 * A write returning rows first finds the rows matching the caller's condition and then limits the write to their keys, so that on a database without `RETURNING` the write changes exactly the rows the call reports.
 *
 * With `RETURNING` the write reports the rows it changed itself, so the keys are not needed: the write runs on the caller's condition alone. When another node already reads the found rows, not only waits for them, the call reports those rows, so the write keeps their keys.
 *
 * This rule decides for `updateFirst()` by a unique key with nested writes that only wait for the row. Most other lookups that it would fold are never built: see `skipped-steps.ts`. Those that still are, and that it folds, are the lookups of `updateFirst()` and `deleteFirst()` by a unique key with a `limit()`, and of `updateFirst()` by a unique key on a variant in the base table when another variant has a table of its own.
 */
export function foldRule(contract: Contract<SqlStorage>): Rule {
  return (graph, node, inputs) => {
    if (!(node instanceof Update || node instanceof Delete)) {
      return undefined;
    }
    const { table, where } = node.ast;
    const read = keyEdgeFromFind(graph, contract, table, inputs);
    if (
      read === undefined ||
      graph.readersOf(read.id).some(({ edge }) => !(edge instanceof Requires)) ||
      !foldsIntoCondition(graph, read, where) ||
      !readsTableAsFound(graph, inputs, read, table)
    ) {
      return undefined;
    }
    return { node, inputs: { ...inputs, filter: [] }, standsFor: undefined };
  };
}
