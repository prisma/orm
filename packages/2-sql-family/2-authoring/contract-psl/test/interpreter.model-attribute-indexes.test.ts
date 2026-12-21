/**
 * A contributed model attribute may lower to a table index instead of a
 * namespaced entity. The interpreter files it through the same path `@@index`
 * uses, so naming and validation are shared rather than duplicated.
 */
import type { AuthoringContributions } from '@internal/framework-components/authoring';
import type { ModelAttributeSpecFactory } from '@internal/psl-parser';
import { fieldRef, list, modelAttribute, optional, str } from '@internal/psl-parser';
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
} from './fixtures';
import { sqlStorageFromSuccessfulSqlInterpretation } from './interpret-sql-contract-storage';
import { unboundTables } from './unbound-tables';

const builtinControlMutationDefaults = createBuiltinLikeControlMutationDefaults();

/**
 * The contributed index goes through the target's index-type registration
 * like any other, so the test target has to register the method it names.
 */
const targetWithIndexTypes = {
  ...postgresTarget,
  indexTypes: defineIndexTypes().add('gin', { options: type('object') }),
};

const searchIndexSpecFactory: ModelAttributeSpecFactory = () =>
  modelAttribute('searchIndex', {
    documentation: 'Indexes one text column for full-text search.',
    positional: [
      {
        key: 'fields',
        type: list(fieldRef(), { allowEmpty: false, unique: true }),
        documentation: 'The single field to index.',
      },
    ],
    named: {
      name: { type: optional(str()), documentation: 'Wire-name prefix for the index.' },
    },
  });

type SearchIndexParsed = { readonly fields: readonly string[]; readonly name?: string };

function searchIndexContributions(repeatable?: boolean): AuthoringContributions {
  return {
    modelAttributes: {
      searchIndex: {
        kind: 'modelAttribute',
        attribute: 'searchIndex',
        spec: searchIndexSpecFactory,
        ...(repeatable === undefined ? {} : { repeatable }),
        lower: (parsed: SearchIndexParsed, ctx) => {
          const field = parsed.fields[0];
          if (field === undefined) return undefined;
          const storageName = ctx.fieldStorageName(field);
          if (storageName === undefined) return undefined;
          return {
            index: {
              expression: `to_tsvector('english', "${storageName}")`,
              type: 'gin',
              // `undefined`, not `{}`: the string form leaves `options`
              // absent when the author writes none, and an empty bag would
              // make the two forms differ in the emitted contract.
              options: undefined,
              where: undefined,
              unique: undefined,
              map: undefined,
              name: parsed.name,
            },
          };
        },
      },
    },
  };
}

const latestFirstContributions: AuthoringContributions = {
  modelAttributes: {
    latestFirst: {
      kind: 'modelAttribute',
      attribute: 'latestFirst',
      spec: () =>
        modelAttribute('latestFirst', {
          documentation: 'Indexes one column newest first, nulls last.',
          positional: [
            {
              key: 'fields',
              type: list(fieldRef(), { allowEmpty: false, unique: true }),
              documentation: 'The single field to index.',
            },
          ],
        }),
      lower: (parsed: { readonly fields: readonly string[] }, ctx) => {
        const field = parsed.fields[0];
        if (field === undefined) return undefined;
        const name = ctx.fieldStorageName(field);
        if (name === undefined) return undefined;
        return {
          index: {
            columns: [{ name, direction: 'desc', nulls: 'last' }],
            type: undefined,
            options: undefined,
            where: undefined,
            unique: undefined,
            map: 'message_latest',
            name: undefined,
          },
        };
      },
    },
  },
};

function interpret(
  schema: string,
  authoringContributions?: AuthoringContributions,
  requiredCapabilities: readonly string[] = ['db.scalarList'],
) {
  return interpretSqlContract(schema, {
    target: targetWithIndexTypes,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    composedExtensionContracts: new Map(),
    controlMutationDefaults: builtinControlMutationDefaults,
    createNamespace: createTestSqlNamespace,
    requiredCapabilities,
    ...fixtureInterpreterTypes,
    ...(authoringContributions !== undefined ? { authoringContributions } : {}),
  });
}

function indexesOf(schema: string, authoringContributions?: AuthoringContributions) {
  const result = interpret(schema, authoringContributions);
  expect(result.ok).toBe(true);
  if (!result.ok) return [];
  return unboundTables(sqlStorageFromSuccessfulSqlInterpretation(result.value))['Message']!.indexes;
}

describe('a contributed model attribute that lowers to an index', () => {
  it('produces the same index as the equivalent @@index(expression:)', () => {
    const contributed = indexesOf(
      `model Message {
  id Int @id
  text String
  @@searchIndex([text], name: "message_text_search")
}`,
      searchIndexContributions(),
    );

    const authored = indexesOf(
      `model Message {
  id Int @id
  text String
  @@index(expression: sql\`to_tsvector('english', "text")\`, type: "gin", name: "message_text_search")
}`,
    );

    expect(contributed).toEqual(authored);
    expect(contributed).toHaveLength(1);
  });

  it('renders the storage column name of a renamed field, not the field name', () => {
    const indexes = indexesOf(
      `model Message {
  id Int @id
  text String @map("body_text")
  @@searchIndex([text], name: "message_text_search")
}`,
      searchIndexContributions(),
    );

    expect(indexes[0]).toMatchObject({
      expression: `to_tsvector('english', "body_text")`,
    });
  });

  it('files two indexes when the descriptor is repeatable', () => {
    const indexes = indexesOf(
      `model Message {
  id Int @id
  text String
  summary String
  @@searchIndex([text], name: "message_text_search")
  @@searchIndex([summary], name: "message_summary_search")
}`,
      searchIndexContributions(true),
    );

    expect(indexes.map((index) => index.prefix)).toEqual([
      'message_text_search',
      'message_summary_search',
    ]);
  });

  it('still rejects a duplicate when the descriptor is not repeatable', () => {
    const result = interpret(
      `model Message {
  id Int @id
  text String
  summary String
  @@searchIndex([text], name: "message_text_search")
  @@searchIndex([summary], name: "message_summary_search")
}`,
      searchIndexContributions(),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_DUPLICATE_ATTRIBUTE',
          message: '`@@searchIndex` declared more than once on model "Message".',
        }),
      ]),
    );
  });

  describe('with a nulls placement on a column', () => {
    const schema = `model Message {
  id       Int @id
  postedAt Int @map("posted_at")
  @@latestFirst([postedAt])
}`;

    it('is refused when the contract does not require db.indexNullsOrder', () => {
      const result = interpret(schema, latestFirstContributions);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET',
          message: expect.stringContaining(
            'The nulls placement of index field "Message.postedAt" needs the capability `db.indexNullsOrder`',
          ),
          span: expect.objectContaining({
            start: expect.objectContaining({ offset: schema.indexOf('@@latestFirst') }),
          }),
        }),
      ]);
    });

    it('is accepted when the contract requires db.indexNullsOrder', () => {
      const result = interpret(schema, latestFirstContributions, [
        'db.indexNullsOrder',
        'db.scalarList',
      ]);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(
        unboundTables(sqlStorageFromSuccessfulSqlInterpretation(result.value))['Message']!
          .indexes[0]?.columns,
      ).toEqual([{ name: 'posted_at', direction: 'desc', nulls: 'last' }]);
    });
  });

  it('refuses the index on a single-table variant, where it would cover the other variants', () => {
    const schema = `model Message {
  id   Int    @id
  kind String

  @@discriminator(kind)
}

model Note {
  text String

  @@searchIndex([text], name: "note_text_search")
  @@base(Message, "note")
}`;
    const result = interpret(schema, searchIndexContributions());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_UNSCOPED_INDEX_ON_STI_VARIANT',
        message: expect.stringContaining(
          "Limit it to this variant's rows with sql`kind = 'note'` if the attribute takes a condition, or give its field a column of its own.",
        ),
        span: expect.objectContaining({
          start: expect.objectContaining({ offset: schema.indexOf('@@searchIndex') }),
        }),
      }),
    ]);
  });
});
