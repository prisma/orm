import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { AnyExpression } from '@internal/sql-relational-core/ast';
import { hasContractCapability } from '../collection-contract';
import type { CollectionState } from '../types';
import type { Graph } from './graph';
import { type ReadOfWrittenRows, type Write, writeReporting } from './read-back-rule';
import { pinsUniqueKey } from './unique-condition';

/** The parts of a collection's state that give the lookup of `updateFirst()` a clause besides its condition. */
const lookupClauses = [
  'limit',
  'offset',
  'cursor',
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

/** Whether `foldRule` would fold the lookup of the row that `updateFirst()` changes, when no other step reads that row. */
export function skipsLookupOfUpdateFirst(
  contract: Contract<SqlStorage>,
  state: CollectionState,
  where: AnyExpression | undefined,
): boolean {
  return (
    hasContractCapability(contract, 'db.returning') &&
    state.tables.variants.size === 0 &&
    lookupClauses.every((clause) => state[clause] === undefined) &&
    pinsUniqueKey(contract, state.tables.root, where)
  );
}
