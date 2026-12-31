import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { StorageCollectionSchema } from '../src/contract-schema';
import { MongoStorageValueObjectSchema } from '../src/document-shape-schema';

const text = {
  nullable: false,
  type: { kind: 'scalar', codecId: 'mongo/string@1', dataType: 'mongo/string' },
};
const _id = {
  nullable: false,
  type: { kind: 'scalar', codecId: 'mongo/objectId@1', dataType: 'mongo/objectid' },
};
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
    [
      'a scalar without its data type',
      { nullable: false, type: { kind: 'scalar', codecId: 'mongo/string@1' } },
      'type.dataType must be',
    ],
    [
      'something else than the id of a data type',
      { nullable: false, type: { ...text.type, dataType: 'mongo/string@1' } },
      'type.dataType must be',
    ],
    ['dict: false', { ...text, dict: false }, 'dict must be true'],
    [
      'a union type',
      { nullable: false, type: { kind: 'union', members: [text.type] } },
      'type.kind must be',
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

describe('a stored value object', () => {
  const withType = (type: object) => ({ fields: { city: { nullable: false, type } } });
  const withoutDataType = { kind: 'scalar', codecId: 'mongo/string@1' };

  it.each([
    ['a scalar with its data type', withType(text.type)],
    ['a scalar without one, as 8.0.1 wrote it', withType(withoutDataType)],
    ['another value object', withType(address)],
    ['a union', withType({ kind: 'union', members: [text.type, withoutDataType, address] })],
  ])('may hold %s', (_label, value) => {
    expect(MongoStorageValueObjectSchema.allows(value)).toBe(true);
  });

  it.each([
    ['an unknown key', withType({ ...text.type, unique: true })],
    ['an embedded model', withType({ kind: 'document', fields: {} })],
    ['something else than the id of a data type', withType({ ...text.type, dataType: 'string' })],
  ])('is refused with %s', (_label, value) => {
    expect(MongoStorageValueObjectSchema.allows(value)).toBe(false);
  });
});
