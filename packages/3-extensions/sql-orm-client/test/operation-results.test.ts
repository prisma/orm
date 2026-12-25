import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import {
  BinaryExpr,
  ColumnRef,
  NullCheckExpr,
  OperationExpr,
  ParamRef,
} from '@internal/sql-relational-core/ast';
import {
  buildOperation,
  type Expression,
  type ScopeField,
} from '@internal/sql-relational-core/expression';
import { websearchToTsquery } from '@internal/target-postgres/full-text';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { createModelAccessor } from '../src/model-accessor';
import { getTestContext } from './helpers';

const context = getTestContext();
const query = websearchToTsquery('alice');

function accessorOf<M extends 'User' | 'UserTag' | 'Post'>(model: M, ctx = context) {
  return createModelAccessor(
    ctx,
    'public',
    model,
    createCollectionTables(ctx.contract, 'public', model),
  );
}

const name = () => accessorOf('User')['name']!;
const note = () => accessorOf('UserTag')['note']!;

const FLOAT4_RESULT_KEYS = [
  'asc',
  'buildAst',
  'desc',
  'eq',
  'gt',
  'gte',
  'in',
  'isNotNull',
  'isNull',
  'lt',
  'lte',
  'neq',
  'notIn',
  'returnType',
];

const BOOLEAN_FIELD_KEYS = [
  'asc',
  'buildAst',
  'desc',
  'eq',
  'gt',
  'gte',
  'in',
  'isNotNull',
  'isNull',
  'lt',
  'lte',
  'neq',
  'notIn',
  'returnType',
];

const booleanField = (nullable: boolean) => ({
  codecId: 'pg/bool@1',
  nullable,
  codec: { codecId: 'pg/bool@1' },
});

const TEXT_RESULT_KEYS = [
  ...FLOAT4_RESULT_KEYS,
  'fullTextHeadline',
  'fullTextMatches',
  'fullTextRank',
  'ilike',
  'like',
].sort();

function operationOf(expression: { buildAst(): unknown }): OperationExpr {
  const node = expression.buildAst();
  expect(node).toBeInstanceOf(OperationExpr);
  return node as OperationExpr;
}

describe('a predicate operation called on a field', () => {
  it('is a field of the declared boolean codec, not nullable on a non-null field', () => {
    const result = name().ilike('%ali%');
    expect(result.returnType).toEqual(booleanField(false));
    const node = operationOf(result);
    expect(node.method).toBe('ilike');
    expect(node.self).toEqual(ColumnRef.of('users', 'name'));
  });

  it('is nullable on a nullable field', () => {
    const result = note().ilike('%x%');
    expect(result.returnType).toEqual(booleanField(true));
    expect(operationOf(result).self).toEqual(ColumnRef.of('user_tags', 'note'));
  });

  it('has the comparison methods of the boolean codec and no node method', () => {
    expect(Object.keys(name().ilike('%ali%')).sort()).toEqual(BOOLEAN_FIELD_KEYS);
    expect(Object.keys(note().fullTextMatches(query)).sort()).toEqual(BOOLEAN_FIELD_KEYS);
  });
});

describe('an operation called on a field that is not nullable', () => {
  it('is nullable when an argument is', () => {
    expect(name().ilike(note()).returnType).toEqual(booleanField(true));
    expect(name().ilike(name()).returnType).toEqual(booleanField(false));
  });
});

describe('a value operation called on a field', () => {
  it('is a field of the declared codec, not nullable on a non-null field', () => {
    const result = name().fullTextRank(query);
    expect(result.returnType).toEqual({
      codecId: 'pg/float4@1',
      nullable: false,
      codec: { codecId: 'pg/float4@1' },
    });
    expect(operationOf(result).method).toBe('fullTextRank');
  });

  it('is nullable on a nullable field', () => {
    expect(note().fullTextRank(query).returnType).toEqual({
      codecId: 'pg/float4@1',
      nullable: true,
      codec: { codecId: 'pg/float4@1' },
    });
  });

  it('has the comparison methods of its codec traits and the operations registered for its codec', () => {
    expect(Object.keys(name().fullTextRank(query)).sort()).toEqual(FLOAT4_RESULT_KEYS);
    expect(Object.keys(name().fullTextHeadline(query)).sort()).toEqual(TEXT_RESULT_KEYS);
  });

  it('compares and orders by the node of the operation, with parameters of its return codec', () => {
    const rank = name().fullTextRank(query);
    const node = rank.buildAst();
    const gt = rank.gt(0.1);
    expect(gt.returnType).toEqual(booleanField(false));
    expect(Object.keys(gt).sort()).toEqual(BOOLEAN_FIELD_KEYS);
    expect(gt.buildAst()).toEqual(
      new BinaryExpr('gt', node, ParamRef.of(0.1, { codec: { codecId: 'pg/float4@1' } })),
    );
    expect(note().fullTextRank(query).gt(0.1).returnType).toEqual(booleanField(true));
    expect(rank.desc().expr).toBe(node);
  });
});

describe('an operation called on an operation result', () => {
  it('takes the result as its receiver, with the nullability of the result', () => {
    const headline = name().fullTextHeadline(query);
    const matched = headline.ilike('%<b>%');
    expect(matched.returnType).toEqual(booleanField(false));
    expect(operationOf(matched).self).toBe(headline.buildAst());

    expect(note().fullTextHeadline(query).ilike('%<b>%').returnType).toEqual(booleanField(true));
    expect(note().fullTextHeadline(query).fullTextRank(query).returnType.nullable).toBe(true);
  });
});

describe('operations a stack registers', () => {
  const built: Expression<ScopeField>[] = [];
  const registry = createSqlOperationRegistry();
  function register(method: string, returns: ScopeField) {
    registry.register(
      method,
      {
        self: { codecId: 'pg/text@1' },
        impl: (self: Expression<ScopeField>) => {
          const expression = buildOperation({
            method,
            args: [self.buildAst()],
            returns,
            lowering: { targetFamily: 'sql', template: `${method}({{self}})` },
          });
          built.push(expression);
          return expression;
        },
      },
      'test',
    );
  }
  register('isBlank', { codecId: 'pg/bool@1', nullable: false });
  register('trimmed', { codecId: 'pg/text@1', nullable: false });
  register('nullIfBlank', { codecId: 'pg/text@1', nullable: true });
  const ctx = {
    ...context,
    queryOperations: registry.settle(context.codecDescriptors.values(), 'postgres'),
  };

  type Registered = Record<'isBlank' | 'trimmed' | 'nullIfBlank', () => Expression<ScopeField>>;
  const field = (model: 'User' | 'UserTag', fieldName: 'name' | 'note') =>
    (accessorOf(model, ctx) as unknown as Record<string, Registered>)[fieldName]!;

  function call(model: 'User' | 'UserTag', fieldName: 'name' | 'note', method: keyof Registered) {
    const result = field(model, fieldName)[method]();
    const implementationNode = built.at(-1)?.buildAst();
    return { result, implementationNode };
  }

  const text = (nullable: boolean) => ({
    codecId: 'pg/text@1',
    nullable,
    codec: { codecId: 'pg/text@1' },
  });

  it.each([
    ['isBlank', 'User', 'name', booleanField(false)],
    ['isBlank', 'UserTag', 'note', booleanField(true)],
    ['trimmed', 'User', 'name', text(false)],
    ['trimmed', 'UserTag', 'note', text(true)],
    ['nullIfBlank', 'User', 'name', text(true)],
    ['nullIfBlank', 'UserTag', 'note', text(true)],
  ] as const)(
    '%s on %s.%s has the return type %o and the node the implementation built',
    (method, model, fieldName, returnType) => {
      const { result, implementationNode } = call(model, fieldName, method);
      expect(result.returnType).toEqual(returnType);
      expect(result.buildAst()).toBe(implementationNode);
    },
  );

  it('gives a predicate the comparison methods of the boolean codec', () => {
    expect(Object.keys(call('UserTag', 'note', 'isBlank').result).sort()).toEqual(
      BOOLEAN_FIELD_KEYS,
    );
  });

  it('gives a value result the operations registered for its codec', () => {
    const { result } = call('User', 'name', 'trimmed');
    const chained = (result as unknown as Registered).nullIfBlank();
    expect(chained.returnType).toEqual(text(true));
    expect(operationOf(chained).self).toBe(result.buildAst());
  });
});

describe('a comparison on a field or on a condition', () => {
  const views = () => accessorOf('Post')['views']!;
  const invitedById = () => accessorOf('User')['invitedById']!;
  const boolParam = (value: boolean) => ParamRef.of(value, { codec: { codecId: 'pg/bool@1' } });

  it.each([
    ['eq', false, () => views().eq(1)],
    ['eq', true, () => invitedById().eq(1)],
    ['gt', false, () => views().gt(1)],
    ['gt', true, () => invitedById().gt(1)],
    ['like', false, () => name().like('%a%')],
    ['like', true, () => note().like('%a%')],
    ['in', false, () => views().in([1, 2])],
    ['in', true, () => invitedById().in([1, 2])],
    ['isNull', false, () => invitedById().isNull()],
    ['gt(…).isNull', false, () => invitedById().gt(1).isNull()],
    ['gt(…).eq', false, () => views().gt(1).eq(true)],
    ['gt(…).eq', true, () => invitedById().gt(1).eq(true)],
  ] as const)('%s is a field of the boolean codec with nullable %s', (_name, nullable, build) => {
    const condition = build();
    expect(condition.returnType).toEqual(booleanField(nullable));
    expect(Object.keys(condition).sort()).toEqual(BOOLEAN_FIELD_KEYS);
  });

  it('builds a null check of a comparison', () => {
    expect(views().gt(10).isNull().buildAst()).toEqual(
      NullCheckExpr.isNull(
        new BinaryExpr(
          'gt',
          ColumnRef.of('posts', 'views'),
          ParamRef.of(10, { codec: { codecId: 'pg/int4@1' } }),
        ),
      ),
    );
  });

  it('builds an equality of a predicate result with a boolean', () => {
    const ilike = name().ilike('%x%');
    expect(ilike.eq(false).buildAst()).toEqual(
      new BinaryExpr('eq', ilike.buildAst(), boolParam(false)),
    );
  });
});
