import { describe, expect, it, vi } from 'vitest';
import { compareRoutes, operations } from './skipped-steps-cases';
import { operationsThatCanRunWithoutStates } from './skipped-steps-expected';

vi.mock('../../src/statement-graph/skipped-steps', async (importOriginal) => {
  const { switchable } = await import('./skipped-steps-switch');
  return switchable(await importOriginal());
});

describe('a write on a database without RETURNING', () => {
  it.each(Object.entries(operations))('%s() leaves no step out', async (operation, calls) => {
    expect(await compareRoutes(calls, 'no RETURNING')).toEqual({
      skipped: [],
      builtInFull: true,
      ranWithoutStates: operationsThatCanRunWithoutStates.withoutReturning.includes(operation),
    });
  });
});
