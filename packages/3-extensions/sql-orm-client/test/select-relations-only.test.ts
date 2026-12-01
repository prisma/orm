import { describe, expect, it } from 'vitest';
import {
  baseContract,
  createCollectionFor,
  createReturningCollectionWithoutCapabilities,
  withoutCapabilityKeys,
} from './collection-fixtures';

const perRelation = ['outerReferencesInDerivedTables', 'jsonAggWithoutTruncation'];

describe('selecting only included relations', () => {
  it('refuses an empty root projection before any statement is sent', () => {
    const { collection, runtime } = createCollectionFor('User');
    expect(() => Reflect.apply(collection.select, collection, [])).toThrowError(
      expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
    );
    expect(runtime.executions).toEqual([]);
  });

  it('projects only the included JSON relation and can order by an unselected scalar', async () => {
    const { collection, runtime } = createCollectionFor('User');
    runtime.setNextResults([[{ posts: [{ title: 'A' }] }]]);
    const rows = await collection
      .where({ name: 'Ada' })
      .orderBy((user) => user.id.asc())
      .include('posts', (posts) => posts.select('title'))
      .select()
      .all();
    const plan = runtime.executions[0]?.plan;
    expect(rows).toEqual([{ posts: [{ title: 'A' }] }]);
    if (!plan || !('ast' in plan) || plan.ast.kind !== 'select') {
      throw new Error('Expected the native select plan');
    }
    expect(plan.ast.projection.map((entry) => entry.alias)).toEqual(['posts']);
    expect(plan.ast.orderBy).toHaveLength(1);
    expect(plan.ast.where).toBeDefined();
  });

  it('strips hidden join identities at every relation-only level', async () => {
    const { collection, runtime } = createCollectionFor(
      'User',
      withoutCapabilityKeys(baseContract, perRelation),
    );
    runtime.setNextResults([
      [{ id: 1 }],
      [{ __prisma_parent_key_0: 1, id: 10 }],
      [{ __prisma_parent_key_0: 10, body: 'Nice' }],
    ]);
    const rows = await collection
      .include('posts', (posts) =>
        posts.include('comments', (comments) => comments.select('body')).select(),
      )
      .select()
      .all();
    expect({
      rows,
      projections: runtime.executions.map(({ plan }) =>
        'ast' in plan && plan.ast.kind === 'select'
          ? plan.ast.projection.map((entry) => entry.alias)
          : [],
      ),
    }).toEqual({
      rows: [{ posts: [{ comments: [{ body: 'Nice' }] }] }],
      projections: [['id'], ['__prisma_parent_key_0', 'id'], ['__prisma_parent_key_0', 'body']],
    });
  });

  it('returns only relations from a create graph', async () => {
    const { collection, runtime } = createReturningCollectionWithoutCapabilities(
      'User',
      perRelation,
    );
    runtime.setNextResults([[{ id: 1 }], [{ __prisma_parent_key_0: 1, title: 'A' }]]);
    const row = await collection
      .include('posts', (posts) => posts.select('title'))
      .select()
      .create({ id: 1, name: 'Ada', email: 'ada@example.com' });
    expect(row).toEqual({ posts: [{ title: 'A' }] });
  });

  it('retains an update filter and strips the identity used for its returned relations', async () => {
    const { collection, runtime } = createReturningCollectionWithoutCapabilities(
      'User',
      perRelation,
    );
    runtime.setNextResults([[{ id: 1 }], [{ id: 1 }], [{ __prisma_parent_key_0: 1, title: 'A' }]]);
    const row = await collection
      .where({ name: 'Ada' })
      .include('posts', (posts) => posts.select('title'))
      .select()
      .updateOrThrow({ name: 'Bea' });
    expect(row).toEqual({ posts: [{ title: 'A' }] });
  });

  it('keeps the required-row failure of a mutation with no match', async () => {
    const { collection, runtime } = createReturningCollectionWithoutCapabilities(
      'User',
      perRelation,
    );
    runtime.setNextResults([[]]);
    await expect(
      collection
        .where({ id: 1 })
        .include('posts', (posts) => posts.select('title'))
        .select()
        .updateOrThrow({ name: 'Bea' }),
    ).rejects.toMatchObject({ code: 'RUNTIME.NO_ROWS' });
    expect(runtime.executions).toHaveLength(1);
  });
});
