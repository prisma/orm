import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type {
  MongoPipelineStage,
  MongoQueryExecutor,
  MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import {
  MongoLookupStage,
  MongoProjectStage,
  MongoSortStage,
  MongoUnwindStage,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { createMongoCollection } from '../src/collection';
import { collectionContext } from './collection-context';
import type { Contract } from './fixtures/stored-names-contract';
import storedNamesContractJson from './fixtures/stored-names-contract.json';

function clashingContract(): Contract {
  const json = structuredClone(storedNamesContractJson);
  const { User, Post, Task, Bug } = json.domain.namespaces.unbound.models;
  User.storage.fields.displayName.field = 'posts';
  Post.storage.fields.authorId.field = 'author';
  Bug.storage.fields.severity.field = 'owner';
  Object.assign(Task.relations, {
    owner: {
      to: { model: 'User', namespace: 'unbound' },
      cardinality: 'N:1',
      nullable: true,
      on: { localFields: ['title'], targetFields: ['id'] },
    },
  });
  return json as unknown as Contract;
}

function recordingExecutor(...documents: unknown[]) {
  const plans: MongoQueryPlan[] = [];
  const executor: MongoQueryExecutor = {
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

describe('include() of a relation whose name a stored field has', () => {
  it('reads a to-one relation beside the field', async () => {
    const { executor, plans, pipeline } = recordingExecutor({
      _id: 'p1',
      author: 'u1',
      title: 'Hi',
      author_2: storedUser,
    });
    const rows = await createMongoCollection(
      collectionContext(clashingContract(), executor),
      'Post',
    )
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
    const rows = await createMongoCollection(
      collectionContext(clashingContract(), executor),
      'User',
    )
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
    const posts = (executor: MongoQueryExecutor) =>
      createMongoCollection(collectionContext(clashingContract(), executor), 'Post');
    await posts(without.executor).select('title').include('author').all().toArray();
    await posts(withField.executor).select('title', 'authorId').include('author').all().toArray();

    expect([without.pipeline().at(-1), withField.pipeline().at(-1)]).toEqual([
      new MongoProjectStage({ title: 1, author_2: 1, _id: 0 }),
      new MongoProjectStage({ title: 1, author: 1, author_2: 1, _id: 0 }),
    ]);
  });

  it('passes over a suffixed name another stored field has', async () => {
    const contract = clashingContract();
    const { Post } = contract.domain.namespaces.unbound.models;
    Object.assign(Post.storage.fields.title, { field: 'author_2' });
    const { executor, pipeline } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Post')
      .include('author')
      .all()
      .toArray();

    expect(pipeline()[0]).toEqual(authorLookup('author_3'));
  });

  it('passes over a suffixed name another include has', async () => {
    const contract = clashingContract();
    const { relations } = contract.domain.namespaces.unbound.models.Post;
    Object.assign(relations, { author_2: relations.author });
    const { executor, pipeline } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Post')
      .include('author')
      .include('author_2' as never)
      .all()
      .toArray();

    expect(pipeline().filter((stage) => stage.kind === 'lookup')).toEqual([
      authorLookup('author_2'),
      authorLookup('author_2_2'),
    ]);
  });

  it('reads the relation beside an embed relation stored under its name', async () => {
    const contract = clashingContract();
    const { User } = contract.domain.namespaces.unbound.models;
    Object.assign(User.storage.fields.displayName, { field: 'display_name' });
    Object.assign(User.storage.relations.addresses, { field: 'posts' });
    const { executor } = recordingExecutor({
      _id: 'u1',
      display_name: 'Ada',
      posts: [{ street_name: 'Main St', city: 'London' }],
      posts_2: [{ _id: 'p1', author: 'u1', title: 'Hi' }],
    });
    const rows = await createMongoCollection(collectionContext(contract, executor), 'User')
      .include('posts')
      .all()
      .toArray();

    expect(rows).toEqual([
      {
        id: 'u1',
        displayName: 'Ada',
        addresses: [{ street: 'Main St', city: 'London' }],
        posts: [{ id: 'p1', authorId: 'u1', title: 'Hi' }],
      },
    ]);
  });

  it("reads a variant model's own relation beside a field it inherits", async () => {
    const contract = clashingContract();
    const { Task, Bug } = contract.domain.namespaces.unbound.models;
    Object.assign(Bug.relations, { task_title: Object.values(Task.relations)[0] });
    const { executor } = recordingExecutor({
      _id: 't1',
      _kind: 'bug',
      task_title: 'u1',
      owner: 'high',
      task_title_2: storedUser,
    });
    const rows = await createMongoCollection(collectionContext(contract, executor), 'Bug')
      .include('task_title' as never)
      .all()
      .toArray();

    expect(rows).toEqual([
      { id: 't1', kind: 'bug', title: 'u1', severity: 'high', task_title: userRow },
    ]);
  });

  it('uses one name for a relation included twice', async () => {
    const { executor, pipeline } = recordingExecutor();
    await createMongoCollection(collectionContext(clashingContract(), executor), 'Post')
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
    const storedBug = {
      _id: 't1',
      _kind: 'bug',
      task_title: 'u1',
      owner: 'high',
      owner_2: storedUser,
    };
    const { executor } = recordingExecutor(storedBug);
    const tasks = createMongoCollection(
      collectionContext(clashingContract(), executor),
      'Task',
    ).include('owner' as never);
    const bugRow = { id: 't1', kind: 'bug', title: 'u1', severity: 'high', owner: userRow };

    expect([await tasks.all().toArray(), await tasks.variant('bug').all().toArray()]).toEqual([
      [bugRow],
      [bugRow],
    ]);
  });
});
