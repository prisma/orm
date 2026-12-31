import type { AsyncIterableResult } from '@internal/framework-components/runtime';
import { describe, expect, it } from 'vitest';
import { baseContract, createCollectionFor, withoutCapabilityKeys } from './collection-fixtures';

const withoutReturning = withoutCapabilityKeys(baseContract, ['returning']);

/** Users of a runtime whose `query()` gives a synchronous generator of promises. The types refuse it, but a wrapper in JavaScript may do it. */
function usersReadFrom(promises: () => readonly Promise<Record<string, unknown>>[]) {
  const { collection, runtime } = createCollectionFor('User', withoutReturning);
  function* rows() {
    yield* promises();
  }
  runtime.setNextStats([{ affectedRows: 2 }]);
  runtime.query = <Row>() => rows() as unknown as AsyncIterableResult<Row>;
  return collection.select('id', 'name', 'email');
}

const written = [
  { id: 1, name: 'Ada', email: 'ada@example.com' },
  { id: 2, name: 'Grace', email: 'grace@example.com' },
];

describe('createAll() that reads its rows back, on a runtime whose query() gives promises of rows', () => {
  it('gives the rows', async () => {
    const created = usersReadFrom(() => written.map((row) => Promise.resolve(row)));

    expect(await created.createAll(written as never)).toEqual(written);
  });

  it('rejects when one of the promises does', async () => {
    const failure = new Error('row failed');
    const created = usersReadFrom(() => [Promise.reject(failure), Promise.resolve({})]);

    await expect(created.createAll(written as never).toArray()).rejects.toBe(failure);
  });
});
