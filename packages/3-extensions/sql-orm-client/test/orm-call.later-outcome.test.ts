import type { FutureCase } from '@internal/utils/types';
import { expect, it, vi } from 'vitest';
import { modelHashInput, ormResults, streamOrmCall } from '../src/orm-call';
import { createActivityRuntime } from './orm-call-fixtures';

const LATER = 'later' as unknown as FutureCase;

/** As in a later release of the framework, whose reading ends with an outcome that this version of the ORM doesn't know. */
vi.mock('@internal/framework-components/runtime', async (importOriginal) => {
  const original = await importOriginal<typeof import('@internal/framework-components/runtime')>();
  type Lifecycle = Parameters<typeof original.rowsOnFirstRead>[1];
  return {
    ...original,
    rowsOnFirstRead: (getRows: () => readonly unknown[], lifecycle: Lifecycle) =>
      original.rowsOnFirstRead(getRows, {
        ...lifecycle,
        close: async (opened) => lifecycle.close?.(opened, { outcome: LATER }),
      }),
  };
});

it('ends a call as failed after an outcome that the ORM does not know', async () => {
  const { AsyncIterableResult } = await import('@internal/framework-components/runtime');
  const { runtime, calls } = createActivityRuntime();
  const call = {
    method: 'all',
    annotations: undefined,
    hashInput: modelHashInput('public', 'User'),
    accepts: ormResults.rows,
  };

  await streamOrmCall(
    runtime,
    call,
    () =>
      new AsyncIterableResult(
        (async function* () {
          yield { id: 1 };
        })(),
      ),
  );

  expect(calls.map(({ ended }) => ended)).toEqual([{ outcome: 'failed' }]);
});
