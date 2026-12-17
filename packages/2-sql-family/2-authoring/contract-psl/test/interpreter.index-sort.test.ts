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

function interpret(schema: string) {
  return interpretSqlContract(schema, {
    target: postgresTarget,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    authoringContributions: { entityTypes: testEnumEntityContributions, type: {} },
    composedExtensionContracts: new Map(),
    controlMutationDefaults: builtinControlMutationDefaults,
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities: ['db.scalarList'],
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

describe('sort(...) in attributes that take plain field lists', () => {
  it.each([
    ['@@unique', '@@unique([sort(userId, Desc)])', 'id Int @id'],
    ['@@id', '@@id([sort(userId, Desc)])', ''],
  ])('refuses it in %s', (_label, attribute, idField) => {
    const result = interpret(`model Post {
  ${idField}
  userId Int @map("user_id")
  ${attribute}
}`);
    expect(result.ok).toBe(false);
  });
});
