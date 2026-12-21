import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import {
  createBuiltinLikeControlMutationDefaults,
  interpretSqlContract,
  postgresScalarTypeDescriptors,
  postgresTarget,
} from './fixtures';
import { sqlStorageFromSuccessfulSqlInterpretation } from './interpret-sql-contract-storage';
import { unboundTables } from './unbound-tables';

const builtinControlMutationDefaults = createBuiltinLikeControlMutationDefaults();

const mysqlShapedCapabilities = [
  'db.defaultInInsert',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.rightJoin',
];

const sqliteShapedCapabilities = [
  'db.fullJoin',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.returning',
  'db.rightJoin',
];

function indexColumns(fields: string, requiredCapabilities: readonly string[] | undefined) {
  const result = interpretSqlContract(
    `model Post {
  id        Int  @id
  title     Int? @map("title_text")
  createdAt Int  @map("created_at")
  @@index(${fields}, map: "post_idx")
}`,
    {
      target: postgresTarget,
      scalarColumnDescriptors: postgresScalarTypeDescriptors,
      composedExtensionContracts: new Map(),
      controlMutationDefaults: builtinControlMutationDefaults,
      createNamespace: createTestSqlNamespace,
      ...fixtureInterpreterTypes,
      requiredCapabilities,
    },
  );
  if (!result.ok) {
    return {
      diagnostics: result.failure.diagnostics.map(({ code, message, span }) => ({
        code,
        message,
        span,
      })),
    };
  }
  const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
  return { columns: unboundTables(storage)['Post']!.indexes[0]?.columns };
}

const refusal = (field: string) =>
  `The nulls placement of index field "Post.${field}" needs the capability \`db.indexNullsOrder\`, which the contract does not require. A database that does not provide it cannot store a nulls placement in an index. Remove \`nulls\` from the field and keep its direction, or write the plain field if no direction is left. If your database provides \`db.indexNullsOrder\`, add it to the contract's required capabilities instead.`;

describe('a nulls placement in an @@index sort(...)', () => {
  describe.each([
    ['a MySQL-shaped list', mysqlShapedCapabilities],
    ['a SQLite-shaped list', sqliteShapedCapabilities],
  ])('with %s, which lacks db.indexNullsOrder', (_label, capabilities) => {
    it('is refused at the sort(...) that places nulls, naming the field and the key', () => {
      expect(indexColumns('[createdAt, sort(title, Desc, nulls: Last)]', capabilities)).toEqual({
        diagnostics: [
          {
            code: 'PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET',
            message: refusal('title'),
            span: {
              start: expect.objectContaining({ line: 5, column: 23 }),
              end: expect.objectContaining({ line: 5, column: 53 }),
            },
          },
        ],
      });
    });

    it('is refused without a direction', () => {
      expect(indexColumns('[sort(title, nulls: First)]', capabilities)).toEqual({
        diagnostics: [
          expect.objectContaining({
            code: 'PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET',
            message: refusal('title'),
          }),
        ],
      });
    });

    it('accepts a direction alone', () => {
      expect(indexColumns('[sort(createdAt, Desc)]', capabilities)).toEqual({
        columns: [{ name: 'created_at', direction: 'desc' }],
      });
    });
  });

  it('is accepted with a list that has db.indexNullsOrder', () => {
    expect(
      indexColumns('[sort(title, Desc, nulls: Last)]', ['db.indexNullsOrder', 'db.scalarList']),
    ).toEqual({ columns: [{ name: 'title_text', direction: 'desc', nulls: 'last' }] });
  });

  it('is not checked when the capability list is not known', () => {
    expect(indexColumns('[sort(title, Desc, nulls: Last)]', undefined)).toEqual({
      columns: [{ name: 'title_text', direction: 'desc', nulls: 'last' }],
    });
  });
});
