import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { hasContractCapability } from '../collection-contract';
import type { CollectionState } from '../types';
import type { Graph } from './graph';
import { type ReadOfWrittenRows, type Write, writeReporting } from './read-back-rule';

/** The parts of a collection's state that keep the lookup of a row named by a unique key: `limit(0)` finds no row, and the others stay in the lookup's statement, so `foldRule` keeps it. */
const lookupClauses = [
  'limit',
  'distinct',
  'distinctOn',
  'locking',
] as const satisfies readonly (keyof CollectionState)[];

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
    lookupClauses.every((clause) => state[clause] === undefined)
  );
}
