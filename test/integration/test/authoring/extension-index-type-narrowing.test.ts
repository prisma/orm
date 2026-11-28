import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { fixtureIndexTypePack } from '../fixture-index-type-pack/pack';

describe("an extension pack's index type in the TS authoring DSL", () => {
  it('typechecks and accepts a well-formed index of the type via the helpers factory', () => {
    const contract = defineContract(
      {
        requiredCapabilities: [...postgres18, ...postgresDriver],
        extensions: { fixture: fixtureIndexTypePack },
      },
      ({ model: helperModel, field: helperField }) => {
        const Doc = helperModel('Doc', {
          fields: {
            id: helperField.column(int4Column).id(),
            body: helperField.column(textColumn),
          },
        }).sql(({ cols, constraints }) => ({
          table: 'doc',
          indexes: [
            constraints.index([cols.body], {
              type: 'fixture_am',
              options: { key_column: 'id' },
              name: 'doc_body_fixture_idx',
            }),
          ],
        }));
        return { models: { Doc } };
      },
    );

    const indexes = contract.storage.namespaces['public'].entries.table.doc.indexes;
    expect(indexes).toHaveLength(1);
    expect(indexes[0]).toMatchObject({
      columns: ['body'],
      name: 'doc_body_fixture_idx_b178743a',
      prefix: 'doc_body_fixture_idx',
      type: 'fixture_am',
      options: { key_column: 'id' },
    });
  });

  it('rejects an index of the type with an unknown options key at compile time', () => {
    expect(() =>
      defineContract(
        {
          requiredCapabilities: [...postgres18, ...postgresDriver],
          extensions: { fixture: fixtureIndexTypePack },
        },
        ({ model: helperModel, field: helperField }) => {
          const Doc = helperModel('Doc', {
            fields: {
              id: helperField.column(int4Column).id(),
              body: helperField.column(textColumn),
            },
          }).sql(({ cols, constraints }) => ({
            table: 'doc',
            indexes: [
              constraints.index([cols.body], {
                type: 'fixture_am',
                // @ts-expect-error — the options are { key_column: string } in strict mode; unknown_key is rejected
                options: { key_column: 'id', unknown_key: 'x' },
              }),
            ],
          }));
          return { models: { Doc } };
        },
      ),
    ).toThrow(/unknown_key/);
  });

  it('rejects an index of the type missing its required option at compile time', () => {
    expect(() =>
      defineContract(
        {
          requiredCapabilities: [...postgres18, ...postgresDriver],
          extensions: { fixture: fixtureIndexTypePack },
        },
        ({ model: helperModel, field: helperField }) => {
          const Doc = helperModel('Doc', {
            fields: {
              id: helperField.column(int4Column).id(),
              body: helperField.column(textColumn),
            },
          }).sql(({ cols, constraints }) => ({
            table: 'doc',
            indexes: [
              constraints.index([cols.body], {
                type: 'fixture_am',
                // @ts-expect-error — the options require key_column
                options: {},
              }),
            ],
          }));
          return { models: { Doc } };
        },
      ),
    ).toThrow(/key_column/);
  });

  it('rejects an unregistered index type at compile time', () => {
    expect(() =>
      defineContract(
        {
          requiredCapabilities: [...postgres18, ...postgresDriver],
          extensions: { fixture: fixtureIndexTypePack },
        },
        ({ model: helperModel, field: helperField }) => {
          const Doc = helperModel('Doc', {
            fields: {
              id: helperField.column(int4Column).id(),
              body: helperField.column(textColumn),
            },
          }).sql(({ cols, constraints }) => ({
            table: 'doc',
            indexes: [
              constraints.index([cols.body], {
                // @ts-expect-error — only 'fixture_am' is registered by the attached pack; 'made-up' is not
                type: 'made-up',
                options: { key_column: 'id' },
              }),
            ],
          }));
          return { models: { Doc } };
        },
      ),
    ).toThrow(/unregistered index type "made-up"/);
  });

  it('rejects options without a type at compile time', () => {
    expect(() =>
      defineContract(
        {
          requiredCapabilities: [...postgres18, ...postgresDriver],
          extensions: { fixture: fixtureIndexTypePack },
        },
        ({ model: helperModel, field: helperField }) => {
          const Doc = helperModel('Doc', {
            fields: {
              id: helperField.column(int4Column).id(),
              body: helperField.column(textColumn),
            },
          }).sql(({ cols, constraints }) => ({
            table: 'doc',
            indexes: [
              // @ts-expect-error — providing options without a type is a compile error when packs contribute index types
              constraints.index([cols.body], {
                options: { key_column: 'id' },
              }),
            ],
          }));
          return { models: { Doc } };
        },
      ),
    ).toThrow(/options requires an explicit type/);
  });

  it('imported bare model() rejects any type/options — strict by default', () => {
    const Doc = model('Doc', {
      fields: {
        id: field.column(int4Column).id(),
        body: field.column(textColumn),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'doc',
      indexes: [
        // @ts-expect-error - bare model() has no attached packs, so no index
        // type literals are registered; type/options aren't allowed at all.
        constraints.index([cols.body], { type: 'made-up', options: {} }),
      ],
    }));

    expect(() =>
      defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver], models: { Doc } }),
    ).toThrow(/unregistered index type "made-up"/);
  });

  it('imported bare model() still accepts a default index with no type/options', () => {
    const Doc = model('Doc', {
      fields: {
        id: field.column(int4Column).id(),
        body: field.column(textColumn),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'doc',
      indexes: [constraints.index([cols.body])],
    }));
    expectTypeOf<typeof Doc.__indexTypes>().toEqualTypeOf<Record<never, never>>();

    defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver], models: { Doc } });
  });

  it("helpers-bound model() carries the merged packs' index-type map", () => {
    defineContract(
      {
        requiredCapabilities: [...postgres18, ...postgresDriver],
        extensions: { fixture: fixtureIndexTypePack },
      },
      ({ model: helperModel, field: helperField }) => {
        const Doc = helperModel('Doc', {
          fields: {
            id: helperField.column(int4Column).id(),
            body: helperField.column(textColumn),
          },
        });
        expectTypeOf<typeof Doc.__indexTypes>().toMatchTypeOf<{
          readonly fixture_am: { readonly options: { readonly key_column: string } };
        }>();
        return {
          models: {
            Doc: Doc.sql({ table: 'doc' }),
          },
        };
      },
    );
  });
});
