import { createPostgresAdapter } from '@internal/adapter-postgres/adapter';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { orm } from '../src/orm';
import {
  baseContract,
  createCollectionFor,
  createReturningCollectionFor,
  withoutCapabilityKeys,
  withReturningCapability,
} from './collection-fixtures';
import type { Contract as OnUpdateContract } from './fixtures/on-update-only/generated/contract';
import onUpdateContractJson from './fixtures/on-update-only/generated/contract.json' with {
  type: 'json',
};
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import polyContractJson from './fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import {
  buildTestContextFromContract,
  createMockRuntime,
  fieldUnknown,
  type MockRuntime,
} from './helpers';

const adapter = createPostgresAdapter();

function statements(runtime: MockRuntime, contract: unknown = withReturningCapability()) {
  return runtime.executions.map(({ plan }) => ({
    sql: adapter.lower(plan.ast, { contract: contract as PostgresContract, params: plan.params })
      .sql,
    params: plan.params,
  }));
}

const postUpdate = {
  sql: 'UPDATE "public"."posts" SET "title" = $1, "user_id" = "posts"."views", "views" = ("posts"."views" + 1) WHERE ("posts"."id" = $2)',
  params: ['Draft', 1],
};

describe('updateAll and updateAndCount with a callback', () => {
  it('updateAll sets a plain value as a parameter and expressions as SQL in one statement', async () => {
    const { collection, runtime } = createReturningCollectionFor('Post');
    runtime.setNextResults([[{ id: 1, title: 'Draft' }]]);

    const rows = await collection
      .where({ id: 1 })
      .select('id', 'title')
      .updateAll((p, { fns }) => ({
        title: 'Draft',
        userId: p.views,
        views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
      }));

    expect({ rows, statements: statements(runtime) }).toEqual({
      rows: [{ id: 1, title: 'Draft' }],
      statements: [
        {
          ...postUpdate,
          sql: `${postUpdate.sql} RETURNING "posts"."id", "posts"."title"`,
        },
      ],
    });
  });

  it('updateAndCount sends the same statement and resolves to the count', async () => {
    const { collection, runtime } = createReturningCollectionFor('Post');
    runtime.setNextStats([{ affectedRows: 2 }]);

    const count = await collection.where({ id: 1 }).updateAndCount((p, { fns }) => ({
      title: 'Draft',
      userId: p.views,
      views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
    }));

    expect({ count, statements: statements(runtime) }).toEqual({
      count: 2,
      statements: [postUpdate],
    });
  });

  it('sets the values in the order the callback returned them, with update defaults after them', async () => {
    const contract = new PostgresContractSerializer().deserializeContract<OnUpdateContract>(
      onUpdateContractJson,
    );
    const runtime = createMockRuntime();
    const events = orm({ runtime, context: buildTestContextFromContract(contract) }).public.Event;
    runtime.setNextStats([{ affectedRows: 1 }]);

    await events.where({ id: 1 }).updateAndCount((e) => ({ touchedBy: e.revision, id: 2 }));

    expect(statements(runtime, contract)).toEqual([
      {
        sql: 'UPDATE "public"."event" SET "touchedBy" = "event"."revision", "id" = $1, "revision" = $2 WHERE ("event"."id" = $3)',
        params: [2, expect.any(String), 1],
      },
    ]);
  });

  it('with an empty object behaves as the object form does', async () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    runtime.setNextResults([[{ id: 1, name: 'Ada' }]]);

    const rows = await collection
      .where({ name: 'Ada' })
      .select('id', 'name')
      .updateAll(() => ({}));
    const count = await collection.where({ name: 'Ada' }).updateAndCount(() => ({}));

    expect({ rows, count, kinds: runtime.executions.map(({ plan }) => plan.ast.kind) }).toEqual({
      rows: [{ id: 1, name: 'Ada' }],
      count: 0,
      kinds: ['select'],
    });
  });

  it('refuses to set a key column by an expression on a database without RETURNING', async () => {
    const { collection } = createCollectionFor(
      'User',
      withoutCapabilityKeys(baseContract, ['returning']),
    );

    await expect(
      Promise.resolve().then(() =>
        collection
          .where({ name: 'Ada' })
          .updateAll((u, { fns }) => ({ id: fns.raw`${u.id} + 1`.returns('pg/int4@1') })),
      ),
    ).rejects.toMatchObject({ code: 'ORM.CAPABILITY_MISSING' });
  });

  it('updateAll throws the error its callback throws, and sends no statement', () => {
    const { collection, runtime } = createReturningCollectionFor('Post');
    const failure = new Error('callback failed');

    expect(() =>
      collection.where({ id: 1 }).updateAll(() => {
        throw failure;
      }),
    ).toThrow(failure);
    expect(runtime.executions).toEqual([]);
  });

  it('updateAndCount rejects with the error its callback throws, and sends no statement', async () => {
    const { collection, runtime } = createReturningCollectionFor('Post');
    const failure = new Error('callback failed');

    await expect(
      collection.where({ id: 1 }).updateAndCount(() => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(runtime.executions).toEqual([]);
  });

  it('refuses the discriminator as the object form does', () => {
    const poly = new PostgresContractSerializer().deserializeContract<PolyContract>(
      polyContractJson,
    );
    const tasks = orm({
      runtime: createMockRuntime(),
      context: buildTestContextFromContract(poly),
    }).public.Task.where({ id: 1 });

    expect(() =>
      tasks.updateAll((t) => ({ type: t.type }) as unknown as Record<string, never>),
    ).toThrow(expect.objectContaining({ code: 'ORM.FIELD_IMMUTABLE' }));
  });

  it('refuses an unknown field as the object form does', () => {
    const { collection: users } = createReturningCollectionFor('User');

    expect(() =>
      users
        .where({ id: 1 })
        .updateAll((u) => ({ nope: u.name }) as unknown as Record<string, never>),
    ).toThrow(fieldUnknown('User', 'nope'));
  });
});
