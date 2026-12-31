import { describe, expect, it } from 'vitest';
import type { MongoDocumentShape } from '../src/collection-document-shapes';
import { documentShapeErrors } from '../src/document-shape-errors';
import { buildMongoNamespace } from '../src/ir/build-mongo-namespace';
import type { MongoCollectionInput } from '../src/ir/mongo-collection';
import type { MongoValueObjectInput } from '../src/ir/mongo-value-object';

const scalar = (codecId: string, dataType: string) =>
  ({ nullable: false, type: { kind: 'scalar', codecId, dataType } }) as const;
const _id = scalar('mongo/objectId@1', 'mongo/objectid');
const text = scalar('mongo/string@1', 'mongo/string');
const home = {
  nullable: true,
  type: {
    kind: 'valueObject',
    plane: 'storage',
    namespaceId: 'unbound',
    entityKind: 'valueObject',
    entityName: 'Address',
  },
} as const;
const role = {
  ...text,
  valueSet: {
    plane: 'storage',
    entityKind: 'valueSet',
    namespaceId: 'unbound',
    entityName: 'Role',
  },
} as const;
const embedding = (type: MongoDocumentShape): MongoDocumentShape => ({
  fields: { _id, author: { nullable: true, type: { kind: 'document', ...type } } },
});

function errorsOf(
  collection: Readonly<Record<string, MongoCollectionInput>>,
  valueObject: Readonly<Record<string, MongoValueObjectInput>> = {
    Address: { fields: { city: text } },
  },
) {
  const unbound = buildMongoNamespace({
    id: 'unbound',
    entries: {
      collection,
      valueObject,
      valueSet: { Role: { kind: 'valueSet', values: ['admin'] } },
    },
  });
  return documentShapeErrors({ namespaces: { unbound } } as never);
}

const errorsOfShape = (shape: MongoDocumentShape) =>
  errorsOf({ posts: { documentShapes: [shape] } });

describe('documentShapeErrors', () => {
  it('finds nothing wrong with a list that names what storage has', () => {
    expect(
      errorsOf({
        posts: {
          documentShapes: [
            {
              fields: { _id, kind: text, home, role },
              discriminator: 'kind',
              variants: { article: { fields: { summary: text } } },
            },
            embedding({ fields: { home, role } }),
          ],
        },
        audit: { documentShapes: [] },
      }),
    ).toEqual([]);
  });

  const withoutDataType = {
    Address: {
      fields: {
        city: { nullable: false, type: { kind: 'scalar', codecId: 'mongo/string@1' } },
      },
    },
  } as const;

  it('checks nothing in a contract that lists no documents, as 8.0.1 wrote it', () => {
    expect(errorsOf({ posts: {}, users: {} }, withoutDataType)).toEqual([]);
  });

  it('refuses a collection without a list beside one that has it', () => {
    expect(errorsOf({ posts: { documentShapes: [] }, users: {} })).toEqual([
      'Collection "users" has no documentShapes, but other collections of the contract do',
    ]);
  });

  it('refuses a value object without data types beside a list', () => {
    expect(errorsOf({ posts: { documentShapes: [] } }, withoutDataType)).toEqual([
      'storage.namespaces.unbound.entries.valueObject.Address.fields.city.type has no "dataType". A contract that records documentShapes must record the data type of every scalar',
    ]);
  });

  it.each<[string, MongoDocumentShape, string]>([
    [
      'a discriminator without variants',
      { fields: { _id, kind: text }, discriminator: 'kind' } as never,
      'has "discriminator" but no "variants"; the two are written together',
    ],
    [
      'variants without a discriminator',
      { fields: { _id, kind: text }, variants: {} } as never,
      'has "variants" but no "discriminator"; the two are written together',
    ],
    [
      'a discriminator that is no field',
      { fields: { _id }, discriminator: 'kind', variants: {} },
      'names "kind" as its discriminator, which is not one of its fields',
    ],
    [
      'a variant that repeats a field of its entry',
      { fields: { _id, kind: text }, discriminator: 'kind', variants: { a: { fields: { _id } } } },
      'lists field "_id" both in its own fields and in those of variant "a"',
    ],
    [
      'a field that is both a list and a dictionary',
      { fields: { _id, tags: { ...text, many: { elementNullable: false }, dict: true } } },
      '.fields.tags cannot have both "many" and "dict"',
    ],
    [
      'an unknown value object',
      { fields: { _id, other: { ...home, type: { ...home.type, entityName: 'Place' } } } },
      '.fields.other refers to value object "Place" in storage namespace "unbound", which storage does not have',
    ],
    [
      'an unknown value set',
      { fields: { _id, level: { ...role, valueSet: { ...role.valueSet, entityName: 'Level' } } } },
      '.fields.level refers to value set "Level" in storage namespace "unbound", which storage does not have',
    ],
  ])('refuses %s, in an entry and in an embedded model', (_label, shape, message) => {
    expect(errorsOfShape(shape)).toEqual([
      expect.stringMatching(/^Collection "posts" documentShapes\[0\]/),
    ]);
    for (const errors of [errorsOfShape(shape), errorsOfShape(embedding(shape))]) {
      expect(errors).toEqual([expect.stringContaining(message)]);
    }
  });

  it('refuses an unknown value set in a variant, and does not look up one of another space', () => {
    const level = { ...role, valueSet: { ...role.valueSet, entityName: 'Level' } };
    expect(
      errorsOfShape({
        fields: {
          _id,
          kind: text,
          shared: { ...level, valueSet: { ...level.valueSet, spaceId: 'auth' } },
        },
        discriminator: 'kind',
        variants: { a: { fields: { level } } },
      }),
    ).toEqual([expect.stringContaining('documentShapes[0].variants.a.fields.level refers to')]);
  });
});
