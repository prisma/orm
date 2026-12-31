import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import {
  BinaryExpr,
  ColumnRef,
  ParamRef,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import type { ScopeField } from '@internal/sql-relational-core/expression';
import type { Subquery } from '@internal/sql-relational-core/functions';
import { websearchToTsquery } from '@internal/target-postgres/full-text';
import { describe, expect, it } from 'vitest';
import { createCallbackTools } from '../src/callback-tools';
import { createCollectionTables } from '../src/collection-tables';
import { createModelAccessor } from '../src/model-accessor';
import { getTestContext } from './helpers';

const context = getTestContext();
const user = createModelAccessor(
  context,
  'public',
  'User',
  createCollectionTables(context.contract, 'public', 'User'),
);
const { fns } = createCallbackTools<typeof context.contract, 'User', 'public', undefined>(
  context,
  () => ({}),
);
const q = websearchToTsquery('alice');
const rows = {
  buildAst: () =>
    SelectAst.from(TableSource.named('posts')).addProjection('id', ColumnRef.of('posts', 'id')),
  getRowFields: () => ({ id: { codecId: 'pg/int4@1', nullable: false } }),
} as unknown as Subquery<Record<string, ScopeField>>;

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

describe('a condition from fns in an ORM callback is a field of the boolean codec', () => {
  it.each([
    ['eq', false, () => fns.eq(user.id, 1)],
    ['eq', true, () => fns.eq(user.invitedById, 1)],
    ['gt', false, () => fns.gt(user.id, 1)],
    ['gt', true, () => fns.gt(user.invitedById, 1)],
    ['in', false, () => fns.in(user.id, [1, 2])],
    ['in', true, () => fns.in(user.invitedById, [1, 2])],
    ['exists', false, () => fns.exists(rows)],
    ['and', false, () => fns.and(user.id.eq(1), user.name.eq('a'))],
    ['and', true, () => fns.and(user.id.eq(1), user.invitedById.eq(1))],
    ['or', true, () => fns.or(user.id.eq(1), user.posts.some())],
    ['ilike', false, () => fns.ilike(user.name, '%a%')],
    ['fullTextMatches', false, () => fns.fullTextMatches(user.name, q)],
  ] as const)('%s with nullable %s', (_name, nullable, build) => {
    const condition = build();
    expect(condition.returnType).toEqual(booleanField(nullable));
    expect(Object.keys(condition).sort()).toEqual(BOOLEAN_FIELD_KEYS);
  });

  it('builds an equality of a condition from fns with a boolean', () => {
    const condition = fns.eq(user.id, 1);
    expect(condition.eq(false).buildAst()).toEqual(
      new BinaryExpr(
        'eq',
        condition.buildAst(),
        ParamRef.of(false, { codec: { codecId: 'pg/bool@1' } }),
      ),
    );
  });

  it('makes fns.raw of the boolean codec a Boolean field that keeps asc and desc', () => {
    const raw = fns.raw`true`.returns('pg/bool@1');
    expect(raw.returnType).toEqual(booleanField(false));
    expect(Object.keys(raw).sort()).toEqual(BOOLEAN_FIELD_KEYS);
    expect(raw.asc().expr).toBe(raw.buildAst());
    expect(raw.desc().expr).toBe(raw.buildAst());
    expect(fns.raw`true`.returns({ codecId: 'pg/bool@1', nullable: true }).returnType).toEqual(
      booleanField(true),
    );
  });

  it('leaves fns.raw of another codec an expression with asc and desc', () => {
    const raw = fns.raw`lower(${user.name})`.returns('pg/text@1');
    expect(raw.returnType).toEqual({ codecId: 'pg/text@1', nullable: false });
    expect('eq' in raw).toBe(false);
    expect(raw.asc().expr).toBe(raw.buildAst());
  });
});

describe('a list of the boolean codec from fns stays a list', () => {
  const registry = createSqlOperationRegistry();
  registry.register(
    'flags',
    {
      impl: (column: string) => ({
        returnType: { codecId: 'pg/bool@1', nullable: false, many: true },
        buildAst: () => ColumnRef.of('users', column),
      }),
    },
    'test',
  );
  const listContext = {
    ...context,
    queryOperations: registry.settle(context.codecDescriptors.values(), 'postgres'),
  };
  const listFns = createCallbackTools<typeof context.contract, 'User', 'public', undefined>(
    listContext,
    () => ({}),
  ).fns;

  it('keeps returnType.many of a registered operation and adds only asc and desc', () => {
    const flags = Reflect.get(listFns, 'flags') as (column: string) => {
      readonly returnType: unknown;
    };
    const list = flags('email');
    expect(list.returnType).toEqual({ codecId: 'pg/bool@1', nullable: false, many: true });
    expect(Object.keys(list).sort()).toEqual(['buildAst', 'returnType']);
    expect({ asc: 'asc' in list, desc: 'desc' in list, eq: 'eq' in list }).toEqual({
      asc: true,
      desc: true,
      eq: false,
    });
  });

  it('keeps returnType.many of fns.raw declared as a list and adds only asc and desc', () => {
    const list = fns.raw`array[true]`.returns({
      codecId: 'pg/bool@1',
      many: { elementNullable: false },
    } as never);
    expect(list.returnType).toEqual({
      codecId: 'pg/bool@1',
      nullable: false,
      many: true,
      elementNullable: false,
      codec: { codecId: 'pg/bool@1', many: true },
    });
    expect(Object.keys(list).sort()).toEqual(['buildAst', 'returnType']);
    expect({ asc: 'asc' in list, desc: 'desc' in list, eq: 'eq' in list }).toEqual({
      asc: true,
      desc: true,
      eq: false,
    });
  });
});
