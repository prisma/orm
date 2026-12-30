import { describe, expect, it, vi } from 'vitest';
import { compareRoutes, operations } from './skipped-steps-cases';
import { operationsThatCanRunWithoutStates, stepsLeftOutBy } from './skipped-steps-expected';

vi.mock('../../src/statement-graph/skipped-steps', async (importOriginal) => {
  const { switchable } = await import('./skipped-steps-switch');
  return switchable(await importOriginal());
});

describe('a write whose plan leaves out the steps that the rules fold away, with one query per relation', () => {
  it.each(Object.entries(operations))(
    '%s() sends the same statements, and gives the same rows or error, as with every step planned',
    async (operation, calls) => {
      expect(await compareRoutes(calls, 'one query per relation')).toEqual({
        skipped: stepsLeftOutBy[operation],
        builtInFull: true,
        ranWithoutStates: operationsThatCanRunWithoutStates.withReturning.includes(operation),
      });
    },
  );
});
