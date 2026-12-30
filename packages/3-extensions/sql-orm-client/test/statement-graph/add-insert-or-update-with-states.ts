import type { NodeId } from '../../src/statement-graph/edge';
import type { Graph, InsertOrUpdateInputs } from '../../src/statement-graph/graph';
import type { Insert } from '../../src/statement-graph/insert';
import type { Slots } from '../../src/statement-graph/node';
import type { Update } from '../../src/statement-graph/update';

/** Stands in for `Graph.addInsertOrUpdate` in a test, and never leaves the `State` nodes out. */
export function addInsertOrUpdateWithStates(
  this: Graph,
  node: Insert | Update,
  inputs: InsertOrUpdateInputs,
): NodeId {
  return this.add<Slots>(node, { ...inputs, state: this.stateEdgesFor(node, inputs.link) });
}
