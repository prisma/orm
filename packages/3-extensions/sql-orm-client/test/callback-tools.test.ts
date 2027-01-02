import { createPostgresAdapter } from '@internal/adapter-postgres/test';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { websearchToTsquery } from '@internal/target-postgres/full-text';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { Collection } from '../src/collection';
import { and, not } from '../src/filters';
import { orm } from '../src/orm';
import { compileSelect, compileSelectWithIncludes } from '../src/query-plan-select';
import type { CollectionState } from '../src/types';
import { UserCollection } from './collection-chaining-fixture';
import { baseContract, createCollectionFor } from './collection-fixtures';
import { createMockRuntime, getTestAggregates, getTestContext } from './helpers';

const adapter = createPostgresAdapter();

function sqlOf(plan: SqlQueryPlan<unknown>): string {
  return adapter.lower(plan.ast, {
    contract: baseContract as unknown as PostgresContract,
    params: plan.params,
  }).sql;
}

function usersSql(state: CollectionState): string {
  return sqlOf(compileSelect(baseContract, 'User', state));
}

function usersSqlWithIncludes(state: CollectionState): string {
  return sqlOf(compileSelectWithIncludes(baseContract, getTestAggregates(), 'User', state));
}

const searchOf = (table: string) =>
  `(setweight(to_tsvector('english', coalesce("${table}"."name", '')), 'A') || setweight(to_tsvector('english', coalesce("${table}"."email", '')), 'B'))`;

const q = websearchToTsquery('alice');

describe('where with fns and indexes', () => {
  it('searches the document the index was built over', () => {
    const { collection } = createCollectionFor('User');

    const users = collection
      .select('id')
      .where((_u, { fns, indexes }) => fns.fullTextMatches(indexes.users_search, q));

    expect(usersSql(users.state)).toBe(
      `SELECT "users"."id" AS "id" FROM "public"."users" WHERE ${searchOf('users')} @@ websearch_to_tsquery('english', $1)`,
    );
  });

  it('still takes a condition from a field operation', () => {
    const { collection } = createCollectionFor('User');

    const users = collection.select('id').where((u) => u.name.ilike('a%'));

    expect(usersSql(users.state)).toBe(
      'SELECT "users"."id" AS "id" FROM "public"."users" WHERE "users"."name" ILIKE $1',
    );
  });

  it('combines a condition from fns with ORM conditions', () => {
    const { collection } = createCollectionFor('User');

    const users = collection
      .select('id')
      .where((u, { fns, indexes }) =>
        and(u.name.eq('Alice'), not(fns.fullTextMatches(indexes.users_search, q))),
      );

    expect(usersSql(users.state)).toBe(
      `SELECT "users"."id" AS "id" FROM "public"."users" WHERE ("users"."name" = $1 AND NOT (${searchOf('users')} @@ websearch_to_tsquery('english', $2)))`,
    );
  });

  it('combines ORM conditions with fns.and and fns.or', () => {
    const { collection } = createCollectionFor('User');

    const users = collection
      .select('id')
      .where((u, { fns }) =>
        fns.or(fns.and(u.name.ilike('a%'), fns.eq(u.id, 1)), u.email.eq('b@example.com')),
      );

    expect(usersSql(users.state)).toBe(
      'SELECT "users"."id" AS "id" FROM "public"."users" WHERE (("users"."name" ILIKE $1 AND "users"."id" = $2) OR "users"."email" = $3)',
    );
  });

  it('binds the index to the alias of a related table in a relation filter', () => {
    const { collection } = createCollectionFor('User');

    const users = collection
      .select('id')
      .where((u) =>
        u.invitedUsers.some((_invited, { fns, indexes }) =>
          fns.fullTextMatches(indexes.users_search, q),
        ),
      );

    expect(usersSql(users.state)).toBe(
      `SELECT "users"."id" AS "id" FROM "public"."users" WHERE EXISTS (SELECT "users_2"."invited_by_id" AS "_exists" FROM "public"."users" AS "users_2" WHERE ("users_2"."invited_by_id" = "users"."id" AND ${searchOf('users_2')} @@ websearch_to_tsquery('english', $1)))`,
    );
  });

  it('binds the index to the alias of a related table in an include refinement', () => {
    const { collection } = createCollectionFor('User');

    const users = collection
      .select('id')
      .include('invitedUsers', (invited) =>
        invited
          .select('id')
          .where((_u, { fns, indexes }) => fns.fullTextMatches(indexes.users_search, q)),
      );

    expect(usersSqlWithIncludes(users.state)).toBe(
      `SELECT "users"."id" AS "id", (SELECT coalesce(json_agg(json_build_object('id', "invitedUsers__rows"."id")), json_build_array()) AS "invitedUsers" FROM (SELECT "users_2"."id" AS "id" FROM "public"."users" AS "users_2" WHERE ("users_2"."invited_by_id" = "users"."id" AND ${searchOf('users_2')} @@ websearch_to_tsquery('english', $1))) AS "invitedUsers__rows") AS "invitedUsers" FROM "public"."users"`,
    );
  });
});

describe('orderBy with fns and indexes', () => {
  it('orders by a value from fns', () => {
    const { collection } = createCollectionFor('User');

    const users = collection
      .select('id')
      .orderBy([
        (_u, { fns, indexes }) => fns.fullTextRank(indexes.users_search, q).desc(),
        (u) => u.id.asc(),
      ]);

    expect(usersSql(users.state)).toBe(
      `SELECT "users"."id" AS "id" FROM "public"."users" ORDER BY ts_rank(${searchOf('users')}, websearch_to_tsquery('english', $1)) DESC, "users"."id" ASC`,
    );
  });
});

describe('the callback tools', () => {
  it('give a value from fns asc and desc, and a condition neither', () => {
    const { collection } = createCollectionFor('User');
    let tools: { rank: object; matches: object } | undefined;

    collection.where((_u, { fns, indexes }) => {
      const matches = fns.fullTextMatches(indexes.users_search, q);
      tools = { rank: fns.fullTextRank(indexes.users_search, q), matches };
      return matches;
    });

    expect({
      rankOrders: tools !== undefined && 'asc' in tools.rank && 'desc' in tools.rank,
      matchesOrders: tools !== undefined && ('asc' in tools.matches || 'desc' in tools.matches),
    }).toEqual({ rankOrders: true, matchesOrders: false });
  });

  it('make fns.and with a filter operand a nullable condition of the stack boolean codec', () => {
    const { collection } = createCollectionFor('User');
    let returnType: unknown;

    collection.where((u, { fns }) => {
      const condition = fns.and(u.posts.some(), fns.eq(u.id, 1));
      returnType = condition.returnType;
      return condition;
    });

    expect(returnType).toEqual({
      codecId: 'pg/bool@1',
      nullable: true,
      codec: { codecId: 'pg/bool@1' },
    });
  });

  it('make fns.and with two predicate results on fields that are not nullable a condition that is not nullable', () => {
    const { collection } = createCollectionFor('User');
    let returnType: unknown;

    collection.where((u, { fns }) => {
      const condition = fns.and(u.name.ilike('a%'), u.name.fullTextMatches(q));
      returnType = condition.returnType;
      return condition;
    });

    expect(returnType).toEqual({
      codecId: 'pg/bool@1',
      nullable: false,
      codec: { codecId: 'pg/bool@1' },
    });
  });

  it('read the indexes once', () => {
    const { collection } = createCollectionFor('User');
    let reads: readonly unknown[] = [];

    collection.where((u, tools) => {
      reads = [tools.indexes, tools.indexes];
      return u.id.eq(1);
    });

    expect(reads[0]).toBe(reads[1]);
  });

  it('bind a bare value in fns.raw in a client built with orm({ runtime, context, collections })', () => {
    const db = orm({
      runtime: createMockRuntime(),
      context: getTestContext(),
      collections: { User: UserCollection },
    }).public;

    const users = db.User.select('id').where((u, { fns }) =>
      fns.eq(u.id, fns.raw`${1}`.returns('pg/int4@1')),
    );

    expect(usersSql(users.state)).toBe(
      'SELECT "users"."id" AS "id" FROM "public"."users" WHERE "users"."id" = $1',
    );
  });

  it('send the backslashes of a fns.raw template as written', () => {
    const { collection } = createCollectionFor('User');

    const users = collection
      .select('id')
      .where((_u, { fns }) => fns.raw`"users"."name" ~ '^\w+\s\x'`.returns('pg/bool@1'))
      .orderBy((_u, { fns }) =>
        fns.raw`regexp_replace("users"."name", '\s', '')`.returns('pg/text@1').asc(),
      );

    expect(usersSql(users.state)).toBe(
      `SELECT "users"."id" AS "id" FROM "public"."users" WHERE "users"."name" ~ '^\\w+\\s\\x' ORDER BY regexp_replace("users"."name", '\\s', '') ASC`,
    );
  });

  it('refuse a bare value in fns.raw for an execution context without a raw codec inferer', () => {
    const { rawCodecInferer: _inferer, ...context } = getTestContext();
    const collection = new Collection({ runtime: createMockRuntime(), context }, 'User', {
      namespaceId: 'public',
    });

    expect(() =>
      collection.where((u, { fns }) => fns.eq(u.id, fns.raw`${1}`.returns('pg/int4@1'))),
    ).toThrow(expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }));
  });
});
