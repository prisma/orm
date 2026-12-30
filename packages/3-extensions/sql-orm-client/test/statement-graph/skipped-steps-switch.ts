export type Step = 'readBack' | 'lookupOfUpdateAll' | 'lookupOfUpdateFirst' | 'lookupOfDelete';
type Steps = typeof import('../../src/statement-graph/skipped-steps');

export const route = { full: false, ranWithoutStates: false, skipped: new Set<string>() };

/** The module that decides which steps to leave out, able to leave out none. A test file mocks the module with it, so this file imports none of the code under test. */
export function switchable(steps: Steps) {
  const unlessFull = <Args extends unknown[], Skip>(
    step: Step,
    decide: (...args: Args) => Skip,
  ) => {
    return (...args: Args) => {
      const skip = route.full ? undefined : decide(...args);
      if (skip) route.skipped.add(step);
      return skip;
    };
  };
  return {
    writeReadBackBy: unlessFull('readBack', steps.writeReadBackBy),
    skipsLookupOfUpdateAll: unlessFull('lookupOfUpdateAll', steps.skipsLookupOfUpdateAll),
    skipsLookupOfUpdateFirst: unlessFull('lookupOfUpdateFirst', steps.skipsLookupOfUpdateFirst),
    columnsReturnedByDelete: unlessFull('lookupOfDelete', steps.columnsReturnedByDelete),
  };
}
