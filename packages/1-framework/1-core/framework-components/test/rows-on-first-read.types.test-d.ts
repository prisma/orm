import type { FutureCase } from '@internal/utils/types';
import { expectTypeOf, test } from 'vitest';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';

test('close gets an outcome that a later release may add to', () => {
  rowsOnFirstRead(() => [1], {
    open: async () => 'session',
    close: async (_session, end) => {
      expectTypeOf(end.outcome).toEqualTypeOf<'succeeded' | 'stopped' | 'failed' | FutureCase>();
      switch (end.outcome) {
        case 'succeeded':
        case 'stopped':
          return;
        case 'failed':
          expectTypeOf(end.error).toEqualTypeOf<unknown>();
          return;
        default:
          expectTypeOf(end).toEqualTypeOf<{ readonly outcome: FutureCase }>();
      }
    },
  });
});

test('only a failed end has an error', () => {
  rowsOnFirstRead(() => [1], {
    open: async () => 'session',
    close: async (_session, end) => {
      // @ts-expect-error - a query that succeeded or was stopped has no error
      void end.error;
    },
  });
});
