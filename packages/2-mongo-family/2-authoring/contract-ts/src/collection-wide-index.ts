import type { IndexNode } from './contract-definition';

/** An index on a variant that covers the whole collection and gets no variant condition. Only `addRelationIndexes` makes one, so the type a source writes does not have it. */
export interface CollectionWideIndexNode extends IndexNode {
  readonly coversCollection: true;
}

export function isCollectionWide(index: IndexNode): index is CollectionWideIndexNode {
  return 'coversCollection' in index && index.coversCollection === true;
}
