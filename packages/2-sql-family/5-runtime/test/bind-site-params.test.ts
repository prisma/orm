import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { PreparedParamRef } from '@internal/sql-relational-core/ast';
import type { Expression, ScopeField } from '@internal/sql-relational-core/expression';
import { createFunctions } from '@internal/sql-relational-core/functions';
import { expect, it } from 'vitest';
import {
  buildBindSiteParams,
  listParameterElementsMayBeNull,
} from '../src/prepared/bind-site-params';

it('carries declaration nullability and codec metadata into prepared references', () => {
  const params = buildBindSiteParams({
    required: 'pg/text@1',
    optional: { codecId: 'pg/text@1', nullable: true, typeParams: { length: 12 } },
    explicit: { codecId: 'pg/text@1', nullable: false },
  });
  expect(
    Object.entries(params).map(([name, param]) => {
      const ast = param.buildAst() as PreparedParamRef;
      return [name, param.returnType.nullable, ast.nullable, ast.codec];
    }),
  ).toEqual([
    ['required', false, false, { codecId: 'pg/text@1' }],
    ['optional', true, true, { codecId: 'pg/text@1', typeParams: { length: 12 } }],
    ['explicit', false, false, { codecId: 'pg/text@1' }],
  ]);
});

it('declares a list parameter as a list expression of its element codec', () => {
  const params = buildBindSiteParams({
    ids: { codecId: 'pg/int8@1', many: { elementNullable: false } },
    tags: { codecId: 'pg/text@1', nullable: true, many: { elementNullable: true } },
  });
  expect(params.ids.returnType).toEqual({
    codecId: 'pg/int8@1',
    nullable: false,
    many: true,
    elementNullable: false,
    codec: { codecId: 'pg/int8@1', many: true },
  });
  expect(params.ids.buildAst()).toMatchObject({
    codec: { codecId: 'pg/int8@1', many: true },
    nullable: false,
  });
  expect(params.tags.buildAst()).toMatchObject({
    codec: { codecId: 'pg/text@1', many: true },
    nullable: true,
  });
  expect(params.tags.returnType).toMatchObject({ many: true, elementNullable: true });
});

it('declares a list from many alone, with elements that may not be null unless it says so', () => {
  const declaration: Record<string, unknown> = { ids: { codecId: 'pg/int8@1', many: {} } };
  const params = buildBindSiteParams(declaration as Parameters<typeof buildBindSiteParams>[0]);
  expect(params['ids']?.returnType).toEqual({
    codecId: 'pg/int8@1',
    nullable: false,
    many: true,
    elementNullable: false,
    codec: { codecId: 'pg/int8@1', many: true },
  });
});

it('reports whether a list parameter may hold null elements', () => {
  const params = buildBindSiteParams({
    ids: { codecId: 'pg/int8@1', many: { elementNullable: false } },
    withNulls: { codecId: 'pg/int8@1', many: { elementNullable: true } },
    one: { codecId: 'pg/int8@1', nullable: true },
  });
  expect([
    listParameterElementsMayBeNull(params.ids),
    listParameterElementsMayBeNull(params.withNulls),
    listParameterElementsMayBeNull(params.one),
  ]).toEqual([false, true, false]);
});

it('reads a list expression that does not say whether its elements may be null as one whose elements may be', () => {
  const unstated: Expression<ScopeField> = {
    returnType: { codecId: 'pg/int8@1', nullable: false, many: true },
    buildAst: () => PreparedParamRef.of('ids', { codecId: 'pg/int8@1', many: true }, false),
  };
  expect(listParameterElementsMayBeNull(unstated)).toBe(true);
});

it('types an array compared with a list parameter as a list of the element codec', () => {
  const params = buildBindSiteParams({
    names: {
      codecId: 'pg/varchar@1',
      typeParams: { length: 20 },
      many: { elementNullable: false },
    },
  });
  const fns = createFunctions(
    createSqlOperationRegistry().settle([], 'postgres'),
    { inferCodec: () => 'pg/text@1' },
    'pg/bool@1',
  );
  const comparison = fns.eq(params.names, ['a']).buildAst();
  expect(comparison).toMatchObject({
    op: 'eq',
    right: {
      kind: 'param-ref',
      codec: { codecId: 'pg/varchar@1', typeParams: { length: 20 }, many: true },
    },
  });
});
