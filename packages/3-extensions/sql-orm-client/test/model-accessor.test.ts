import type { CodecTrait } from '@internal/framework-components/codec';
import { dataTypeId } from '@internal/framework-components/codec';
import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import {
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  ExistsExpr,
  JoinAst,
  ListExpression,
  NotExpr,
  NullCheckExpr,
  OperationExpr,
  OrderByItem,
  ParamRef,
  PreparedParamRef,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { createModelAccessor } from '../src/model-accessor';
import {
  buildMixedPolyContract,
  fieldUnknown,
  getTestContext,
  getTestContract,
  unmappedColumnPassed,
  withPatchedDomainModels,
} from './helpers';
import { unboundTables } from './unbound-tables';

describe('createModelAccessor', () => {
  const context = getTestContext();

  function paramRef(table: string, column: string, value: unknown): ParamRef {
    const tables = unboundTables(context.contract.storage) as Record<
      string,
      { columns: Record<string, { codecId?: string }> } | undefined
    >;
    const codecId = tables[table]?.columns[column]?.codecId;
    return codecId ? ParamRef.of(value, { codec: { codecId } }) : ParamRef.of(value);
  }

  function expectBinaryParam(
    actual: { buildAst(): unknown },
    table: string,
    column: string,
    op: BinaryExpr['op'],
    value: unknown,
  ) {
    expect(actual.buildAst()).toEqual(
      new BinaryExpr(op, ColumnRef.of(table, column), paramRef(table, column, value)),
    );
  }

  function makeDescriptors(
    entries: Record<string, readonly CodecTrait[]>,
  ): typeof context.codecDescriptors {
    const map = new Map(
      Object.entries(entries).map(([codecId, traits]) => [
        codecId,
        {
          codecId,
          traits,
          paramsSchema: {
            '~standard': {
              version: 1 as const,
              vendor: 'test',
              validate: (_value: unknown) => ({ value: undefined }),
            },
          },
          isParameterized: false,
          dataType: dataTypeId('demo/fixture'),
          // The trait-gating tests don't materialize codecs; the factory is shape-only and never invoked.
          factory: () => () => {
            throw new Error('test descriptor factory not exercised');
          },
        },
      ]),
    );
    return {
      descriptorFor: (id) => map.get(id),
      codecRefForColumn: () => undefined,
      values: function* () {
        yield* map.values();
      },
    };
  }

  it('creates scalar comparison operators and maps fields to columns', () => {
    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    const post = createModelAccessor(
      context,
      'public',
      'Post',
      createCollectionTables(context.contract, 'public', 'Post'),
    );

    expectBinaryParam(user['name']!.eq('Alice'), 'users', 'name', 'eq', 'Alice');
    expectBinaryParam(
      user['email']!.neq('test@example.com'),
      'users',
      'email',
      'neq',
      'test@example.com',
    );
    expectBinaryParam(post['views']!.gt(1000), 'posts', 'views', 'gt', 1000);
    expectBinaryParam(post['views']!.lt(100), 'posts', 'views', 'lt', 100);
    expectBinaryParam(post['id']!.gte(5), 'posts', 'id', 'gte', 5);
    expectBinaryParam(post['id']!.lte(10), 'posts', 'id', 'lte', 10);
    expectBinaryParam(post['userId']!.eq(42), 'posts', 'user_id', 'eq', 42);
    expectBinaryParam(user['name']!.like('%Ali%'), 'users', 'name', 'like', '%Ali%');
  });

  it('creates ilike as trait-matched extension operation returning predicate', () => {
    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    const ilike = user['name']!.ilike;
    const result = ilike('%ali%');
    expect(result).toBeInstanceOf(OperationExpr);
    const op = result as OperationExpr;
    expect(op.method).toBe('ilike');
    expect(op.self).toEqual(ColumnRef.of('users', 'name'));
  });

  it('does not expose ilike on non-textual fields', () => {
    const post = createModelAccessor(
      context,
      'public',
      'Post',
      createCollectionTables(context.contract, 'public', 'Post'),
    );
    const field = post['views'] as unknown as Record<string, unknown>;
    expect(field['ilike']).toBeUndefined();
  });

  it('creates list literal, null check, and order directive helpers', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'Post',
      createCollectionTables(context.contract, 'public', 'Post'),
    );

    expect(accessor['id']!.in([1, 2, 3]).buildAst()).toEqual(
      BinaryExpr.in(
        ColumnRef.of('posts', 'id'),
        ListExpression.of([
          paramRef('posts', 'id', 1),
          paramRef('posts', 'id', 2),
          paramRef('posts', 'id', 3),
        ]),
      ),
    );
    expect(accessor['id']!.notIn([4, 5]).buildAst()).toEqual(
      BinaryExpr.notIn(
        ColumnRef.of('posts', 'id'),
        ListExpression.of([paramRef('posts', 'id', 4), paramRef('posts', 'id', 5)]),
      ),
    );
    expect(accessor['id']!.asc()).toEqual(OrderByItem.asc(ColumnRef.of('posts', 'id')));
    expect(accessor['id']!.desc()).toEqual(OrderByItem.desc(ColumnRef.of('posts', 'id')));

    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    expect(user['email']!.isNull().buildAst()).toEqual(
      NullCheckExpr.isNull(ColumnRef.of('users', 'email')),
    );
    expect(user['email']!.isNotNull().buildAst()).toEqual(
      NullCheckExpr.isNotNull(ColumnRef.of('users', 'email')),
    );
  });

  describe('a comparison is a condition of the boolean codec', () => {
    const tables = (model: string) => createCollectionTables(context.contract, 'public', model);
    const user = createModelAccessor(context, 'public', 'User', tables('User'));
    const post = createModelAccessor(context, 'public', 'Post', tables('Post'));
    const userTag = createModelAccessor(context, 'public', 'UserTag', tables('UserTag'));
    const nullable = (condition: { returnType: { codecId: string; nullable: boolean } }) => {
      expect(condition.returnType.codecId).toBe('pg/bool@1');
      return condition.returnType.nullable;
    };

    it('is never nullable for a null check or an equality with null', () => {
      expect(nullable(user.invitedById.isNull())).toBe(false);
      expect(nullable(user.invitedById.isNotNull())).toBe(false);
      expect(nullable(user.invitedById.eq(null))).toBe(false);
      expect(nullable(user.invitedById.neq(null))).toBe(false);
    });

    it('is nullable for eq, neq and like when the field or the operand is nullable', () => {
      expect(nullable(user.id.eq(1))).toBe(false);
      expect(nullable(user.id.neq(1))).toBe(false);
      expect(nullable(user.invitedById.eq(1))).toBe(true);
      expect(nullable(user.invitedById.neq(1))).toBe(true);
      expect(nullable(user.id.eq(user.invitedById))).toBe(true);
      expect(nullable(user.name.like('%a%'))).toBe(false);
      expect(nullable(userTag.note.like('%a%'))).toBe(true);
    });

    it('is nullable for an order or membership test when the field or an operand is nullable', () => {
      expect(nullable(post.views.gt(1))).toBe(false);
      expect(nullable(post.views.gte(1))).toBe(false);
      expect(nullable(post.views.lt(1))).toBe(false);
      expect(nullable(post.views.lte(1))).toBe(false);
      expect(nullable(user.invitedById.gt(1))).toBe(true);
      expect(nullable(user.id.lte(user.invitedById))).toBe(true);
      expect(nullable(post.views.in([1, 2]))).toBe(false);
      expect(nullable(post.views.notIn([1, 2]))).toBe(false);
      expect(nullable(user.invitedById.in([1]))).toBe(true);
      expect(nullable(user.invitedById.notIn([1]))).toBe(true);
      const ids = {
        returnType: { codecId: 'pg/int4@1', nullable: false, many: true, elementNullable: false },
        buildAst: () => PreparedParamRef.of('ids', { codecId: 'pg/int4@1', many: true }, false),
      } as const;
      expect(nullable(post.views.in(ids))).toBe(false);
      expect(nullable(user.invitedById.notIn(ids))).toBe(true);
    });
  });

  it('creates some() relation filters as EXISTS subqueries', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );

    expect(accessor['posts']!.some()).toEqual(
      ExistsExpr.exists(
        SelectAst.from(TableSource.named('posts', undefined, 'public'))
          .withProjection([ProjectionItem.of('_exists', ColumnRef.of('posts', 'user_id'))])
          .withWhere(BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id'))),
      ),
    );
  });

  it('creates none() and every() relation filters with NOT EXISTS semantics', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );

    const noneExpr = accessor['posts']!.none({ views: 10 }) as ExistsExpr;
    expect(noneExpr.notExists).toBe(true);
    expect(noneExpr.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id')),
        BinaryExpr.eq(ColumnRef.of('posts', 'views'), paramRef('posts', 'views', 10)),
      ]),
    );

    const everyExpr = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['posts']!.every((post) => post['views']!.gt(10)) as ExistsExpr;
    expect(everyExpr.notExists).toBe(true);
    expect(everyExpr.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id')),
        new NotExpr(BinaryExpr.gt(ColumnRef.of('posts', 'views'), paramRef('posts', 'views', 10))),
      ]),
    );
  });

  it('treats every({}) as vacuously true and none() as a plain anti-exists join', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );

    expect(accessor['posts']!.every({})).toEqual(AndExpr.true());

    const expr = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['posts']!.none() as ExistsExpr;
    expect(expr.notExists).toBe(true);
    expect(expr.subquery.where).toEqual(
      BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id')),
    );
  });

  it('supports nested relation filters', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    const expr = accessor['posts']!.some((post) =>
      post['comments']!.some((comment) => comment['body']!.like('%urgent%')),
    ) as ExistsExpr;

    expect(expr.subquery.where!.kind).toBe('and');
    const where = expr.subquery.where! as AndExpr;
    expect(where.exprs[1]!.kind).toBe('exists');
  });

  it('gives sibling relation filters over one table distinct aliases', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    const first = accessor['posts']!.some((post) => post['views']!.gt(10)) as ExistsExpr;
    const second = accessor['posts']!.none((post) => post['views']!.gt(20)) as ExistsExpr;

    expect(first.subquery.from).toEqual(TableSource.named('posts', undefined, 'public'));
    expect(first.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id')),
        BinaryExpr.gt(ColumnRef.of('posts', 'views'), paramRef('posts', 'views', 10)),
      ]),
    );
    expect(second.subquery.from).toEqual(TableSource.named('posts', 'posts_2', 'public'));
    expect(second.subquery.projection).toEqual([
      ProjectionItem.of('_exists', ColumnRef.of('posts_2', 'user_id')),
    ]);
    expect(second.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('posts_2', 'user_id'), ColumnRef.of('users', 'id')),
        BinaryExpr.gt(ColumnRef.of('posts_2', 'views'), paramRef('posts', 'views', 20)),
      ]),
    );
  });

  it('aliases a nested relation that returns to the root table', () => {
    const expr = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['posts']!.some((post) =>
      post['author']!.some((author) => author['name']!.eq('Alice')),
    ) as ExistsExpr;
    const nested = (expr.subquery.where as AndExpr).exprs[1] as ExistsExpr;

    expect(expr.subquery.from).toEqual(TableSource.named('posts', undefined, 'public'));
    expect(nested.subquery.from).toEqual(TableSource.named('users', 'users_2', 'public'));
    expect(nested.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('users_2', 'id'), ColumnRef.of('posts', 'user_id')),
        BinaryExpr.eq(ColumnRef.of('users_2', 'name'), paramRef('users', 'name', 'Alice')),
      ]),
    );
  });

  it('keeps a name taken inside one relation filter taken for a later sibling', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    accessor['posts']!.some((post) => post['author']!.some());
    const sibling = accessor['invitedUsers']!.some() as ExistsExpr;

    expect(sibling.subquery.from).toEqual(TableSource.named('users', 'users_3', 'public'));
  });

  it('gives each accessor its own aliases', () => {
    createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['posts']!.some();
    const expr = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['posts']!.some() as ExistsExpr;

    expect(expr.subquery.from).toEqual(TableSource.named('posts', undefined, 'public'));
  });

  it('aliases both directions of ordinary self-relation predicates', () => {
    const children = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['invitedUsers']!.some((invitee) => invitee['name']!.eq('Bob')) as ExistsExpr;
    const inviter = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['invitedBy']!.some((invitedBy) => invitedBy['name']!.eq('Alice')) as ExistsExpr;

    expect(children.subquery.from).toEqual(TableSource.named('users', 'users_2', 'public'));
    expect(children.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('users_2', 'invited_by_id'), ColumnRef.of('users', 'id')),
        BinaryExpr.eq(ColumnRef.of('users_2', 'name'), paramRef('users', 'name', 'Bob')),
      ]),
    );
    expect(inviter.subquery.from).toEqual(TableSource.named('users', 'users_2', 'public'));
    expect(inviter.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('users_2', 'id'), ColumnRef.of('users', 'invited_by_id')),
        BinaryExpr.eq(ColumnRef.of('users_2', 'name'), paramRef('users', 'name', 'Alice')),
      ]),
    );
  });

  it('allocates distinct aliases for sibling predicates from one accessor', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    const children = accessor['invitedUsers']!.some((invitee) =>
      invitee['name']!.eq('Bob'),
    ) as ExistsExpr;
    const inviter = accessor['invitedBy']!.some((invitedBy) =>
      invitedBy['name']!.eq('Alice'),
    ) as ExistsExpr;

    expect(children.subquery.from).toEqual(TableSource.named('users', 'users_2', 'public'));
    expect(inviter.subquery.from).toEqual(TableSource.named('users', 'users_3', 'public'));
  });

  it('correlates repeated self-relation predicates to the immediate parent alias', () => {
    const expr = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['invitedUsers']!.some((child) =>
      child['invitedUsers']!.some((grandchild) => grandchild['name']!.eq('Dan')),
    ) as ExistsExpr;
    const outerWhere = expr.subquery.where as AndExpr;
    const nested = outerWhere.exprs[1] as ExistsExpr;

    expect(expr.subquery.from).toEqual(TableSource.named('users', 'users_2', 'public'));
    expect(outerWhere.exprs[0]).toEqual(
      BinaryExpr.eq(ColumnRef.of('users_2', 'invited_by_id'), ColumnRef.of('users', 'id')),
    );
    expect(nested.subquery.from).toEqual(TableSource.named('users', 'users_3', 'public'));
    expect(nested.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('users_3', 'invited_by_id'), ColumnRef.of('users_2', 'id')),
        BinaryExpr.eq(ColumnRef.of('users_3', 'name'), paramRef('users', 'name', 'Dan')),
      ]),
    );
  });

  it('keeps proxy symbol access undefined and relation shorthand maps null and undefined', () => {
    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    expect((user as Record<PropertyKey, unknown>)[Symbol.iterator]).toBeUndefined();

    // Unknown fields in a shorthand predicate are surfaced loudly — silent skip would drop user intent (a typo'd filter would match every row).
    // @ts-expect-error Post has no such field
    expect(() => user['posts']!.some({ unknown: 'value' })).toThrow(
      fieldUnknown('Post', 'unknown'),
    );

    // Undefined values are skipped before the field lookup, so a shorthand with an unknown field and undefined value is a no-op.
    const someUndefined = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    )['posts']!.some({
      // @ts-expect-error Post has no such field
      unknown: undefined,
    }) as ExistsExpr;
    expect(someUndefined.subquery.where).toEqual(
      BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id')),
    );

    const post = createModelAccessor(
      context,
      'public',
      'Post',
      createCollectionTables(context.contract, 'public', 'Post'),
    );
    const nullExpr = post['comments']!.some({ body: null }) as ExistsExpr;
    expect(nullExpr.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('comments', 'post_id'), ColumnRef.of('posts', 'id')),
        NullCheckExpr.isNull(ColumnRef.of('comments', 'body')),
      ]),
    );
  });

  it('throws when relation metadata is incomplete', () => {
    const base = getTestContract();
    const brokenJoinContract = withPatchedDomainModels(base, (models) => ({
      ...models,
      User: {
        ...(models['User'] as Record<string, unknown>),
        relations: {
          posts: {
            to: { model: 'Post', namespace: 'public' },
            cardinality: '1:N',
            on: {
              localFields: [],
              targetFields: [],
            },
          },
        },
      },
    }));

    expect(() =>
      (
        createModelAccessor(
          { ...context, contract: brokenJoinContract } as never,
          'public',
          'User',
          createCollectionTables(brokenJoinContract, 'public', 'User'),
        ) as unknown as Record<string, { some: () => unknown }>
      )['posts']!.some(),
    ).toThrow(/missing join columns/);
  });

  it('supports composite relation joins and refuses a join with a missing target field', () => {
    const base = getTestContract();
    const compositeContract = withPatchedDomainModels(base, (models) => {
      const user = models['User'] as {
        storage: Record<string, unknown>;
        relations: Record<string, unknown>;
      };
      return {
        ...models,
        User: {
          ...user,
          storage: {
            ...user.storage,
            table: 'users_alt',
          },
          relations: {
            ...user.relations,
            posts: {
              to: { model: 'Post', namespace: 'public' },
              cardinality: '1:N',
              on: {
                localFields: ['id', 'email'],
                targetFields: ['userId', 'title'],
              },
            },
          },
        },
      };
    });

    const compositeExpr = (
      createModelAccessor(
        { ...context, contract: compositeContract } as never,
        'public',
        'User',
        createCollectionTables(compositeContract, 'public', 'User'),
      ) as unknown as Record<string, { some: () => unknown }>
    )['posts']!.some() as ExistsExpr;
    expect(compositeExpr.subquery.projection).toEqual([
      ProjectionItem.of('_exists', ColumnRef.of('posts', 'user_id')),
    ]);
    expect(compositeExpr.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users_alt', 'id')),
        BinaryExpr.eq(ColumnRef.of('posts', 'title'), ColumnRef.of('users_alt', 'email')),
      ]),
    );

    const noTargetFieldsContract = withPatchedDomainModels(base, (models) => {
      const user = models['User'] as {
        storage: Record<string, unknown>;
        relations: Record<string, unknown>;
      };
      return {
        ...models,
        User: {
          ...user,
          storage: {
            ...user.storage,
            table: 'users_alt',
          },
          relations: {
            ...user.relations,
            posts: {
              to: { model: 'Post', namespace: 'public' },
              cardinality: '1:N',
              on: {
                localFields: ['id', 'name'],
                targetFields: [undefined, 'title'],
              },
            },
          },
        },
      };
    });

    expect(() =>
      (
        createModelAccessor(
          { ...context, contract: noTargetFieldsContract } as never,
          'public',
          'User',
          createCollectionTables(noTargetFieldsContract, 'public', 'User'),
        ) as unknown as Record<string, { some: () => unknown }>
      )['posts']!.some(),
    ).toThrow('has no field "undefined" the contract names');
  });

  it('fails with an internal error for a field whose storage table is not declared', () => {
    const base = getTestContract();
    const storageFallbackContract = withPatchedDomainModels(base, (models) => {
      const user = models['User'] as { storage: Record<string, unknown> };
      return {
        ...models,
        User: {
          ...user,
          storage: {
            ...user.storage,
            table: 'users_storage',
          },
        },
      };
    });

    // Contract claims the User model lives in `users_storage`, but storage.tables has no entry for it. The Proxy returns undefined for fields whose column cannot be resolved, matching plain JS object semantics. Downstream consumers (or TypeScript at compile time) are responsible for noticing the missing column.
    const accessor = createModelAccessor(
      { ...context, contract: storageFallbackContract } as never,
      'public',
      'User',
      createCollectionTables(storageFallbackContract, 'public', 'User'),
    );
    expect(() => accessor['name']).toThrow(
      'Field "User.name" maps column "name", which table "users_storage" does not have',
    );
  });

  it('refuses a field the model storage does not map, even when its table has a column of that name', () => {
    const base = getTestContract();
    const modelNameFallbackContract = withPatchedDomainModels(base, (models) => ({
      ...models,
      User: {
        ...(models['User'] as Record<string, unknown>),
        storage: { namespaceId: 'public', table: 'users' },
        relations: {},
      },
    }));

    expect(
      () =>
        createModelAccessor(
          { ...context, contract: modelNameFallbackContract } as never,
          'public',
          'User',
          createCollectionTables(modelNameFallbackContract, 'public', 'User'),
        )['name'],
    ).toThrow(unmappedColumnPassed('User', 'users', 'name'));
  });

  it('combines relation shorthand fields with and()', () => {
    const accessor = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    const predicate = accessor['posts']!.some({ title: 'A', views: 1 }) as ExistsExpr;

    expect(predicate.subquery.where).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('posts', 'user_id'), ColumnRef.of('users', 'id')),
        AndExpr.of([
          BinaryExpr.eq(ColumnRef.of('posts', 'title'), paramRef('posts', 'title', 'A')),
          BinaryExpr.eq(ColumnRef.of('posts', 'views'), paramRef('posts', 'views', 1)),
        ]),
      ]),
    );
  });

  describe('runtime trait-gating', () => {
    it('only creates equality methods when codec has equality trait', () => {
      const codecDescriptors = makeDescriptors({ 'pg/int4@1': ['equality'] });
      const accessor = createModelAccessor(
        { ...context, codecDescriptors },
        'public',
        'Post',
        createCollectionTables({ ...context, codecDescriptors }.contract, 'public', 'Post'),
      );
      const field = accessor['id'] as unknown as Record<string, unknown>;

      expect(typeof field['eq']).toBe('function');
      expect(typeof field['neq']).toBe('function');
      expect(typeof field['in']).toBe('function');
      expect(typeof field['notIn']).toBe('function');
      expect(typeof field['isNull']).toBe('function');
      expect(typeof field['isNotNull']).toBe('function');

      expect(field['gt']).toBeUndefined();
      expect(field['lt']).toBeUndefined();
      expect(field['gte']).toBeUndefined();
      expect(field['lte']).toBeUndefined();
      expect(field['like']).toBeUndefined();
      expect(field['asc']).toBeUndefined();
      expect(field['desc']).toBeUndefined();
    });

    it('creates all methods when codec has all relevant traits', () => {
      const codecDescriptors = makeDescriptors({
        'pg/text@1': ['equality', 'order', 'textual'],
      });
      const accessor = createModelAccessor(
        { ...context, codecDescriptors },
        'public',
        'User',
        createCollectionTables({ ...context, codecDescriptors }.contract, 'public', 'User'),
      );
      const field = accessor['name'] as unknown as Record<string, unknown>;

      for (const method of [
        'eq',
        'neq',
        'gt',
        'lt',
        'gte',
        'lte',
        'like',
        'in',
        'notIn',
        'isNull',
        'isNotNull',
        'asc',
        'desc',
      ]) {
        expect(typeof field[method]).toBe('function');
      }
    });

    it('throws when relation shorthand filter targets a field without equality trait', () => {
      const codecDescriptors = makeDescriptors({ 'pg/int4@1': ['order'] });
      const accessor = createModelAccessor(
        { ...context, codecDescriptors },
        'public',
        'Post',
        createCollectionTables({ ...context, codecDescriptors }.contract, 'public', 'Post'),
      );

      expect(() => accessor['comments']!.some({ postId: 42 })).toThrow(
        /does not support equality comparisons/,
      );
    });
  });

  describe('variant-aware field resolution', () => {
    const polyContext = { ...context, contract: buildMixedPolyContract() };

    // Codecs come from the patched poly contract's storage, not the base
    // test contract that the outer `paramRef` helper reads.
    function polyParam(table: string, column: string, value: unknown): ParamRef {
      const tables = unboundTables(polyContext.contract.storage) as Record<
        string,
        { columns: Record<string, { codecId?: string }> } | undefined
      >;
      const codecId = tables[table]?.columns[column]?.codecId;
      return codecId ? ParamRef.of(value, { codec: { codecId } }) : ParamRef.of(value);
    }

    // The base `Task` accessor type carries only base fields; the patched poly
    // contract adds variant columns at runtime. View the accessor as a bag of
    // comparison methods so the runtime resolution can be asserted regardless
    // of the static base type.
    interface FieldOps {
      eq(value: unknown): { buildAst(): unknown };
      gte(value: unknown): { buildAst(): unknown };
    }
    type FieldBag = Record<string, FieldOps | undefined>;

    it('resolves an MTI variant column against the joined variant table', () => {
      const feature = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'feature',
      ) as unknown as FieldBag;
      // `priority` lives on the joined `features` table, not the base `tasks`.
      expect(feature['priority']!.gte(3).buildAst()).toEqual(
        new BinaryExpr(
          'gte',
          ColumnRef.of('features', 'priority'),
          polyParam('features', 'priority', 3),
        ),
      );
    });

    it('keeps base columns qualified against the base table when a variant is selected', () => {
      const feature = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'feature',
      ) as unknown as FieldBag;
      expect(feature['title']!.eq('Dark mode').buildAst()).toEqual(
        new BinaryExpr(
          'eq',
          ColumnRef.of('tasks', 'title'),
          polyParam('tasks', 'title', 'Dark mode'),
        ),
      );
    });

    it('does not expose another variant column for the selected variant', () => {
      const feature = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'feature',
      ) as unknown as FieldBag;
      expect(feature['priority']).toBeDefined();
      const bug = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'bug',
      ) as unknown as FieldBag;
      // Bug is STI — its `severity` rides the base table, never the features join.
      expect(bug['severity']!.eq('critical').buildAst()).toEqual(
        new BinaryExpr(
          'eq',
          ColumnRef.of('tasks', 'severity'),
          polyParam('tasks', 'severity', 'critical'),
        ),
      );
      // Selecting an STI variant must not surface the MTI variant column.
      expect(() => bug['priority']).toThrow(fieldUnknown('Bug', 'priority'));
    });

    it('leaves base resolution untouched when no variant is selected', () => {
      const task = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
      ) as unknown as FieldBag;
      expect(task['title']!.eq('x').buildAst()).toEqual(
        new BinaryExpr('eq', ColumnRef.of('tasks', 'title'), polyParam('tasks', 'title', 'x')),
      );
      expect(() => task['priority']).toThrow(fieldUnknown('Task', 'priority'));
    });
  });

  describe('variant-aware relation resolution', () => {
    const polyContext = { ...context, contract: buildMixedPolyContract() };

    interface RelationOps {
      some(predicate?: unknown): unknown;
    }
    type RelationBag = Record<string, RelationOps | undefined>;

    it('correlates an MTI variant relation predicate against the variant table', () => {
      const feature = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'feature',
      ) as unknown as RelationBag;

      const expr = feature['assignee']!.some() as ExistsExpr;

      expect(expr.notExists).toBe(false);
      expect(expr.subquery.from).toEqual(TableSource.named('assignees', undefined, 'public'));
      expect(expr.subquery.projection).toEqual([
        ProjectionItem.of('_exists', ColumnRef.of('assignees', 'id')),
      ]);
      expect(expr.subquery.where).toEqual(
        BinaryExpr.eq(ColumnRef.of('assignees', 'id'), ColumnRef.of('features', 'assignee_id')),
      );
    });

    it('correlates an STI variant relation predicate against the base table', () => {
      const bug = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'bug',
      ) as unknown as RelationBag;

      const expr = bug['assignee']!.some() as ExistsExpr;

      expect(expr.notExists).toBe(false);
      expect(expr.subquery.from).toEqual(TableSource.named('assignees', undefined, 'public'));
      expect(expr.subquery.where).toEqual(
        BinaryExpr.eq(ColumnRef.of('assignees', 'id'), ColumnRef.of('tasks', 'assignee_id')),
      );
    });

    it('does not expose the variant-declared relation without narrowing', () => {
      const task = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
      ) as unknown as RelationBag;
      expect(() => task['assignee']).toThrow(fieldUnknown('Task', 'assignee'));
    });

    it('keeps a base relation resolving against the base table when a variant is selected', () => {
      const feature = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'feature',
      ) as unknown as RelationBag;

      const expr = feature['subtasks']!.some() as ExistsExpr;

      expect(expr.subquery.from).toEqual(TableSource.named('tasks', 'tasks_2', 'public'));
      expect(expr.subquery.where).toEqual(
        BinaryExpr.eq(ColumnRef.of('tasks_2', 'parent_id'), ColumnRef.of('tasks', 'id')),
      );
    });

    it('does not consume an alias when resolving an already joined variant source', () => {
      const feature = createModelAccessor(
        polyContext,
        'public',
        'Task',
        createCollectionTables(polyContext.contract, 'public', 'Task'),
        'feature',
      ) as unknown as RelationBag;

      feature['assignee']!.some();
      const expr = feature['subtasks']!.some() as ExistsExpr;

      expect(expr.subquery.from).toEqual(TableSource.named('tasks', 'tasks_2', 'public'));
    });
  });

  describe('M:N relation filters via junction', () => {
    it('some() emits EXISTS through junction (single-key)', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'User',
        createCollectionTables(context.contract, 'public', 'User'),
      ) as unknown as Record<string, { some: (pred?: unknown) => unknown }>;

      const expr = accessor['tags']!.some() as ExistsExpr;

      expect(expr.notExists).toBe(false);
      expect(expr.subquery.from).toEqual(TableSource.named('tags', undefined, 'public'));
      expect(expr.subquery.joins).toEqual([
        JoinAst.inner(
          TableSource.named('user_tags', undefined, 'public'),
          BinaryExpr.eq(ColumnRef.of('user_tags', 'tag_id'), ColumnRef.of('tags', 'id')),
        ),
      ]);
      expect(expr.subquery.where).toEqual(
        BinaryExpr.eq(ColumnRef.of('user_tags', 'user_id'), ColumnRef.of('users', 'id')),
      );
    });

    it('some(pred) AND-s junction correlation with predicate', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'User',
        createCollectionTables(context.contract, 'public', 'User'),
      ) as unknown as Record<string, { some: (pred: (c: unknown) => unknown) => unknown }>;

      const expr = accessor['tags']!.some((c: unknown) =>
        (c as Record<string, { eq: (v: unknown) => unknown }>)['name']!.eq('Rust'),
      ) as ExistsExpr;

      expect(expr.notExists).toBe(false);
      expect(expr.subquery.where).toEqual(
        AndExpr.of([
          BinaryExpr.eq(ColumnRef.of('user_tags', 'user_id'), ColumnRef.of('users', 'id')),
          BinaryExpr.eq(ColumnRef.of('tags', 'name'), paramRef('tags', 'name', 'Rust')),
        ]),
      );
    });

    it('none() emits NOT EXISTS through junction', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'User',
        createCollectionTables(context.contract, 'public', 'User'),
      ) as unknown as Record<string, { none: (pred?: unknown) => unknown }>;

      const expr = accessor['tags']!.none() as ExistsExpr;
      expect(expr.notExists).toBe(true);
      expect(expr.subquery.where).toEqual(
        BinaryExpr.eq(ColumnRef.of('user_tags', 'user_id'), ColumnRef.of('users', 'id')),
      );
    });

    it('every(pred) emits NOT EXISTS(… AND NOT(pred)) through junction', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'User',
        createCollectionTables(context.contract, 'public', 'User'),
      ) as unknown as Record<string, { every: (pred: (c: unknown) => unknown) => unknown }>;

      const expr = accessor['tags']!.every((c: unknown) =>
        (c as Record<string, { eq: (v: unknown) => unknown }>)['name']!.eq('Rust'),
      ) as ExistsExpr;

      expect(expr.notExists).toBe(true);
      expect(expr.subquery.where).toEqual(
        AndExpr.of([
          BinaryExpr.eq(ColumnRef.of('user_tags', 'user_id'), ColumnRef.of('users', 'id')),
          new NotExpr(
            BinaryExpr.eq(ColumnRef.of('tags', 'name'), paramRef('tags', 'name', 'Rust')),
          ),
        ]),
      );
    });

    it('every({}) is vacuously true for M:N relations', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'User',
        createCollectionTables(context.contract, 'public', 'User'),
      ) as unknown as Record<string, { every: (pred: unknown) => unknown }>;

      expect(accessor['tags']!.every({})).toEqual(AndExpr.true());
    });

    it('gives sibling M:N filters distinct related and junction aliases', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'User',
        createCollectionTables(context.contract, 'public', 'User'),
      ) as unknown as Record<string, { some: () => unknown }>;
      accessor['tags']!.some();
      const expr = accessor['tags']!.some() as ExistsExpr;

      expect(expr.subquery.from).toEqual(TableSource.named('tags', 'tags_2', 'public'));
      expect(expr.subquery.joins).toEqual([
        JoinAst.inner(
          TableSource.named('user_tags', 'user_tags_2', 'public'),
          BinaryExpr.eq(ColumnRef.of('user_tags_2', 'tag_id'), ColumnRef.of('tags_2', 'id')),
        ),
      ]);
      expect(expr.subquery.where).toEqual(
        BinaryExpr.eq(ColumnRef.of('user_tags_2', 'user_id'), ColumnRef.of('users', 'id')),
      );
    });

    it('some() emits EXISTS with composite-key AND-ed junction join', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'Project',
        createCollectionTables(context.contract, 'public', 'Project'),
      ) as unknown as Record<string, { some: () => unknown }>;

      const expr = accessor['related']!.some() as ExistsExpr;

      expect(expr.subquery.joins).toEqual([
        JoinAst.inner(
          TableSource.named('project_links', undefined, 'public'),
          AndExpr.of([
            BinaryExpr.eq(
              ColumnRef.of('project_links', 'dst_tenant_id'),
              ColumnRef.of('projects_2', 'tenant_id'),
            ),
            BinaryExpr.eq(
              ColumnRef.of('project_links', 'dst_id'),
              ColumnRef.of('projects_2', 'id'),
            ),
          ]),
        ),
      ]);
      expect(expr.subquery.where).toEqual(
        AndExpr.of([
          BinaryExpr.eq(
            ColumnRef.of('project_links', 'src_tenant_id'),
            ColumnRef.of('projects', 'tenant_id'),
          ),
          BinaryExpr.eq(ColumnRef.of('project_links', 'src_id'), ColumnRef.of('projects', 'id')),
        ]),
      );
    });

    it('aliases the related table for self-referential M:N predicates', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'Project',
        createCollectionTables(context.contract, 'public', 'Project'),
      ) as unknown as Record<string, { some: (pred: (c: unknown) => unknown) => unknown }>;

      const expr = accessor['related']!.some((c: unknown) =>
        (c as Record<string, { eq: (v: unknown) => unknown }>)['name']!.eq('Apollo'),
      ) as ExistsExpr;

      expect(expr.subquery.from).toEqual(TableSource.named('projects', 'projects_2', 'public'));
      expect(expr.subquery.projection).toEqual([
        ProjectionItem.of('_exists', ColumnRef.of('projects_2', 'tenant_id')),
      ]);
      expect(expr.subquery.where).toEqual(
        AndExpr.of([
          AndExpr.of([
            BinaryExpr.eq(
              ColumnRef.of('project_links', 'src_tenant_id'),
              ColumnRef.of('projects', 'tenant_id'),
            ),
            BinaryExpr.eq(ColumnRef.of('project_links', 'src_id'), ColumnRef.of('projects', 'id')),
          ]),
          BinaryExpr.eq(ColumnRef.of('projects_2', 'name'), paramRef('projects', 'name', 'Apollo')),
        ]),
      );
    });

    it('uses distinct child and junction aliases for repeated self-referential M:N predicates', () => {
      const accessor = createModelAccessor(
        context,
        'public',
        'Project',
        createCollectionTables(context.contract, 'public', 'Project'),
      ) as unknown as Record<string, { some: (pred: (c: unknown) => unknown) => unknown }>;

      const expr = accessor['related']!.some((related: unknown) =>
        (related as Record<string, { some: (pred: (c: unknown) => unknown) => unknown }>)[
          'related'
        ]!.some((nested: unknown) =>
          (nested as Record<string, { eq: (v: unknown) => unknown }>)['name']!.eq('Gamma'),
        ),
      ) as ExistsExpr;
      const outerWhere = expr.subquery.where as AndExpr;
      const nested = outerWhere.exprs[1] as ExistsExpr;

      expect(expr.subquery.from).toEqual(TableSource.named('projects', 'projects_2', 'public'));
      expect(expr.subquery.joins).toEqual([
        JoinAst.inner(
          TableSource.named('project_links', undefined, 'public'),
          AndExpr.of([
            BinaryExpr.eq(
              ColumnRef.of('project_links', 'dst_tenant_id'),
              ColumnRef.of('projects_2', 'tenant_id'),
            ),
            BinaryExpr.eq(
              ColumnRef.of('project_links', 'dst_id'),
              ColumnRef.of('projects_2', 'id'),
            ),
          ]),
        ),
      ]);
      expect(nested.subquery.from).toEqual(TableSource.named('projects', 'projects_3', 'public'));
      expect(nested.subquery.joins).toEqual([
        JoinAst.inner(
          TableSource.named('project_links', 'project_links_2', 'public'),
          AndExpr.of([
            BinaryExpr.eq(
              ColumnRef.of('project_links_2', 'dst_tenant_id'),
              ColumnRef.of('projects_3', 'tenant_id'),
            ),
            BinaryExpr.eq(
              ColumnRef.of('project_links_2', 'dst_id'),
              ColumnRef.of('projects_3', 'id'),
            ),
          ]),
        ),
      ]);
      expect(nested.subquery.where).toEqual(
        AndExpr.of([
          AndExpr.of([
            BinaryExpr.eq(
              ColumnRef.of('project_links_2', 'src_tenant_id'),
              ColumnRef.of('projects_2', 'tenant_id'),
            ),
            BinaryExpr.eq(
              ColumnRef.of('project_links_2', 'src_id'),
              ColumnRef.of('projects_2', 'id'),
            ),
          ]),
          BinaryExpr.eq(ColumnRef.of('projects_3', 'name'), paramRef('projects', 'name', 'Gamma')),
        ]),
      );
    });

    it('throws when M:N join metadata column counts differ', () => {
      const malformedContract = withPatchedDomainModels(getTestContract(), (models) => {
        const project = models['Project'] as { relations: Record<string, unknown> };
        const related = project.relations['related'] as { through: Record<string, unknown> };
        return {
          ...models,
          Project: {
            ...project,
            relations: {
              ...project.relations,
              related: {
                ...related,
                through: { ...related.through, targetColumns: ['tenant_id'] },
              },
            },
          },
        };
      });
      const accessor = createModelAccessor(
        { ...context, contract: malformedContract } as never,
        'public',
        'Project',
        createCollectionTables(malformedContract, 'public', 'Project'),
      ) as unknown as Record<string, { some: () => unknown }>;

      expect(() => accessor['related']!.some()).toThrow(
        /Relation metadata has mismatched join column counts/,
      );
    });

    it('throws when M:N join metadata omits a paired column', () => {
      const malformedContract = withPatchedDomainModels(getTestContract(), (models) => {
        const project = models['Project'] as { relations: Record<string, unknown> };
        const related = project.relations['related'] as { through: Record<string, unknown> };
        return {
          ...models,
          Project: {
            ...project,
            relations: {
              ...project.relations,
              related: {
                ...related,
                through: { ...related.through, childColumns: ['dst_tenant_id', ''] },
              },
            },
          },
        };
      });
      const accessor = createModelAccessor(
        { ...context, contract: malformedContract } as never,
        'public',
        'Project',
        createCollectionTables(malformedContract, 'public', 'Project'),
      ) as unknown as Record<string, { some: () => unknown }>;

      expect(() => accessor['related']!.some()).toThrow(
        /Relation metadata is missing a join column pair/,
      );
    });
  });

  describe('extension operations', () => {
    function settledWith(
      codecDescriptors: typeof context.codecDescriptors,
      register: (registry: ReturnType<typeof createSqlOperationRegistry>) => void,
    ) {
      const registry = createSqlOperationRegistry();
      register(registry);
      return registry.settle(codecDescriptors.values(), 'postgres');
    }

    it('attaches trait-targeted op only when codec traits are a superset of required traits', () => {
      const traitsByCodec: Record<string, readonly CodecTrait[]> = {
        'pg/text@1': ['equality', 'textual'],
        'pg/int4@1': ['equality'],
        'pg/bool@1': ['equality', 'boolean'],
      };
      const codecDescriptors = makeDescriptors(traitsByCodec);
      const queryOperations = settledWith(codecDescriptors, (registry) =>
        registry.register(
          'synthetic',
          { self: { traits: ['equality', 'textual'] }, impl: () => undefined as never },
          'test',
        ),
      );

      const ctx = { ...context, queryOperations, codecDescriptors };
      const user = createModelAccessor(
        ctx,
        'public',
        'User',
        createCollectionTables(ctx.contract, 'public', 'User'),
      );
      const post = createModelAccessor(
        ctx,
        'public',
        'Post',
        createCollectionTables(ctx.contract, 'public', 'Post'),
      );

      const name = user['name'] as unknown as Record<string, unknown>;
      expect(typeof name['synthetic']).toBe('function');

      const views = post['views'] as unknown as Record<string, unknown>;
      expect(views['synthetic']).toBeUndefined();
    });

    it('attaches an operation without self to no field', () => {
      const codecDescriptors = makeDescriptors({ 'pg/text@1': ['equality', 'textual'] });
      const queryOperations = settledWith(codecDescriptors, (registry) => {
        registry.register(
          'attached',
          { self: { traits: ['textual'] }, impl: () => undefined as never },
          'test',
        );
        registry.register('selfless', { impl: () => undefined as never }, 'test');
      });
      const user = createModelAccessor(
        { ...context, queryOperations, codecDescriptors },
        'public',
        'User',
        createCollectionTables(context.contract, 'public', 'User'),
      );

      const name = user['name'] as unknown as Record<string, unknown>;
      expect(typeof name['attached']).toBe('function');
      expect(name['selfless']).toBeUndefined();
    });

    it('gives an operation precedence over a field method of its name added after 8.0', () => {
      const codecDescriptors = makeDescriptors({
        'pg/int4@1': ['equality', 'order', 'numeric'],
        'pg/bool@1': ['equality', 'boolean'],
      });
      const laterMethod = {
        self: { codecId: 'pg/int4@1' },
        impl: (self: { buildAst(): AnyExpression }) =>
          new ExpressionImpl(
            new OperationExpr({
              method: 'gt',
              self: self.buildAst(),
              args: [],
              returns: { codecId: 'pg/bool@1', nullable: false },
              lowering: { targetFamily: 'sql', template: 'acme_gt({{self}})' },
            }),
            { codecId: 'pg/bool@1', nullable: false },
          ),
      };
      const post = createModelAccessor(
        {
          ...context,
          codecDescriptors,
          queryOperations: {
            byCodecId: new Map([['pg/int4@1', new Map([['gt', laterMethod]])]]),
            byName: new Map([['gt', [laterMethod]]]),
            fnsFallback: new Map([['gt', [laterMethod]]]),
          },
        },
        'public',
        'Post',
        createCollectionTables(context.contract, 'public', 'Post'),
      ) as unknown as Record<string, { gt(): unknown }>;

      expect(post['views']!.gt()).toEqual(
        new OperationExpr({
          method: 'gt',
          self: ColumnRef.of('posts', 'views'),
          args: [],
          returns: { codecId: 'pg/bool@1', nullable: false },
          lowering: { targetFamily: 'sql', template: 'acme_gt({{self}})' },
        }),
      );
    });

    it('gives each field the operation two packages provide under one name for its own codec', () => {
      const codecDescriptors = makeDescriptors({
        'pg/text@1': ['equality', 'textual'],
        'pg/int4@1': ['equality', 'numeric'],
        'pg/bool@1': ['equality', 'boolean'],
      });
      const operationOn = (codecId: string, template: string) => ({
        self: { codecId },
        impl: (self: { buildAst(): AnyExpression }) =>
          new ExpressionImpl(
            new OperationExpr({
              method: 'near',
              self: self.buildAst(),
              args: [],
              returns: { codecId: 'pg/bool@1', nullable: false },
              lowering: { targetFamily: 'sql', template },
            }),
            { codecId: 'pg/bool@1', nullable: false },
          ),
      });
      const queryOperations = settledWith(codecDescriptors, (registry) => {
        registry.register('near', operationOn('pg/int4@1', 'abs({{self}})'), 'postgres');
        registry.register('near', operationOn('pg/text@1', 'length({{self}})'), 'acme');
      });
      const tables = createCollectionTables(context.contract, 'public', 'Post');
      const post = createModelAccessor(
        { ...context, queryOperations, codecDescriptors },
        'public',
        'Post',
        tables,
      ) as unknown as Record<string, { near(): unknown }>;

      expect([post['views']!.near(), post['title']!.near()]).toEqual([
        new OperationExpr({
          method: 'near',
          self: ColumnRef.of('posts', 'views'),
          args: [],
          returns: { codecId: 'pg/bool@1', nullable: false },
          lowering: { targetFamily: 'sql', template: 'abs({{self}})' },
        }),
        new OperationExpr({
          method: 'near',
          self: ColumnRef.of('posts', 'title'),
          args: [],
          returns: { codecId: 'pg/bool@1', nullable: false },
          lowering: { targetFamily: 'sql', template: 'length({{self}})' },
        }),
      ]);
    });
  });
});
