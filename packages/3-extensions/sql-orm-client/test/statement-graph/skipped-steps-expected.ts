import type { Step } from './skipped-steps-switch';

export const stepsLeftOutBy: Record<string, readonly Step[]> = {
  create: ['readBack'],
  createAll: ['readBack'],
  createAndCount: [],
  upsert: ['readBack'],
  updateFirst: ['lookupOfUpdateFirst', 'readBack'],
  updateAll: ['lookupOfUpdateAll', 'readBack'],
  updateAndCount: [],
  deleteFirst: ['lookupOfDelete'],
  deleteAll: ['lookupOfDelete'],
  deleteAndCount: [],
};

/** The operations of which some case runs a write whose `State` nodes were left out. */
export const operationsWithoutStates = {
  withReturning: [
    'create',
    'createAll',
    'createAndCount',
    'updateFirst',
    'updateAll',
    'updateAndCount',
  ],
  /** Without `RETURNING`, a write that returns rows needs a second node, which reads them back. A table without a key has no read-back, so there the write is the single node. `updateFirst()` on such a table is refused. */
  withoutReturning: ['create', 'createAll', 'createAndCount', 'updateAll', 'updateAndCount'],
};
