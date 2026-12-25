import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { AsyncIterableResult } from '@internal/framework-components/runtime';
import { describe, expect, it } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import { withTransaction } from '../src/sql-runtime';
import { testCall } from './client-activity-kinds';
import { type Query, queryRowsSetup, type Row } from './query-rows-fixtures';

setFlagsFromString('--expose-gc');
const collectGarbage: () => void = runInNewContext('gc');

type Read = (rows: AsyncIterableResult<Row>) => Promise<unknown>;

const readers: ReadonlyArray<readonly [string, Read]> = [
  ['awaited', (rows) => rows.toArray()],
  [
    'looped over',
    async (rows) => {
      for await (const _row of rows);
    },
  ],
];

describe.each(readers)('a result that was %s and is kept', (_name, read) => {
  it('does not keep the transaction it was sent in in memory', async () => {
    const { runtime, plan } = queryRowsSetup();
    const { result, held } = await withTransaction(runtime, (tx) =>
      readOnce((options) => tx.query(plan, options)),
    );

    expect(await isHeld(held)).toBe(false);
    expect(result).toBeDefined();
  });

  it('does not keep its activity handle in memory', async () => {
    const { runtime, plan } = queryRowsSetup();
    const handle = await startActivityOn(runtime, testCall);
    const { result, held } = await readOnce((options) => handle.query(plan, options));
    await handle.end({ outcome: 'stopped' });

    expect(await isHeld(held)).toBe(false);
    expect(result).toBeDefined();
  });

  /** The signal is held by whatever still holds the call: its options, transaction and handle. */
  async function readOnce(query: Query) {
    const { signal } = new AbortController();
    const result = query({ signal });
    await read(result);
    return { result, held: new WeakRef(signal) };
  }
});

async function isHeld(held: WeakRef<object>): Promise<boolean> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  collectGarbage();
  return held.deref() !== undefined;
}
