import { defineIndexTypes } from '@internal/sql-contract/index-types';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import {
  createBuiltinLikeControlMutationDefaults,
  interpretSqlContract,
  postgresScalarTypeDescriptors,
  postgresTarget,
  testEnumEntityContributions,
} from './fixtures';
import { sqlStorageFromSuccessfulSqlInterpretation } from './interpret-sql-contract-storage';
import { unboundTables } from './unbound-tables';

const builtinControlMutationDefaults = createBuiltinLikeControlMutationDefaults();

const targetWithIndexTypes = {
  ...postgresTarget,
  indexTypes: defineIndexTypes()
    .add('btree', { options: type('object'), ordered: true })
    .add('gin', { options: type('object') }),
};

function interpret(schema: string) {
  return interpretSqlContract(schema, {
    target: targetWithIndexTypes,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    authoringContributions: { entityTypes: testEnumEntityContributions, type: {} },
    composedExtensionContracts: new Map(),
    controlMutationDefaults: builtinControlMutationDefaults,
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities: ['db.indexNullsOrder', 'db.scalarList'],
  });
}

function indexColumns(fields: string, extra = '') {
  const result = interpret(`model Post {
  id        Int @id
  userId    Int @map("user_id")
  createdAt Int @map("created_at")
  @@index(${fields}, map: "post_idx"${extra})
}`);
  if (!result.ok) return { diagnostics: result.failure.diagnostics.map((d) => d.message) };
  const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
  return { columns: unboundTables(storage)['Post']!.indexes[0]?.columns };
}

describe('sort(...) in an @@index field list', () => {
  it.each([
    ['[userId]', ['user_id']],
    ['[sort(userId, Desc)]', [{ name: 'user_id', direction: 'desc' }]],
    ['[sort(userId, Asc)]', [{ name: 'user_id', direction: 'asc' }]],
    ['[sort(userId, Desc, nulls: Last)]', [{ name: 'user_id', direction: 'desc', nulls: 'last' }]],
    ['[sort(userId, Asc, nulls: First)]', [{ name: 'user_id', direction: 'asc', nulls: 'first' }]],
    ['[sort(userId, nulls: First)]', [{ name: 'user_id', nulls: 'first' }]],
    ['[userId, sort(createdAt, Desc)]', ['user_id', { name: 'created_at', direction: 'desc' }]],
  ])('%s lowers to the contract columns', (fields, columns) => {
    expect(indexColumns(fields)).toEqual({ columns });
  });

  it.each([
    ['sort(userId) without direction or nulls', '[sort(userId)]'],
    ['an unknown direction', '[sort(userId, Down)]'],
    ['an unknown nulls placement', '[sort(userId, Desc, nulls: Middle)]'],
    ['the same field twice', '[userId, sort(userId, Desc)]'],
    ['an unknown field', '[sort(nope, Desc)]'],
  ])('refuses %s', (_label, fields) => {
    expect(indexColumns(fields)).toEqual({ diagnostics: [expect.any(String)] });
  });
});

describe('sort(...) on a primary key or unique constraint', () => {
  function diagnosticsOf(body: string) {
    const result = interpret(`model Post {
${body}
}`);
    return result.ok
      ? []
      : result.failure.diagnostics.map(({ code, message, span }) => ({
          code,
          message,
          at: { line: span?.start.line, column: span?.start.column },
        }));
  }

  const noColumnOrder = 'a primary key or unique constraint has no column order.';

  it.each([
    [
      '@@unique',
      `  id        Int @id
  userId    Int
  createdAt Int
  @@unique([userId, sort(createdAt, Desc)])`,
      { line: 5, column: 21 },
      `\`sort(createdAt, Desc)\` cannot be written in \`@@unique\`: ${noColumnOrder} For a unique index with ordered columns, write \`@@index([userId, sort(createdAt, Desc)], unique: true)\`.`,
    ],
    [
      '@@id',
      `  userId    Int
  createdAt Int
  @@id([userId, sort(createdAt, Desc)])`,
      { line: 4, column: 17 },
      `\`sort(createdAt, Desc)\` cannot be written in \`@@id\`: ${noColumnOrder} Write the primary key as \`@@id([userId, createdAt])\`, and for an index with ordered columns add \`@@index([userId, sort(createdAt, Desc)], unique: true)\`.`,
    ],
    [
      '@unique',
      `  id    Int    @id
  email String @unique(sort: Desc)`,
      { line: 3, column: 24 },
      `\`sort: Desc\` cannot be written in \`@unique\`: ${noColumnOrder} For a unique index with an ordered column, write \`@@index([sort(email, Desc)], unique: true)\`.`,
    ],
    [
      '@id',
      '  id Int @id(sort: Desc)',
      { line: 2, column: 14 },
      `\`sort: Desc\` cannot be written in \`@id\`: ${noColumnOrder} Write the primary key as \`@id\`, and for an index with an ordered column add \`@@index([sort(id, Desc)], unique: true)\`.`,
    ],
  ])('refuses it in %s at the sort, pointing to a unique @@index', (_label, body, at, message) => {
    expect(diagnosticsOf(body)).toEqual([{ code: 'PSL_CONSTRAINT_SORT_UNSUPPORTED', message, at }]);
  });

  it('reports each sort(...) of one attribute', () => {
    expect(
      diagnosticsOf(`  a Int
  b Int
  @@id([sort(a, Asc), sort(b, Desc)])`).map(({ code, at }) => ({ code, at })),
    ).toEqual([
      { code: 'PSL_CONSTRAINT_SORT_UNSUPPORTED', at: { line: 4, column: 9 } },
      { code: 'PSL_CONSTRAINT_SORT_UNSUPPORTED', at: { line: 4, column: 23 } },
    ]);
  });
});

describe('sort(...) in an @@index of a registered type', () => {
  it('builds an ordered column on an ordered type', () => {
    expect(indexColumns('[sort(userId, Desc)]', ', type: "btree"')).toEqual({
      columns: [{ name: 'user_id', direction: 'desc' }],
    });
  });

  it('refuses the contract when the type has no column order', () => {
    expect(() => indexColumns('[sort(userId, Desc)]', ', type: "gin"')).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message:
          'Index "post_idx" of type "gin" orders the column "user_id", but an index of this type has no column order.',
      }),
    );
  });
});
