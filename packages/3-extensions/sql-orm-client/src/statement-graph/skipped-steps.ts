import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ProjectionItem } from '@internal/sql-relational-core/ast';
import { invariant } from '@internal/utils/assertions';
import { hasContractCapability } from '../collection-contract';
import { columnsReadWithoutJoins } from '../query-plan-select';
import type { CollectionState } from '../types';
import type { Graph } from './graph';
import { type ReadOfWrittenRows, type Write, writeReporting } from './read-back-rule';
import { clausesBesidesCondition } from './rule-patterns';

/** The write that `readBackRule` would fold a read of its rows into, so that the read is never built. */
export function writeReadBackBy(
  graph: Graph,
  contract: Contract<SqlStorage>,
  read: ReadOfWrittenRows,
): Write | undefined {
  return hasContractCapability(contract, 'db.returning')
    ? writeReporting(graph, contract, read)
    : undefined;
}

/** Whether `foldRule` would fold the lookup of the keys that `updateAll()` changes, which reads nothing but its condition. */
export function skipsLookupOfUpdateAll(contract: Contract<SqlStorage>): boolean {
  return hasContractCapability(contract, 'db.returning');
}

/** Whether `foldRule` would fold the lookup of the row that `updateFirst()` changes, when no other step reads that row. `byUniqueKey` says whether the call names the row by a unique key. */
export function skipsLookupOfUpdateFirst(
  contract: Contract<SqlStorage>,
  state: CollectionState,
  byUniqueKey: boolean,
): boolean {
  return (
    byUniqueKey &&
    hasContractCapability(contract, 'db.returning') &&
    state.tables.variants.size === 0 &&
    readsByConditionOnly(state)
  );
}

/**
 * The columns that `foldRule` and `deleteRule` would make a delete return in place of the lookup of its rows, when they would fold that lookup.
 *
 * The delete then removes every row that matches the call's condition. `everyMatch` says whether the call means that: `deleteAll()` always does, `deleteFirst()` only when the condition names one row by a unique key.
 */
export function columnsReturnedByDelete(
  contract: Contract<SqlStorage>,
  modelName: string,
  state: CollectionState,
  everyMatch: boolean,
): readonly ProjectionItem[] | undefined {
  if (!everyMatch) {
    return undefined;
  }
  invariant(
    state.cursor === undefined,
    'a delete of every matching row has a cursor, which is not part of its condition, so it would also remove the rows before the cursor; refuse the call or choose the rows with a read',
  );
  return hasContractCapability(contract, 'db.returning') &&
    state.includes.length === 0 &&
    readsByConditionOnly(state)
    ? columnsReadWithoutJoins(contract, modelName, state)
    : undefined;
}

function readsByConditionOnly(state: CollectionState): boolean {
  return clausesBesidesCondition.every((clause) => state[clause] === undefined);
}
