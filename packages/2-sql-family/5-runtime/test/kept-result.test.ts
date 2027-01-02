import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { AsyncIterableResult } from '@internal/framework-components/runtime';
import { describe, expect, it } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import { withTransaction } from '../src/sql-runtime';
import { testCall } from './client-activity-kinds';
import { type Query, type QueryRowsSetup, queryRowsSetup, type Row } from './query-rows-fixtures';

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
      readOnce(tx, (options) => tx.query(plan, options)),
    );

    expect(await stillHeld(held)).toEqual({ owner: false, signal: false });
    expect(result).toBeDefined();
  });

  it('does not keep its activity handle in memory', async () => {
    const { runtime, plan } = queryRowsSetup();
    const { result, held } = await readOnHandle({ runtime, plan });

    expect(await stillHeld(held)).toEqual({ owner: false, signal: false });
    expect(result).toBeDefined();
  });

  async function readOnHandle({ runtime, plan }: Pick<QueryRowsSetup, 'runtime' | 'plan'>) {
    const handle = await startActivityOn(runtime, testCall);
    const once = await readOnce(handle, (options) => handle.query(plan, options));
    await handle.end({ outcome: 'stopped' });
    return once;
  }

  /** `owner` is the transaction or handle that sends the query. */
  async function readOnce(owner: object, query: Query) {
    const { signal } = new AbortController();
    const result = query({ signal });
    await read(result);
    return { result, held: { owner: new WeakRef(owner), signal: new WeakRef(signal) } };
  }
});

async function stillHeld(held: { owner: WeakRef<object>; signal: WeakRef<object> }) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  collectGarbage();
  return { owner: held.owner.deref() !== undefined, signal: held.signal.deref() !== undefined };
}
