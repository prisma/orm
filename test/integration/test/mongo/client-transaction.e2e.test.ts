import { defineContract, field, index, model, type } from '@internal/mongo/contract-builder';
import mongo, { type MongoTransactionContext } from '@internal/mongo/runtime';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import type { MongoMiddleware } from '@internal/mongo-runtime';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { type MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startReplicaSet, withRetries } from './runtime/transaction-fixtures';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });
const text = () => field.scalar(type.String());
const count = () => field.scalar(type.Int32());

const contract = defineContract({
  models: {
    Product: model('Product', {
      collection: 'products',
      fields: { id: id(), sku: text(), stock: count() },
      indexes: [index({ sku: 1 }, { unique: true })],
    }),
    User: model('User', {
      collection: 'users',
      fields: { id: id(), name: text(), postsVersion: count() },
    }),
    Post: model('Post', {
      collection: 'posts',
      fields: { id: id(), title: text(), authorId: field.scalar(type.ObjectId()).optional() },
    }),
    Comment: model('Comment', {
      collection: 'comments',
      fields: { id: id(), text: text(), postId: field.scalar(type.ObjectId()) },
    }),
  },
});

type Tx = MongoTransactionContext<typeof contract>;

const dbName = 'client_transaction';

describe('db.transaction on MongoDB', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: ReturnType<typeof connect>;

  const connect = (url: string, middleware: readonly MongoMiddleware[] = []) =>
    mongo({ contract, url, dbName, middleware });
  const documents = (collection: string) =>
    client.db(dbName).collection(collection).find().project({ _id: 0 }).sort({ _id: 1 }).toArray();

  beforeAll(async () => {
    replSet = await startReplicaSet();
    client = await new MongoClient(replSet.getUri()).connect();
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await db?.close();
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await db?.close();
    await client.db(dbName).dropDatabase();
    await client.db(dbName).collection('products').createIndex({ sku: 1 }, { unique: true });
    db = connect(replSet.getUri());
    await db.orm.Product.createAll([
      { sku: 'a', stock: 5 },
      { sku: 'b', stock: 0 },
    ]);
  });

  async function moveStock(from: string, to: string) {
    await db.transaction(async (tx) => {
      const taken = await tx.orm.Product.where({ sku: from }).updateFirst((p) => [p.stock.inc(-1)]);
      const given = await tx.orm.Product.where({ sku: to }).updateFirst((p) => [p.stock.inc(1)]);
      if (taken === null || given === null) throw new Error('No such product');
    });
  }

  it('stores both changes, or neither when the callback throws', async () => {
    await moveStock('a', 'b');
    expect(await documents('products')).toEqual([
      { sku: 'a', stock: 4 },
      { sku: 'b', stock: 1 },
    ]);

    await expect(moveStock('a', 'missing')).rejects.toThrow('No such product');
    expect(await documents('products')).toEqual([
      { sku: 'a', stock: 4 },
      { sku: 'b', stock: 1 },
    ]);
  });

  it('shows its writes to its own reads, and to others only after the commit', async () => {
    const seen = await db.transaction(async (tx) => {
      await tx.orm.User.create({ name: 'Ada', postsVersion: 0 });
      return {
        inside: await tx.orm.User.select('name').all(),
        outside: await db.orm.User.select('name').all(),
      };
    });

    expect(seen).toEqual({ inside: [{ name: 'Ada' }], outside: [] });
    expect(await db.orm.User.select('name').all()).toEqual([{ name: 'Ada' }]);
  });

  const writes: Record<string, (tx: Tx) => PromiseLike<unknown>> = {
    create: ({ orm }) => orm.Product.create({ sku: 'c', stock: 1 }),
    createAll: ({ orm }) => orm.Product.createAll([{ sku: 'c', stock: 1 }]),
    createAndCount: ({ orm }) => orm.Product.createAndCount([{ sku: 'c', stock: 1 }]),
    updateFirst: ({ orm }) => orm.Product.where({ sku: 'a' }).updateFirst({ stock: 9 }),
    updateAll: ({ orm }) => orm.Product.where({ sku: 'a' }).updateAll({ stock: 9 }),
    updateAndCount: ({ orm }) => orm.Product.where({ sku: 'a' }).updateAndCount({ stock: 9 }),
    deleteFirst: ({ orm }) => orm.Product.where({ sku: 'a' }).deleteFirst(),
    deleteAll: ({ orm }) => orm.Product.where({ sku: 'a' }).deleteAll(),
    deleteAndCount: ({ orm }) => orm.Product.where({ sku: 'a' }).deleteAndCount(),
    'an upsert that inserts': ({ orm }) =>
      orm.Product.where({ sku: 'c' }).upsert({ create: { sku: 'c', stock: 1 }, update: {} }),
    'an upsert that updates': ({ orm }) =>
      orm.Product.where({ sku: 'a' }).upsert({
        create: { sku: 'a', stock: 1 },
        update: { stock: 9 },
      }),
    'a plan of tx.mql': (tx) =>
      tx.execute(
        tx.mql
          .from('products')
          .match((f) => f.sku.eq('a'))
          .updateMany((f) => [f.stock.set(9)]),
      ),
    'an insert plan of tx.raw': (tx) =>
      tx.query(tx.raw.collection('products').insertOne({ sku: 'c', stock: 1 }).build()),
    'a handle of tx.prepare': async (tx) => {
      const setStock = await tx.prepare({ stock: 'mongo/int32@1' }, (p) =>
        tx.mql
          .from('products')
          .match((f) => f.sku.eq('a'))
          .updateMany((f) => [f.stock.set(p.stock)]),
      );
      return setStock.execute(tx, { stock: 9 });
    },
  };

  it.each(Object.entries(writes))('undoes %s when the callback throws', async (_, write) => {
    const read = (from: Pick<Tx, 'orm'>) =>
      from.orm.Product.select('sku', 'stock').orderBy({ sku: 1 }).all();
    const before = await read(db);

    await expect(
      db.transaction(async (tx) => {
        await write(tx);
        expect(await read(tx)).not.toEqual(before);
        expect(await read(db)).toEqual(before);
        throw new Error('undo');
      }),
    ).rejects.toThrow('undo');

    expect(await read(db)).toEqual(before);
  });

  it('stores nothing after the callback caught a duplicate key', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.orm.User.create({ name: 'Ada', postsVersion: 0 });
        await tx.orm.Product.create({ sku: 'a', stock: 1 }).catch(() => undefined);
      }),
    ).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
      cause: { code: 'DRIVER.TRANSACTION_ROLLED_BACK', cause: { code: 11000 } },
    });
    expect(await documents('users')).toEqual([]);
  });

  it('sends an upsert once and gives its duplicate-key error, where the client sends it twice', async () => {
    const outcomes: string[] = [];
    await using observed = connect(replSet.getUri(), [
      {
        name: 'statements',
        familyId: 'mongo',
        activityEnded: async (activity, result) => {
          if (activity.kind === 'statement') outcomes.push(result.outcome);
        },
      },
    ]);
    const upsert = ({ orm }: Pick<Tx, 'orm'>) =>
      orm.Product.where({ sku: 'a', stock: 100 }).upsert({
        create: { sku: 'a', stock: 100 },
        update: { stock: 1 },
      });

    await expect(upsert(observed)).rejects.toMatchObject({ code: 11000 });
    expect(outcomes.splice(0)).toEqual(['failed', 'failed']);

    await expect(observed.transaction(upsert)).rejects.toMatchObject({
      name: 'MongoServerError',
      code: 11000,
    });
    expect(outcomes).toEqual(['failed']);
  });

  it('accepts calls sent at the same time, and a write inside a loop over a read', async () => {
    await db.transaction((tx) =>
      Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          tx.orm.User.create({ name: `user ${i}`, postsVersion: 0 }),
        ),
      ),
    );
    await db.transaction(async (tx) => {
      for await (const user of tx.orm.User.all()) {
        await tx.orm.Post.create({ title: user.name, authorId: user.id });
      }
    });

    expect(await documents('posts')).toHaveLength(10);
  });

  it('refuses a call and a read on a tx that was kept', async () => {
    const closed = { code: 'RUNTIME.TRANSACTION_CLOSED' };
    const { tx, unread } = await db.transaction(async (tx) => ({
      tx,
      unread: tx.orm.Product.all(),
    }));

    await expect(unread.toArray()).rejects.toMatchObject(closed);
    await expect(tx.orm.User.create({ name: 'late', postsVersion: 0 })).rejects.toMatchObject(
      closed,
    );
    expect(await documents('users')).toEqual([]);
  });

  it('lets an open transaction finish when the client is closed, and starts none after', async () => {
    const closing = connect(replSet.getUri());
    const events: string[] = [];
    let closed: Promise<unknown> | undefined;

    await closing.transaction(async (tx) => {
      closed = closing.close().then(() => events.push('closed'));
      await tx.orm.User.create({ name: 'Ada', postsVersion: 0 });
      events.push('callback done');
    });
    await closed;

    expect(events).toEqual(['callback done', 'closed']);
    expect(await documents('users')).toEqual([{ name: 'Ada', postsVersion: 0 }]);
    await expect(closing.transaction(async () => 1)).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
    });
  });

  it('reads and writes on a client whose URL prefers secondaries', async () => {
    await using secondary = connect(`${replSet.getUri()}&readPreference=secondaryPreferred`);

    const stock = await secondary.transaction(async (tx) => {
      await tx.orm.Product.where({ sku: 'a' }).updateFirst({ stock: 9 });
      return tx.orm.Product.where({ sku: 'a' }).select('stock').first();
    });

    expect(stock).toEqual({ stock: 9 });
  });

  it('refuses a read and a write on a standalone server', async () => {
    const server = await MongoMemoryServer.create();
    try {
      await using standalone = connect(server.getUri());
      const unsupported = { code: 'DRIVER.TRANSACTION_UNSUPPORTED' };

      await expect(standalone.transaction((tx) => tx.orm.User.first())).rejects.toMatchObject(
        unsupported,
      );
      await expect(
        standalone.transaction((tx) => tx.orm.User.create({ name: 'Ada', postsVersion: 0 })),
      ).rejects.toMatchObject(unsupported);
      expect(await standalone.orm.User.all()).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  it('deletes several users with two levels of documents that refer to them', async () => {
    for (const name of ['closed', 'closed', 'open']) {
      const user = await db.orm.User.create({ name, postsVersion: 0 });
      const post = await db.orm.Post.create({ title: `by ${name}`, authorId: user.id });
      await db.orm.Comment.create({ text: `on ${name}`, postId: post.id });
    }
    const deleteUsers = (name: string) =>
      db.transaction(async (tx) => {
        const users = await tx.orm.User.where({ name }).deleteAll();
        const authorIds = users.map((user) => user.id);
        const posts = await tx.orm.Post.where(
          MongoFieldFilter.in('authorId', authorIds),
        ).deleteAll();
        const postIds = posts.map((post) => post.id);
        return tx.orm.Comment.where(MongoFieldFilter.in('postId', postIds)).deleteAndCount();
      });

    expect(await deleteUsers('closed')).toBe(2);
    expect(await deleteUsers('nobody')).toBe(0);

    expect(await documents('users')).toEqual([{ name: 'open', postsVersion: 0 }]);
    expect(await documents('posts')).toMatchObject([{ title: 'by open' }]);
    expect(await documents('comments')).toMatchObject([{ text: 'on open' }]);
  });

  describe('deleting a user while another client adds a post', () => {
    let authorId: string;

    beforeEach(async () => {
      authorId = (await db.orm.User.create({ name: 'Ada', postsVersion: 0 })).id;
    });

    const addPost = (title: string, beforeCommit = async () => {}) =>
      db.transaction(async (tx) => {
        const author = await tx.orm.User.where({ id: authorId }).updateFirst((u) => [
          u.postsVersion.inc(1),
        ]);
        if (author === null) throw new Error('No such user');
        await tx.orm.Post.create({ title, authorId });
        await beforeCommit();
      });

    const deleteUser = (handlePosts: (tx: Tx) => Promise<unknown>, beforePosts = async () => {}) =>
      db.transaction(async (tx) => {
        const deleted = await tx.orm.User.where({ id: authorId }).deleteFirst();
        if (deleted === null) throw new Error('No such user');
        await beforePosts();
        await handlePosts(tx);
      });

    const writeConflict = { code: 112, codeName: 'WriteConflict' };
    const stored = async () => ({
      users: await documents('users'),
      posts: (await documents('posts')).map(({ title, authorId: author }) => ({
        title,
        hasAuthor: author !== null,
      })),
    });

    const cascade = (tx: Tx) => tx.orm.Post.where({ authorId }).deleteAndCount();
    const setNull = (tx: Tx) => tx.orm.Post.where({ authorId }).updateAndCount({ authorId: null });
    const restrict = async (tx: Tx) => {
      const post = await tx.orm.Post.where({ authorId }).first();
      if (post !== null) throw new Error('The user has posts');
    };

    it.each([
      ['cascade', cascade, ['early'], []],
      ['set null', setNull, ['early'], [{ title: 'early', hasAuthor: false }]],
      ['restrict', restrict, [], []],
    ])('%s refuses the post when the deletion comes first', async (_, form, before, posts) => {
      for (const title of before) await addPost(title);

      await deleteUser(form, async () => {
        await expect(addPost('late')).rejects.toMatchObject(writeConflict);
      });

      await expect(addPost('late')).rejects.toThrow('No such user');
      expect(await stored()).toEqual({ users: [], posts });
    });

    it.each([
      ['cascade', cascade, []],
      ['set null', setNull, [{ title: 'late', hasAuthor: false }]],
    ])('%s sees the post when that comes first', async (_, form, posts) => {
      await addPost('late', async () => {
        await expect(deleteUser(form)).rejects.toMatchObject(writeConflict);
      });
      await deleteUser(form);

      expect(await stored()).toEqual({ users: [], posts });
    });

    it('restrict keeps the user when the post comes first', async () => {
      await addPost('late', async () => {
        await expect(deleteUser(restrict)).rejects.toMatchObject(writeConflict);
      });

      await expect(deleteUser(restrict)).rejects.toThrow('The user has posts');
      expect(await stored()).toEqual({
        users: [{ name: 'Ada', postsVersion: 1 }],
        posts: [{ title: 'late', hasAuthor: true }],
      });
    });

    it('the documented loop completes both when they start together', async () => {
      const post = withRetries(() => addPost('late'), 10).catch((error: unknown) => error);
      await withRetries(() => deleteUser(cascade), 10);
      const refused = await post;

      if (refused !== undefined) expect(refused).toMatchObject({ message: 'No such user' });
      expect(await stored()).toEqual({ users: [], posts: [] });
    });
  });
});
