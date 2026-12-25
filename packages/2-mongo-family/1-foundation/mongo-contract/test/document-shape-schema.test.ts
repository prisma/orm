import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { StorageCollectionSchema } from '../src/contract-schema';

const text = { nullable: false, type: { kind: 'scalar', codecId: 'mongo/string@1' } };
const _id = { nullable: false, type: { kind: 'scalar', codecId: 'mongo/objectId@1' } };
const address = {
  kind: 'valueObject',
  plane: 'storage',
  namespaceId: 'unbound',
  entityKind: 'valueObject',
  entityName: 'Address',
};
const entry = {
  fields: {
    _id,
    kind: text,
    home: { nullable: true, type: address },
    author: {
      nullable: true,
      many: { elementNullable: false },
      type: { kind: 'document', fields: { name: text } },
    },
  },
  discriminator: 'kind',
  variants: { article: { fields: { summary: text } } },
};
const collection = { kind: 'mongo-collection', documentShapes: [entry] };

function problemsOf(value: unknown): readonly string[] {
  const parsed = StorageCollectionSchema(value);
  return parsed instanceof type.errors ? parsed.summary.split('\n').map((l) => l.trim()) : [];
}

const withField = (field: unknown) => ({
  ...collection,
  documentShapes: [{ fields: { _id, field } }],
});

const withEmbeddedField = (field: unknown) =>
  withField({ nullable: true, type: { kind: 'document', fields: { field } } });

describe('the documentShapes of a stored collection', () => {
  it.each([
    ['with every part', collection],
    ['with no root document', { ...collection, documentShapes: [] }],
    ['absent, as 8.0.1 wrote it', { kind: 'mongo-collection' }],
  ])('are accepted %s', (_label, value) => {
    expect(problemsOf(value)).toEqual([]);
  });

  it.each([
    ['an unknown key', { ...text, unique: true }, 'unique must be removed'],
    ['no nullable', { type: text.type }, 'nullable must be'],
    ['dict: false', { ...text, dict: false }, 'dict must be true'],
    [
      'a union type',
      { nullable: false, type: { kind: 'union', members: [text.type] } },
      'cannot hold a union of types',
    ],
    [
      'a value set of the domain plane',
      {
        ...text,
        valueSet: { plane: 'domain', namespaceId: 'unbound', entityKind: 'enum', entityName: 'R' },
      },
      'valueSet.',
    ],
  ])(
    'are refused for a field with %s, at the top level and in an embedded model',
    (_label, field, expected) => {
      for (const value of [withField(field), withEmbeddedField(field)]) {
        expect(problemsOf(value).join('\n')).toContain(expected);
      }
    },
  );
});

describe('each kind Prisma writes on a collection', () => {
  const full = {
    ...collection,
    indexes: [{ kind: 'mongo-index', name: 'a_1', keys: [{ field: 'a', direction: 1 }] }],
    validator: {
      kind: 'mongo-validator',
      jsonSchema: {},
      validationLevel: 'strict',
      validationAction: 'error',
    },
    options: {
      kind: 'mongo-collection-options',
      indexOptionDefaults: { kind: 'mongo-index-option-defaults' },
      timeseries: { kind: 'mongo-time-series-collection-options', timeField: 'at' },
      collation: { kind: 'mongo-collation-options', locale: 'en' },
      changeStreamPreAndPostImages: {
        kind: 'mongo-change-stream-pre-and-post-images-options',
        enabled: true,
      },
      clusteredIndex: {},
    },
  };

  function withoutKinds(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(withoutKinds);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, each]) =>
        key === 'kind' ? [] : [[key, key === 'documentShapes' ? each : withoutKinds(each)]],
      ),
    );
  }

  it('is accepted', () => {
    expect(problemsOf(full)).toEqual([]);
  });

  it('is required beside documentShapes', () => {
    expect(problemsOf(withoutKinds(full)).join('\n')).toBe(
      [
        'kind must be "mongo-collection" (was missing)',
        'indexes[0].kind must be "mongo-index" (was missing)',
        'validator.kind must be "mongo-validator" (was missing)',
        'options.kind must be "mongo-collection-options" (was missing)',
        'options.indexOptionDefaults.kind must be "mongo-index-option-defaults" (was missing)',
        'options.timeseries.kind must be "mongo-time-series-collection-options" (was missing)',
        'options.collation.kind must be "mongo-collation-options" (was missing)',
        'options.changeStreamPreAndPostImages.kind must be "mongo-change-stream-pre-and-post-images-options" (was missing)',
      ].join('\n'),
    );
  });

  it('may be missing in a file written before documentShapes', () => {
    const { documentShapes: _, ...before } = full;
    expect(problemsOf(withoutKinds(before))).toEqual([]);
  });
});
