import type { ColumnTypeDescriptor } from '@internal/framework-components/codec';
import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import type { SqlStorage } from '@internal/sql-contract/types';
import { field, model, sort } from '@internal/sql-contract-ts/contract-builder';
import { defineContract } from '@internal/sql-contract-ts/test';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes, fixtureTypeLookups } from './fixture-codec-descriptors';
import { createBuiltinLikeControlMutationDefaults, interpretSqlContract } from './fixtures';

const sqlFamilyPack = {
  kind: 'family',
  id: 'sql',
  familyId: 'sql',
  version: '0.0.1',
  authoring: {},
} as const satisfies FamilyPackRef<'sql'>;

const targetPack = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
  authoring: { type: {} },
} as const satisfies TargetPackRef<'sql', 'postgres'>;

const scalarColumnDescriptors = new Map([
  ['Int', { codecId: 'pg/int4@1' }],
  ['String', { codecId: 'sql/text@1' }],
  ['DateTime', { codecId: 'test/timestamp@1' }],
] as const);

const int4Column = { codecId: 'pg/int4@1' } as const satisfies ColumnTypeDescriptor;
const textColumn = { codecId: 'sql/text@1' } as const satisfies ColumnTypeDescriptor;
const timestampColumn = { codecId: 'test/timestamp@1' } as const satisfies ColumnTypeDescriptor;

const postgresShapedCapabilities = ['db.indexNullsOrder', 'db.returning', 'db.scalarList'];
const mysqlShapedCapabilities = [
  'db.defaultInInsert',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.rightJoin',
];

const pslSchema = `model Post {
  id        Int      @id
  userId    Int
  createdAt DateTime
  title     String?
  @@index([userId, sort(createdAt, Desc)])
  @@index([sort(title, Asc, nulls: Last)], unique: true)
}
`;

function pslContract(requiredCapabilities: readonly string[]) {
  return interpretSqlContract(pslSchema, {
    target: targetPack,
    scalarColumnDescriptors,
    composedExtensionContracts: new Map(),
    controlMutationDefaults: createBuiltinLikeControlMutationDefaults(),
    authoringContributions: { type: {} },
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities,
  });
}

function tsContract(requiredCapabilities: readonly string[]) {
  const scaffold = {
    ...fixtureTypeLookups,
    family: sqlFamilyPack,
    target: targetPack,
    createNamespace: createTestSqlNamespace,
    requiredCapabilities,
  };
  return defineContract(scaffold, () => ({
    models: {
      Post: model('Post', {
        fields: {
          id: field.column(int4Column).id(),
          userId: field.column(int4Column),
          createdAt: field.column(timestampColumn),
          title: field.column(textColumn).optional(),
        },
      }).sql(({ cols, constraints }) => ({
        indexes: [
          constraints.index([cols.userId, sort(cols.createdAt, { direction: 'desc' })]),
          constraints.index([sort(cols.title, { direction: 'asc', nulls: 'last' })], {
            unique: true,
          }),
        ],
      })),
    },
  }));
}

function postIndexes(storage: unknown) {
  return (storage as SqlStorage).namespaces['public']?.entries.table?.['Post']?.indexes;
}

describe('TS and PSL authoring parity for index column ordering', () => {
  it('build the same indexes with the same wire names on a list with db.indexNullsOrder', () => {
    const psl = pslContract(postgresShapedCapabilities);
    expect(psl.ok).toBe(true);
    if (!psl.ok) return;
    const pslIndexes = postIndexes(psl.value.storage);

    expect(pslIndexes).toEqual([
      {
        name: 'Post_userId_createdAt_idx_36535c62',
        prefix: 'Post_userId_createdAt_idx',
        columns: ['userId', { name: 'createdAt', direction: 'desc' }],
        unique: false,
      },
      {
        name: 'Post_title_idx_1f287544',
        prefix: 'Post_title_idx',
        columns: [{ name: 'title', direction: 'asc', nulls: 'last' }],
        unique: true,
      },
    ]);
    expect(postIndexes(tsContract(postgresShapedCapabilities).storage)).toEqual(pslIndexes);
  });

  it('refuse the nulls placement on a MySQL-shaped list, each naming db.indexNullsOrder', () => {
    const psl = pslContract(mysqlShapedCapabilities);
    expect({
      psl: psl.ok ? [] : psl.failure.diagnostics.map(({ code, message }) => ({ code, message })),
    }).toEqual({
      psl: [
        {
          code: 'PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET',
          message: expect.stringContaining('`db.indexNullsOrder`'),
        },
      ],
    });
    expect(() => tsContract(mysqlShapedCapabilities)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message: expect.stringContaining('`db.indexNullsOrder`'),
      }),
    );
  });
});
