import { createHook } from 'node:async_hooks';
import type { SyncCodecImpl } from '@internal/sql-relational-core/ast';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchCollectionRows } from '../src/collection-dispatch';
import { createCollectionFor } from './collection-fixtures';
import { getTestContract, withCapabilities } from './helpers';

function usersWithPosts() {
  const { collection, runtime } = createCollectionFor(
    'User',
    withCapabilities(getTestContract(), [
      'db.jsonAgg',
      'db.jsonAggWithoutTruncation',
      'db.outerReferencesInDerivedTables',
    ]),
  );
  const scoped = collection
    .select('name')
    .include('posts', (posts) =>
      posts.select('title', 'views').include('comments', (comments) => comments.select('body')),
    );
  const read = (posts: readonly object[]) => {
    runtime.setNextResults([[{ name: 'Alice', posts }]]);
    return dispatchCollectionRows<Record<string, unknown>>({
      context: collection.ctx.context,
      runtime,
      state: scoped.state,
      namespaceId: 'public',
      modelName: scoped.modelName,
    }).toArray();
  };
  const codecOf = (table: string, column: string) => {
    const codec = collection.ctx.context.contractCodecs.forColumn('public', table, column);
    if (!codec) throw new Error(`No codec for ${table}.${column}`);
    return codec;
  };
  return { read, codecOf };
}

const postsOf = (count: number) =>
  Array.from({ length: count }, (_, id) => ({
    title: `Post ${id}`,
    views: id,
    comments: [{ body: `Comment on ${id}` }],
  }));

async function promisesStartedBy(work: () => Promise<unknown>): Promise<number> {
  let started = 0;
  const hook = createHook({
    init(_id, type) {
      if (type === 'PROMISE') started++;
    },
  });
  hook.enable();
  try {
    await work();
  } finally {
    hook.disable();
  }
  return started;
}

afterEach(() => vi.restoreAllMocks());

describe('the rows of an include', () => {
  it('start no promises of their own when no codec has to wait', async () => {
    const { read } = usersWithPosts();
    await read(postsOf(1));

    const forOne = await promisesStartedBy(() => read(postsOf(1)));
    const forHundred = await promisesStartedBy(() => read(postsOf(100)));

    expect(forOne).toBeGreaterThan(0);
    expect(forHundred).toBe(forOne);
  });

  it('are the same, and are read one value after the other, when a codec in the middle waits', async () => {
    const { read, codecOf } = usersWithPosts();
    const posts = postsOf(3);
    const direct = await read(posts);
    const log: string[] = [];
    vi.spyOn(codecOf('posts', 'views'), 'fromWire').mockImplementation(async (value) => {
      log.push(`views ${value} starts`);
      await new Promise((resolve) => setImmediate(resolve));
      log.push(`views ${value} ends`);
      return value;
    });

    expect(await read(posts)).toEqual(direct);
    expect(log).toEqual([0, 1, 2].flatMap((n) => [`views ${n} starts`, `views ${n} ends`]));
  });

  it('have the value of a codec that returns something with a then() of its own, which returns nothing', async () => {
    const { read, codecOf } = usersWithPosts();
    const views = codecOf('posts', 'views') as SyncCodecImpl;
    vi.spyOn(views, 'fromWireSync').mockImplementation(
      (value) =>
        ({
          // biome-ignore lint/suspicious/noThenProperty: stands for a library whose promises are not chained
          then(resolve: (read: unknown) => void) {
            setImmediate(() => resolve(`read ${value}`));
          },
        }) as never,
    );

    expect(await read(postsOf(2))).toMatchObject([
      { posts: [{ views: 'read 0' }, { views: 'read 1' }] },
    ]);
  });
});
