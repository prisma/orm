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
export const operationsThatCanRunWithoutStates = {
  withReturning: [
    'create',
    'createAll',
    'createAndCount',
    'updateFirst',
    'updateAll',
    'updateAndCount',
  ],
  /** `create`, `createAll` and `updateAll` are here only because of tables without a key. For other tables, a second node reads the rows back. `updateFirst` is missing, because it is refused for a table without a key. */
  withoutReturning: ['create', 'createAll', 'createAndCount', 'updateAll', 'updateAndCount'],
};
