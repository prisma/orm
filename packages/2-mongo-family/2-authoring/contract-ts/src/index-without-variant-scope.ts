import type { IndexNode } from './contract-definition';

/** An index on a variant that covers the whole collection and gets no variant condition. Only `addRelationIndexes` makes one, so the type a source writes does not have it. */
export interface IndexNodeWithoutVariantScope extends IndexNode {
  readonly ignoresVariantScope: true;
}

export function ignoresVariantScope(index: IndexNode): index is IndexNodeWithoutVariantScope {
  return 'ignoresVariantScope' in index && index.ignoresVariantScope === true;
}
