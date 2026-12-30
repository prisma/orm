import {
  AndExpr,
  BinaryExpr,
  ColumnRef,
  ListExpression,
  NotExpr,
  NullCheckExpr,
  OrExpr,
  ParamRef,
} from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { all, and, isAll, not, or, shorthandToWhereExpr } from '../src/filters';
import { createModelAccessor } from '../src/model-accessor';
import { columnPassedForField, fieldUnknown, getTestContext } from './helpers';
import { unboundTables } from './unbound-tables';

describe('filters', () => {
  const context = getTestContext();

  function paramRef(table: string, column: string, value: unknown): ParamRef {
    const tables = unboundTables(context.contract.storage) as Record<
      string,
      { columns: Record<string, { codecId?: string }> } | undefined
    >;
    const codecId = tables[table]?.columns[column]?.codecId;
    return codecId ? ParamRef.of(value, { codec: { codecId } }) : ParamRef.of(value);
  }

  it('and(), or(), not(), and all() use rich where objects', () => {
    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );

    const andExpr = and(user['name']!.eq('Alice'), user['email']!.neq('bob@example.com'));
    expect(andExpr.buildAst()).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('users', 'name'), paramRef('users', 'name', 'Alice')),
        BinaryExpr.neq(
          ColumnRef.of('users', 'email'),
          paramRef('users', 'email', 'bob@example.com'),
        ),
      ]),
    );

    const orExpr = or(user['name']!.eq('Alice'), user['name']!.eq('Bob'));
    expect(orExpr.buildAst()).toEqual(
      OrExpr.of([
        BinaryExpr.eq(ColumnRef.of('users', 'name'), paramRef('users', 'name', 'Alice')),
        BinaryExpr.eq(ColumnRef.of('users', 'name'), paramRef('users', 'name', 'Bob')),
      ]),
    );

    expect(not(user['name']!.eq('Alice')).buildAst()).toEqual(
      new NotExpr(BinaryExpr.eq(ColumnRef.of('users', 'name'), paramRef('users', 'name', 'Alice'))),
    );
    expect(not(user['posts']!.some()).kind).toBe('not');
    expect(not(user['email']!.isNull()).buildAst()).toEqual(
      new NotExpr(NullCheckExpr.isNull(ColumnRef.of('users', 'email'))),
    );
    expect(
      not(
        and(user['name']!.eq('Alice'), or(user['email']!.eq('a'), user['email']!.eq('b'))),
      ).buildAst(),
    ).toEqual(
      new NotExpr(
        AndExpr.of([
          BinaryExpr.eq(ColumnRef.of('users', 'name'), paramRef('users', 'name', 'Alice')),
          OrExpr.of([
            BinaryExpr.eq(ColumnRef.of('users', 'email'), paramRef('users', 'email', 'a')),
            BinaryExpr.eq(ColumnRef.of('users', 'email'), paramRef('users', 'email', 'b')),
          ]),
        ]),
      ),
    );
    expect(all()).toEqual(AndExpr.true());
  });

  describe('and, or and not of Boolean fields', () => {
    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );
    const notNull = user.id.eq(1);
    const nullable = user.invitedById.eq(1);
    const plain = new ExpressionImpl(BinaryExpr.eq(ColumnRef.of('users', 'id'), ParamRef.of(2)), {
      codecId: 'pg/bool@1',
      nullable: false,
    });
    const expressionKeys = ['ast', 'projectionAst', 'returnType'];
    const condition = (isNullable: boolean) => ({ codecId: 'pg/bool@1', nullable: isNullable });

    it('return an expression without methods, nullable when an operand is', () => {
      expect(and(notNull, user.name.eq('a')).returnType).toEqual(condition(false));
      expect(and(notNull, nullable).returnType).toEqual(condition(true));
      expect(or(notNull, user.name.eq('a')).returnType).toEqual(condition(false));
      expect(or(nullable, notNull).returnType).toEqual(condition(true));
      expect(not(notNull).returnType).toEqual(condition(false));
      expect(not(nullable).returnType).toEqual(condition(true));
      expect(Object.keys(and(notNull, nullable)).sort()).toEqual(expressionKeys);
      expect(Object.keys(or(notNull, nullable)).sort()).toEqual(expressionKeys);
      expect(Object.keys(not(notNull)).sort()).toEqual(expressionKeys);
    });

    it('build the node of the combination', () => {
      expect(and(notNull, nullable).buildAst()).toEqual(
        AndExpr.of([notNull.buildAst(), nullable.buildAst()]),
      );
      expect(or(notNull, nullable).buildAst()).toEqual(
        OrExpr.of([notNull.buildAst(), nullable.buildAst()]),
      );
      expect(not(notNull).buildAst()).toEqual(new NotExpr(notNull.buildAst()));
    });

    it('return an expression without methods with a typed operand that is not a field first', () => {
      const combined = and(plain, nullable);
      expect(combined.returnType).toEqual(condition(true));
      expect(Object.keys(combined).sort()).toEqual(expressionKeys);
      expect(combined.buildAst()).toEqual(AndExpr.of([plain.buildAst(), nullable.buildAst()]));
    });

    it('return an expression without methods when no operand is a field', () => {
      const combined = and(plain, plain);
      expect(combined.returnType).toEqual(condition(false));
      expect(Object.keys(combined).sort()).toEqual(expressionKeys);
      expect(not(plain).returnType).toEqual(condition(false));
    });

    it('take fields that carry no symbol property', () => {
      expect(Object.getOwnPropertySymbols(notNull)).toEqual([]);
      expect(Object.getOwnPropertySymbols(user.id)).toEqual([]);
    });

    it('return a node with a node operand or no operand', () => {
      expect(and(notNull, user.posts.some())).toBeInstanceOf(AndExpr);
      expect(or(user.posts.some(), notNull)).toBeInstanceOf(OrExpr);
      expect(not(user.posts.some())).toBeInstanceOf(NotExpr);
      expect(and()).toEqual(AndExpr.of([]));
      expect(or()).toEqual(OrExpr.of([]));
    });
  });

  it('marks all() under a key that stays the same through 8.x, so another copy of the package recognises it', () => {
    const key = Symbol.for('@prisma/orm-client/all');
    expect(key in all()).toBe(true);
    expect(isAll({ [key]: true })).toBe(true);
    expect(isAll(and())).toBe(false);
  });

  it('wraps scalar binary operators in NotExpr', () => {
    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );

    expect(not(user['id']!.neq(1)).buildAst()).toEqual(
      new NotExpr(BinaryExpr.neq(ColumnRef.of('users', 'id'), paramRef('users', 'id', 1))),
    );
    expect(not(user['id']!.lt(1)).buildAst()).toEqual(
      new NotExpr(BinaryExpr.lt(ColumnRef.of('users', 'id'), paramRef('users', 'id', 1))),
    );
    expect(not(user['id']!.gte(1)).buildAst()).toEqual(
      new NotExpr(BinaryExpr.gte(ColumnRef.of('users', 'id'), paramRef('users', 'id', 1))),
    );
    expect(not(user['id']!.lte(1)).buildAst()).toEqual(
      new NotExpr(BinaryExpr.lte(ColumnRef.of('users', 'id'), paramRef('users', 'id', 1))),
    );
    expect(not(user['id']!.in([1, 2])).buildAst()).toEqual(
      new NotExpr(
        BinaryExpr.in(
          ColumnRef.of('users', 'id'),
          ListExpression.of([paramRef('users', 'id', 1), paramRef('users', 'id', 2)]),
        ),
      ),
    );
    expect(not(user['id']!.notIn([1, 2])).buildAst()).toEqual(
      new NotExpr(
        BinaryExpr.notIn(
          ColumnRef.of('users', 'id'),
          ListExpression.of([paramRef('users', 'id', 1), paramRef('users', 'id', 2)]),
        ),
      ),
    );
  });

  it('eq(null) / neq(null) lower to IS NULL / IS NOT NULL', () => {
    const post = createModelAccessor(
      context,
      'public',
      'Post',
      createCollectionTables(context.contract, 'public', 'Post'),
    );
    const userId = post['userId']! as {
      eq: (v: unknown) => { buildAst(): unknown };
      neq: (v: unknown) => { buildAst(): unknown };
    };

    expect(userId.eq(null).buildAst()).toEqual(
      NullCheckExpr.isNull(ColumnRef.of('posts', 'user_id')),
    );
    expect(userId.neq(null).buildAst()).toEqual(
      NullCheckExpr.isNotNull(ColumnRef.of('posts', 'user_id')),
    );
  });

  it('wraps like in NotExpr', () => {
    const user = createModelAccessor(
      context,
      'public',
      'User',
      createCollectionTables(context.contract, 'public', 'User'),
    );

    expect(not(user['name']!.like('%a%')).buildAst()).toEqual(
      new NotExpr(BinaryExpr.like(ColumnRef.of('users', 'name'), paramRef('users', 'name', '%a%'))),
    );
  });

  it('shorthandToWhereExpr() maps nulls, and combines multiple fields', () => {
    const expr = shorthandToWhereExpr(
      context,
      'public',
      'Post',
      {
        id: 1,
        userId: null,
      },
      createCollectionTables(context.contract, 'public', 'Post'),
    );

    expect(expr).toEqual(
      AndExpr.of([
        BinaryExpr.eq(ColumnRef.of('posts', 'id'), paramRef('posts', 'id', 1)),
        NullCheckExpr.isNull(ColumnRef.of('posts', 'user_id')),
      ]),
    );
  });

  it('shorthandToWhereExpr() rejects equality-shorthand on a field without the equality trait', () => {
    // Drop the descriptor's `traits` to model a codec that doesn't advertise equality (the descriptor-based trait gate replaces the legacy `codecs.traitsOf(codecId)` read; both branches — descriptor present without trait, descriptor missing entirely — must error).
    const stubbedContext = {
      ...context,
      codecDescriptors: {
        ...context.codecDescriptors,
        descriptorFor: () => ({
          codecId: 'pg/text@1' as const,
          traits: [] as const,
          paramsSchema: {
            '~standard': {
              version: 1 as const,
              vendor: 'test',
              validate: () => ({ value: undefined }),
            },
          },
          factory: () => () => ({}) as never,
        }),
      },
    } as unknown as typeof context;

    expect(() =>
      shorthandToWhereExpr(
        stubbedContext,
        'public',
        'User',
        { email: 'a@b.com' },
        createCollectionTables(stubbedContext.contract, 'public', 'User'),
      ),
    ).toThrow(/does not support equality comparisons/);
  });

  it('shorthandToWhereExpr() refuses a relation name, which is not a field', () => {
    expect(() =>
      shorthandToWhereExpr(
        context,
        'public',
        'User',
        { posts: 'oops' } as never,
        createCollectionTables(context.contract, 'public', 'User'),
      ),
    ).toThrow(fieldUnknown('User', 'posts'));
  });

  it('shorthandToWhereExpr() rejects equality-shorthand when no descriptor is registered for the codec', () => {
    // `descriptorFor` returns `undefined` — the trait array short-circuits to `[]` and `equality` is missing.
    const stubbedContext = {
      ...context,
      codecDescriptors: {
        ...context.codecDescriptors,
        descriptorFor: () => undefined,
      },
    } as unknown as typeof context;

    expect(() =>
      shorthandToWhereExpr(
        stubbedContext,
        'public',
        'User',
        { email: 'a@b.com' },
        createCollectionTables(stubbedContext.contract, 'public', 'User'),
      ),
    ).toThrow(/does not support equality comparisons/);
  });

  it('shorthandToWhereExpr() maps fields and refuses a name that is not a field', () => {
    expect(
      shorthandToWhereExpr(
        context,
        'public',
        'User',
        {},
        createCollectionTables(context.contract, 'public', 'User'),
      ),
    ).toBeUndefined();

    expect(
      shorthandToWhereExpr(
        context,
        'public',
        'User',
        {
          email: 'alice@example.com',
        },
        createCollectionTables(context.contract, 'public', 'User'),
      ),
    ).toEqual(
      BinaryExpr.eq(
        ColumnRef.of('users', 'email'),
        paramRef('users', 'email', 'alice@example.com'),
      ),
    );

    expect(() =>
      shorthandToWhereExpr(
        context,
        'public',
        'User',
        { invited_by_id: null } as never,
        createCollectionTables(context.contract, 'public', 'User'),
      ),
    ).toThrow(columnPassedForField('User', 'invited_by_id', 'invitedById'));
  });
});
