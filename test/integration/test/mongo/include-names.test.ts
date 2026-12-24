import { AsyncIterableResult } from '@internal/framework-components/runtime';
import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import mongoStatic from '@internal/mongo/static';
import { createMongoCollection, type MongoOrmRuntime } from '@internal/mongo-orm';
import type { MongoPipelineStage, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import {
  MongoLookupStage,
  MongoProjectStage,
  MongoSortStage,
  MongoUnwindStage,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';

const objectId = () => field.scalar(type.ObjectId());
const text = () => field.scalar(type.String());
const id = () => objectId().mongo({ field: '_id' });

const User = model('User', {
  collection: 'users',
  fields: { id: id(), displayName: text().mongo({ field: 'posts' }), email: text().optional() },
  relations: { posts: rel.hasMany('Post', { from: 'id', to: 'authorId' }) },
});

const author = rel.belongsTo(User, { from: 'authorId', to: User.ref('id') });

const Post = model('Post', {
  collection: 'posts',
  fields: { id: id(), authorId: objectId().mongo({ field: 'author' }), title: text() },
  relations: { author },
});

const Comment = model('Comment', {
  collection: 'comments',
  fields: {
    id: id(),
    authorId: objectId().mongo({ field: 'author' }),
    title: text().mongo({ field: 'author_2' }),
  },
  relations: { author },
});

const Reply = model('Reply', {
  collection: 'replies',
  fields: { id: id(), authorId: objectId().mongo({ field: 'author' }) },
  relations: { author, author_2: author },
});

const Account = model('Account', {
  collection: 'accounts',
  storageRelations: { addresses: { field: 'orders' } },
  fields: { id: id() },
  relations: {
    orders: rel.hasMany('Order', { from: 'id', to: 'accountId' }),
    addresses: rel.hasMany('Address'),
  },
});

const Address = model('Address', {
  owner: Account,
  fields: { street: text().mongo({ field: 'street_name' }) },
});

const Order = model('Order', {
  collection: 'orders',
  fields: { id: id(), accountId: objectId() },
});

const Task = model('Task', {
  collection: 'tasks',
  fields: {
    id: id(),
    kind: text().mongo({ field: '_kind' }),
    title: text().mongo({ field: 'task_title' }),
    ownerId: objectId(),
  },
  relations: { owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id') }) },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});

const Bug = model('Bug', {
  collection: 'tasks',
  base: Task,
  fields: { severity: text().mongo({ field: 'owner' }), reporterId: objectId() },
  relations: { task_title: rel.belongsTo(User, { from: 'reporterId', to: User.ref('id') }) },
});

const { context } = mongoStatic({
  contract: defineContract({
    models: { User, Post, Comment, Reply, Account, Address, Order, Task, Bug },
  }),
});

function recordingExecutor(...documents: unknown[]) {
  const plans: MongoQueryPlan[] = [];
  const executor: MongoOrmRuntime = {
    query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      plans.push(plan as MongoQueryPlan);
      async function* gen(): AsyncGenerator<Row> {
        yield* documents as Row[];
      }
      return new AsyncIterableResult(gen());
    },
    async execute() {
      return { affectedRows: 0 };
    },
    inTransaction: () => false,
  };
  const pipeline = (): readonly MongoPipelineStage[] => {
    const command = plans[0]?.command;
    if (command?.kind !== 'aggregate') throw new Error('expected an aggregate command');
    return command.pipeline;
  };
  return { executor, plans, pipeline };
}

function authorLookup(as: string): MongoLookupStage {
  return new MongoLookupStage({ from: 'users', localField: 'author', foreignField: '_id', as });
}

const storedUser = { _id: 'u1', posts: 'Ada', email: null };
const userRow = { id: 'u1', displayName: 'Ada', email: null };
const storedBug = {
  _id: 't1',
  _kind: 'bug',
  task_title: 'Crash',
  ownerId: 'u1',
  owner: 'high',
  reporterId: 'u1',
};
const bugRow = {
  id: 't1',
  kind: 'bug',
  title: 'Crash',
  ownerId: 'u1',
  severity: 'high',
  reporterId: 'u1',
};

describe('include() of a relation whose name a stored field has', () => {
  it('reads a to-one relation beside the field', async () => {
    const { executor, plans, pipeline } = recordingExecutor({
      _id: 'p1',
      author: 'u1',
      title: 'Hi',
      author_2: storedUser,
    });
    const rows = await createMongoCollection({ context, runtime: executor }, 'Post')
      .include('author')
      .orderBy({ authorId: 1 })
      .all()
      .toArray();

    expect(pipeline()).toEqual([
      authorLookup('author_2'),
      new MongoUnwindStage('$author_2', true),
      new MongoSortStage({ author: 1 }),
    ]);
    expect(plans[0]?.resultShape).toMatchObject({
      fields: {
        author: { kind: 'leaf', codecId: 'mongo/objectId@1' },
        author_2: { kind: 'document', nullable: true },
      },
    });
    expect(rows).toEqual([{ id: 'p1', authorId: 'u1', title: 'Hi', author: userRow }]);
  });

  it('reads a to-many relation beside the field', async () => {
    const { executor, pipeline } = recordingExecutor({
      ...storedUser,
      posts_2: [{ _id: 'p1', author: 'u1', title: 'Hi' }],
    });
    const rows = await createMongoCollection({ context, runtime: executor }, 'User')
      .include('posts')
      .all()
      .toArray();

    expect(pipeline()).toEqual([
      new MongoLookupStage({
        from: 'posts',
        localField: '_id',
        foreignField: 'author',
        as: 'posts_2',
      }),
    ]);
    expect(rows).toEqual([{ ...userRow, posts: [{ id: 'p1', authorId: 'u1', title: 'Hi' }] }]);
  });

  it('keeps the field in the projection only when it is selected', async () => {
    const without = recordingExecutor();
    const withField = recordingExecutor();
    const posts = (executor: MongoOrmRuntime) =>
      createMongoCollection({ context, runtime: executor }, 'Post');
    await posts(without.executor).select('title').include('author').all().toArray();
    await posts(withField.executor).select('title', 'authorId').include('author').all().toArray();

    expect([without.pipeline().at(-1), withField.pipeline().at(-1)]).toEqual([
      new MongoProjectStage({ title: 1, author_2: 1, _id: 0 }),
      new MongoProjectStage({ title: 1, author: 1, author_2: 1, _id: 0 }),
    ]);
  });

  it('passes over a suffixed name another stored field has', async () => {
    const { executor, pipeline } = recordingExecutor();
    await createMongoCollection({ context, runtime: executor }, 'Comment')
      .include('author')
      .all()
      .toArray();

    expect(pipeline()[0]).toEqual(authorLookup('author_3'));
  });

  it('passes over a suffixed name another include has', async () => {
    const { executor, pipeline } = recordingExecutor();
    await createMongoCollection({ context, runtime: executor }, 'Reply')
      .include('author')
      .include('author_2')
      .all()
      .toArray();

    expect(pipeline().filter((stage) => stage.kind === 'lookup')).toEqual([
      authorLookup('author_2'),
      authorLookup('author_2_2'),
    ]);
  });

  it('reads the relation beside an embed relation stored under its name', async () => {
    const { executor } = recordingExecutor({
      _id: 'a1',
      orders: [{ street_name: 'Main St' }],
      orders_2: [{ _id: 'o1', accountId: 'a1' }],
    });
    const rows = await createMongoCollection({ context, runtime: executor }, 'Account')
      .include('orders')
      .all()
      .toArray();

    expect(rows).toEqual([
      { id: 'a1', addresses: [{ street: 'Main St' }], orders: [{ id: 'o1', accountId: 'a1' }] },
    ]);
  });

  it("reads a variant model's own relation beside a field it inherits", async () => {
    const { executor } = recordingExecutor({ ...storedBug, task_title_2: storedUser });
    const rows = await createMongoCollection({ context, runtime: executor }, 'Bug')
      .include('task_title')
      .all()
      .toArray();

    expect(rows).toEqual([{ ...bugRow, task_title: userRow }]);
  });

  it('uses one name for a relation included twice', async () => {
    const { executor, pipeline } = recordingExecutor();
    await createMongoCollection({ context, runtime: executor }, 'Post')
      .include('author')
      .include('author')
      .all()
      .toArray();

    expect(pipeline().filter((stage) => stage.kind === 'lookup')).toEqual([
      authorLookup('author_2'),
      authorLookup('author_2'),
    ]);
  });

  it("reads the relation beside a variant's field, from the base and from the variant", async () => {
    const { executor } = recordingExecutor({ ...storedBug, owner_2: storedUser });
    const tasks = createMongoCollection({ context, runtime: executor }, 'Task').include('owner');

    expect([await tasks.all().toArray(), await tasks.variant('bug').all().toArray()]).toEqual([
      [{ ...bugRow, owner: userRow }],
      [{ ...bugRow, owner: userRow }],
    ]);
  });
});
