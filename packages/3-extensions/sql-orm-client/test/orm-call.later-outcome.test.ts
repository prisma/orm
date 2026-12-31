import type { RowsEnd } from '@internal/framework-components/runtime';
import type { FutureCase } from '@internal/utils/types';
import { expect, it, vi } from 'vitest';
import { modelHashInput, ormResults, streamOrmCall } from '../src/orm-call';
import { createActivityRuntime } from './orm-call-fixtures';

const LATER = 'later' as unknown as FutureCase;

/** As in a later release of the framework, whose reading ends with an outcome that this version of the ORM doesn't know. */
vi.mock('@internal/framework-components/runtime', async (importOriginal) => {
  const original = await importOriginal<typeof import('@internal/framework-components/runtime')>();
  type Opened = {
    rows: () => readonly unknown[];
    close: ((end: RowsEnd) => Promise<void>) | undefined;
  };
  class LaterResult extends original.AsyncIterableResult<unknown> {
    constructor(open: () => Promise<Opened>) {
      super(async () => {
        const { rows, close } = await open();
        return { rows, close: close && (() => close({ outcome: LATER })) };
      });
    }
  }
  return { ...original, AsyncIterableResult: LaterResult };
});

it('ends a call as failed after an outcome that the ORM does not know', async () => {
  const { AsyncIterableResult } = await vi.importActual<
    typeof import('@internal/framework-components/runtime')
  >('@internal/framework-components/runtime');
  const { runtime, calls } = createActivityRuntime();
  const call = {
    method: 'all',
    annotations: undefined,
    hashInput: modelHashInput('public', 'User'),
    accepts: ormResults.rows,
  };

  await streamOrmCall(runtime, call, () => new AsyncIterableResult(() => [{ id: 1 }]));

  expect(calls.map(({ ended }) => ended)).toEqual([{ outcome: 'failed' }]);
});
