import { AsyncIterableResult, defineAnnotation } from '@internal/framework-components/runtime';
import { activitySource } from '@internal/sql-runtime';
import { describe, expect, it, vi } from 'vitest';
import { describeCollectionRows } from '../src/collection-dispatch';
import { BufferedOrmRowsResult, mapResultRows } from '../src/collection-runtime';
import { ormResults, preparedValueCall, streamOrmCall } from '../src/orm-call';
import { createCollectionFor } from './collection-fixtures';
import { createMockRuntime } from './helpers';
import { createActivityRuntime } from './orm-call-fixtures';

const UNOBSERVED = Symbol.for('@internal/sql-runtime/unobserved-activity-source');
const cacheAnnotation = defineAnnotation<{ ttl: number }>()({
  namespace: 'cache',
  applicableTo: ['read'],
});
const annotated = new Map([['cache', cacheAnnotation({ ttl: 60 })]]);

function streamOf<Row>(rows: readonly Row[]): AsyncIterableResult<Row> {
  return new AsyncIterableResult(
    (async function* () {
      for (const row of rows) yield row;
    })(),
  );
}

describe('BufferedOrmRowsResult and mapResultRows', () => {
  it('uses direct toArray() without creating the async generator and memoizes the promise', async () => {
    let generatorCalls = 0;
    let readAllCalls = 0;
    const base = new BufferedOrmRowsResult<number>(
      async function* () {
        generatorCalls++;
        yield 1;
        yield 2;
      },
      async () => {
        readAllCalls++;
        return [1, 2];
      },
    );
    const mapped = mapResultRows(base, (n) => n * 10);
    const first = mapped.toArray();
    const second = mapped.toArray();
    expect(first).toBe(second);
    expect(await first).toEqual([10, 20]);
    expect({ generatorCalls, readAllCalls }).toEqual({ generatorCalls: 0, readAllCalls: 1 });
  });

  it('rejects toArray() with RUNTIME.ITERATOR_CONSUMED after for-await and turns sync readAll throw into rejected promise', async () => {
    let readAllCalls = 0;
    const iterated = new BufferedOrmRowsResult<number>(
      async function* () {
        yield 7;
      },
      async () => {
        readAllCalls++;
        return [7];
      },
    );
    const seen: number[] = [];
    for await (const item of iterated) {
      seen.push(item);
    }
    expect({ seen, readAllCalls }).toEqual({ seen: [7], readAllCalls: 0 });
    await expect(iterated.toArray()).rejects.toMatchObject({ code: 'RUNTIME.ITERATOR_CONSUMED' });

    const syncFail = new BufferedOrmRowsResult<number>(
      async function* () {},
      () => {
        throw new Error('sync boom');
      },
    );
    await expect(syncFail.toArray()).rejects.toThrow('sync boom');
  });
});

describe('unobserved orm-call fast path', () => {
  it('stays lazy until consumed, bypasses startActivity for singleStatementRead, and keeps writes on ActivityHandle', async () => {
    const { runtime, calls } = createActivityRuntime();
    let unobservedChecks = 0;
    Object.defineProperty(runtime[activitySource], UNOBSERVED, {
      value: () => {
        unobservedChecks++;
        return true;
      },
    });

    let runCalls = 0;
    const lazy = streamOrmCall(
      runtime,
      {
        method: 'all',
        annotations: undefined,
        hashInput: async () => 'h',
        accepts: ormResults.rows<{ id: number }>,
        singleStatementRead: true,
      },
      () => {
        runCalls++;
        return streamOf([{ id: 1 }]);
      },
    );
    expect({ unobservedChecks, runCalls }).toEqual({ unobservedChecks: 0, runCalls: 0 });

    const iter = lazy[Symbol.asyncIterator]();
    expect(await iter.return?.()).toEqual({ done: true, value: undefined });
    expect({ unobservedChecks, runCalls, activities: calls.length }).toEqual({
      unobservedChecks: 0,
      runCalls: 0,
      activities: 0,
    });

    const rows = await streamOrmCall(
      runtime,
      {
        method: 'all',
        annotations: undefined,
        hashInput: async () => 'h',
        accepts: ormResults.rows<{ id: number }>,
        singleStatementRead: true,
      },
      () => streamOf([{ id: 42 }]),
    ).toArray();
    expect({ rows, activities: calls.length }).toEqual({ rows: [{ id: 42 }], activities: 0 });

    await streamOrmCall(
      runtime,
      {
        method: 'createAll',
        annotations: undefined,
        hashInput: async () => 'h',
        accepts: ormResults.rows<{ id: number }>,
      },
      () => streamOf([{ id: 99 }]),
    ).toArray();
    expect(calls).toHaveLength(1);
  });

  it('returns fresh array copies for annotated and intercepted streamOrmCall.toArray()', async () => {
    const { runtime, calls } = createActivityRuntime();
    const rows = await streamOrmCall(
      runtime,
      {
        method: 'all',
        annotations: annotated,
        hashInput: async () => 'h',
        accepts: ormResults.rows<{ id: number }>,
        singleStatementRead: true,
      },
      () => streamOf([{ id: 1 }]),
    ).toArray();
    rows.push({ id: 999 });
    expect(calls[0]?.ended).toEqual({ outcome: 'succeeded', result: [{ id: 1 }] });
  });

  it('rejects asynchronously in preparedValueCall when activitySource is missing or unobserved check throws', async () => {
    const bare = { query: createMockRuntime().query, execute: createMockRuntime().execute };
    const call = preparedValueCall(
      'first',
      undefined,
      async (rows) => (await rows.toArray())[0] ?? null,
      ormResults.rowOrNull<{ id: number }>,
    );
    await expect(
      call(
        bare,
        () => streamOf([]),
        async () => 'h',
      ),
    ).rejects.toMatchObject({
      code: 'ORM.ACTIVITY_SOURCE_MISSING',
    });

    const { runtime } = createActivityRuntime();
    Object.defineProperty(runtime[activitySource], UNOBSERVED, {
      value: () => {
        throw new Error('runtime closed');
      },
    });
    await expect(
      call(
        runtime,
        () => streamOf([]),
        async () => 'h',
      ),
    ).rejects.toThrow('runtime closed');
  });

  it('snapshots a single child row across multiple columns when an async codec mutates a later column', async () => {
    const { collection } = createCollectionFor('User');
    const titleCodec = collection.ctx.context.contractCodecs.forColumn('public', 'posts', 'title');
    if (!titleCodec) throw new Error('Missing title codec');
    const onlyRow = { title: 'first', views: 10 };
    vi.spyOn(titleCodec, 'fromWire').mockImplementation(async (wire) => {
      onlyRow.views = 999;
      return String(wire).toUpperCase();
    });
    const query = describeCollectionRows({
      context: collection.ctx.context,
      state: collection.select('name').include('posts', (posts) => posts.select('title', 'views'))
        .state,
      modelName: collection.modelName,
      namespaceId: 'public',
    });
    expect(await query.consume(streamOf([{ name: 'A', posts: [onlyRow] }])).toArray()).toEqual([
      { name: 'A', posts: [{ title: 'FIRST', views: 10 }] },
    ]);
  });
});
