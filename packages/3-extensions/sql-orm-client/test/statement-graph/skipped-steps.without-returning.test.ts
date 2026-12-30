import { describe, expect, it, vi } from 'vitest';
import { compareRoutes, operations, runsAloneWithoutReturning } from './skipped-steps-cases';

vi.mock('../../src/statement-graph/skipped-steps', async (importOriginal) => {
  const { switchable } = await import('./skipped-steps-switch');
  return switchable(await importOriginal());
});

describe('a write on a database without RETURNING', () => {
  it.each(Object.entries(operations))('%s() leaves no step out', async (operation, calls) => {
    expect(await compareRoutes(calls, 'no RETURNING')).toEqual({
      skipped: [],
      builtInFull: true,
      ranAlone: runsAloneWithoutReturning.includes(operation),
    });
  });
});
