import { ColumnRef, OperationExpr, OrderByItem, ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { and, not, or } from '../src/filters';
import { compileAggregate, compileGroupedAggregate } from '../src/query-plan-aggregate';
import { compileSelect, compileSelectWithIncludes } from '../src/query-plan-select';
import { baseContract, createCollectionFor } from './collection-fixtures';
import { getTestAggregates } from './helpers';

describe('cursor() after an order it cannot key on', () => {
  it('rejects a collection with no order', () => {
    const { collection } = createCollectionFor('Post');
    const unordered = collection as unknown as { cursor(values: { id: number }): unknown };

    expect(() => unordered.cursor({ id: 1 })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining('cursor() needs an orderBy()'),
        meta: { method: 'cursor' },
      }),
    );
  });

  it('rejects a relation order and names its position', () => {
    const { collection } = createCollectionFor('Post');
    const ordered = collection.orderBy([(post) => post.id.asc(), (post) => post.author.name.asc()]);

    expect(() => ordered.cursor({ id: 1 })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining('orderBy item 2'),
      }),
    );
  });

  it('rejects a relation count order', () => {
    const { collection } = createCollectionFor('User');
    const ordered = collection.orderBy((user) => user.posts.count().desc());

    expect(() => ordered.cursor({ id: 1 })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining('orderBy item 1'),
      }),
    );
  });

  it('refuses to build a keyset for a cursor with no order', () => {
    const { collection } = createCollectionFor('Post');
    const state = { ...collection.state, cursor: { id: 1 } };

    expect(() => compileSelect(baseContract, 'Post', state)).toThrow(
      expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID', meta: { method: 'cursor' } }),
    );
  });

  it('rejects an order with null placement', () => {
    const { collection } = createCollectionFor('Post');
    const ordered = collection.orderBy((post) => post.title.asc({ nulls: 'last' }));

    expect(() => ordered.cursor({ title: 'a' })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining('nulls'),
      }),
    );
  });

  it('rejects an extension-operation order when cursor() is called', () => {
    const { collection } = createCollectionFor('Post');
    const distance = new OperationExpr({
      method: 'cosineDistance',
      self: ColumnRef.of('posts', 'embedding'),
      args: [ParamRef.of([1, 2, 3], { name: 'searchVec', codec: { codecId: 'pg/vector@1' } })],
      returns: { codecId: 'builtin/float8', nullable: false },
      lowering: { targetFamily: 'sql', template: '{{self}} <=> {{arg0}}' },
    });
    const ordered = collection.orderBy([(post) => post.id.asc(), () => OrderByItem.asc(distance)]);

    expect(() => ordered.cursor({ id: 1 })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining('orderBy item 2'),
      }),
    );
  });

  it('keeps accepting plain column orders', () => {
    const { collection } = createCollectionFor('Post');

    expect(() =>
      collection.orderBy((post) => post.title.desc()).cursor({ title: 'a' }),
    ).not.toThrow();
  });

  it('refuses to build a keyset when a relation order follows the cursor', () => {
    const { collection } = createCollectionFor('Post');
    const state = collection
      .orderBy((post) => post.id.asc())
      .cursor({ id: 1 })
      .orderBy((post) => post.author.name.asc()).state;

    expect(() => compileSelect(baseContract, 'Post', state)).toThrow(
      expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
    );
  });

  it('refuses to build a keyset when an order with null placement follows the cursor', () => {
    const { collection } = createCollectionFor('Post');
    const state = collection
      .orderBy((post) => post.id.asc())
      .cursor({ id: 1 })
      .orderBy((post) => post.title.asc({ nulls: 'first' })).state;

    expect(() => compileSelect(baseContract, 'Post', state)).toThrow(
      expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
    );
  });
});

describe('cursor() after an order on a nullable column', () => {
  const refusal = expect.objectContaining({
    code: 'ORM.ARGUMENT_INVALID',
    message: 'cursor() cannot key on orderBy item 2: column "invited_by_id" may be null',
    meta: {
      method: 'cursor',
      position: 2,
      column: 'invited_by_id',
      problem: 'nullable-order-column',
    },
  });

  function usersAfter(invitedById: number | null) {
    const { collection } = createCollectionFor('User');
    return collection
      .orderBy([(user) => user.name.asc(), (user) => user.invitedById.asc()])
      .cursor({ name: 'Ann', invitedById });
  }

  it.each([7, null])('refuses to build a keyset from the value %s', (invitedById) => {
    expect(() => compileSelect(baseContract, 'User', usersAfter(invitedById).state)).toThrow(
      refusal,
    );
  });

  it('refuses it in an aggregate', () => {
    expect(() =>
      compileAggregate(baseContract, getTestAggregates(), usersAfter(7).state, {
        total: { kind: 'aggregate', fn: 'count' },
      }),
    ).toThrow(refusal);
  });

  it('refuses it in an include', () => {
    const { collection } = createCollectionFor('User');
    const state = collection.include('invitedUsers', (users) =>
      users
        .orderBy([(user) => user.name.asc(), (user) => user.invitedById.asc()])
        .cursor({ name: 'Ann', invitedById: 7 }),
    ).state;

    expect(() =>
      compileSelectWithIncludes(baseContract, getTestAggregates(), 'User', state),
    ).toThrow(refusal);
  });

  it.each([
    ['isNotNull()', usersAfter(7).where((user) => user.invitedById.isNotNull())],
    ['neq(null)', usersAfter(7).where((user) => user.invitedById.neq(null))],
    ['lte()', usersAfter(7).where((user) => user.invitedById.lte(100))],
    ['in()', usersAfter(7).where((user) => user.invitedById.in([7, 8]))],
    [
      'one side of an and()',
      usersAfter(7).where((user) => and(user.name.neq('Bob'), user.invitedById.isNotNull())),
    ],
  ])('accepts it when the filter leaves its nulls out by %s', (_name, users) => {
    expect(() => compileSelect(baseContract, 'User', users.state)).not.toThrow();
  });

  it.each([
    ['isNull()', usersAfter(7).where((user) => user.invitedById.isNull())],
    ['another column', usersAfter(7).where((user) => user.address.isNotNull())],
    [
      'one side of an or()',
      usersAfter(7).where((user) => or(user.name.neq('Bob'), user.invitedById.isNotNull())),
    ],
    ['a negation', usersAfter(7).where((user) => not(user.invitedById.isNotNull()))],
    ['an empty notIn()', usersAfter(7).where((user) => user.invitedById.notIn([]))],
  ])('refuses it when the filter keeps its nulls: %s', (_name, users) => {
    expect(() => compileSelect(baseContract, 'User', users.state)).toThrow(refusal);
  });

  it('refuses a null value for a column whose nulls the filter leaves out', () => {
    const users = usersAfter(null).where((user) => user.invitedById.isNotNull());

    expect(() => compileSelect(baseContract, 'User', users.state)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'cursor() cannot start after a null: the value for column "invited_by_id" is null',
        meta: {
          method: 'cursor',
          position: 2,
          column: 'invited_by_id',
          problem: 'null-cursor-value',
        },
      }),
    );
  });

  it('refuses a null value for a column that is never null', () => {
    const { collection } = createCollectionFor('User');
    const state = { ...collection.orderBy((user) => user.id.asc()).state, cursor: { id: null } };

    expect(() => compileSelect(baseContract, 'User', state)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        meta: { method: 'cursor', position: 1, column: 'id', problem: 'null-cursor-value' },
      }),
    );
  });
});

describe('distinctOn() and the orders it needs', () => {
  it('rejects a relation order among the leading distinctOn positions and names it', () => {
    const { collection } = createCollectionFor('Post');
    const ordered = collection.orderBy([
      (post) => post.author.name.asc(),
      (post) => post.title.asc(),
    ]);

    expect(() => ordered.distinctOn('title')).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining('orderBy item 1'),
      }),
    );
  });

  it('accepts a relation order after the distinctOn columns', () => {
    const { collection } = createCollectionFor('Post');
    const state = collection
      .orderBy([(post) => post.title.asc(), (post) => post.author.name.asc()])
      .distinctOn('title').state;

    expect(() => compileSelect(baseContract, 'Post', state)).not.toThrow();
  });

  it('accepts column orders with null placement', () => {
    const { collection } = createCollectionFor('Post');

    expect(() =>
      collection.orderBy((post) => post.title.asc({ nulls: 'last' })).distinctOn('title'),
    ).not.toThrow();
  });

  describe('when a relation order added after distinctOn() lands in a leading position', () => {
    function postsState() {
      const { collection } = createCollectionFor('Post');
      return collection
        .orderBy((post) => post.title.asc())
        .distinctOn('title', 'views')
        .orderBy((post) => post.author.name.asc()).state;
    }

    const refusal = expect.objectContaining({
      code: 'ORM.ARGUMENT_INVALID',
      message: expect.stringContaining('orderBy item 2'),
    });
    const sum = { totalViews: { kind: 'aggregate' as const, fn: 'sum', column: 'views' } };

    it('refuses to build the select', () => {
      expect(() => compileSelect(baseContract, 'Post', postsState())).toThrow(refusal);
    });

    it('refuses to build the aggregate', () => {
      expect(() => compileAggregate(baseContract, getTestAggregates(), postsState(), sum)).toThrow(
        refusal,
      );
    });

    it('refuses to build the grouped aggregate', () => {
      expect(() =>
        compileGroupedAggregate(
          baseContract,
          getTestAggregates(),
          postsState(),
          ['user_id'],
          sum,
          undefined,
        ),
      ).toThrow(refusal);
    });

    it('refuses to build an include of rows', () => {
      const { collection } = createCollectionFor('User');
      const state = collection.include('posts', (posts) =>
        posts
          .orderBy((post) => post.title.asc())
          .distinctOn('title', 'views')
          .orderBy((post) => post.comments.count().desc()),
      ).state;

      expect(() =>
        compileSelectWithIncludes(baseContract, getTestAggregates(), 'User', state),
      ).toThrow(refusal);
    });

    it('refuses to build a scalar include', () => {
      const { collection } = createCollectionFor('User');
      const state = collection.include('posts', (posts) =>
        posts
          .orderBy((post) => post.title.asc())
          .distinctOn('title', 'views')
          .orderBy((post) => post.comments.count().desc())
          .sum('views'),
      ).state;

      expect(() =>
        compileSelectWithIncludes(baseContract, getTestAggregates(), 'User', state),
      ).toThrow(refusal);
    });
  });
});
