import type { MongoIndexFilter } from '@internal/mongo-contract';
import { describe, expect, it } from 'vitest';
import type { BuildRefusal } from '../src/build-refusals';
import { checkIndexFilterNames } from '../src/check-index-filter-names';
import { field } from '../src/contract-builder';
import type { FieldNode, ModelNode, ValueObjectNode } from '../src/contract-definition';
import { type } from './mongo-test-packs';

const text = field.scalar(type.String()).__type;

function stored(fieldName: string, storedName?: string, type: FieldNode['type'] = text): FieldNode {
  return {
    fieldName,
    type,
    nullable: false,
    many: false,
    ...(storedName === undefined ? {} : { storedName }),
  };
}

const valueObjects: readonly ValueObjectNode[] = [
  { name: 'Address', fields: [stored('street'), stored('geo', undefined, objectType('Geo'))] },
  { name: 'Geo', fields: [stored('lat')] },
];

function objectType(entityName: string): FieldNode['type'] {
  return {
    kind: 'valueObject',
    plane: 'storage',
    namespaceId: 'unbound',
    entityKind: 'valueObject',
    entityName,
  };
}

const comment: ModelNode = {
  modelName: 'Comment',
  owner: 'Post',
  fields: [stored('writtenBy', 'written_by')],
};
const post: ModelNode = {
  modelName: 'Post',
  collection: 'posts',
  fields: [
    stored('authorId', 'author_id'),
    stored('address', 'addr', objectType('Address')),
    // The schema's name of the first is the stored name of the second.
    stored('title', 'headline'),
    stored('label', 'title'),
  ],
  relations: [
    { relationName: 'comments', toModel: 'Comment', nullable: undefined, cardinality: '1:N' },
  ],
  storageRelations: { comments: { field: 'notes' } },
};
const article: ModelNode = {
  modelName: 'Article',
  collection: 'posts',
  base: { model: 'Post', value: { kind: 'string', text: 'article' } },
  fields: [stored('wordCount', 'words')],
};
const other: ModelNode = {
  modelName: 'Other',
  collection: 'posts',
  fields: [stored('own', 'authorId2'), stored('authorId2', 'x'), stored('status', 'state')],
  unmappedFields: [{ storedName: 'status', type: text, nullable: true, many: false }],
};

function misnamed(filter: MongoIndexFilter, on: ModelNode = post) {
  const refusals: BuildRefusal[] = [];
  const written: ModelNode = {
    ...on,
    indexes: [
      { fields: { a: 1 } },
      { fields: { a: 1 }, options: { partialFilterExpression: filter } },
    ],
  };
  const models = [post, article, other, comment].map((model) =>
    model.modelName === on.modelName ? written : model,
  );
  checkIndexFilterNames({ models, valueObjects, refusals });
  return refusals.map((refusal) => {
    if (refusal.kind !== 'indexFilter') throw new Error(`unexpected ${refusal.kind}`);
    expect(refusal.key).toEqual({ kind: 'index', model: on.modelName, position: 1 });
    return [refusal.refusal.path, refusal.refusal.fix];
  });
}

describe('checkIndexFilterNames', () => {
  it.each<[string, MongoIndexFilter, string, string]>([
    ['a field', { authorId: 'a' }, 'authorId', 'author_id'],
    ['a field inside $and', { $and: [{ authorId: 'a' }] }, '$and.0.authorId', 'author_id'],
    ['a field above a value', { 'address.street': 'a' }, 'address.street', 'addr.street'],
    ['a field deeper down', { 'address.geo.lat': 'a' }, 'address.geo.lat', 'addr.geo.lat'],
    ['an embed relation', { 'comments.writtenBy': 'a' }, 'comments.writtenBy', 'notes.written_by'],
    [
      'a field after a list position',
      { 'notes.0.writtenBy': 'a' },
      'notes.0.writtenBy',
      'notes.0.written_by',
    ],
    [
      'a field in a document',
      { notes: { $eq: { writtenBy: 'a' } } },
      'notes.$eq.writtenBy',
      'written_by',
    ],
    ['a field of a variant', { wordCount: { $gt: 5 } }, 'wordCount', 'words'],
  ])('refuses the schema name of %s, and gives the stored one', (_, filter, at, name) => {
    expect(misnamed(filter)).toEqual([[at, `write "${name}" instead`]]);
  });

  it('refuses the name of a field of the base in the filter of a variant', () => {
    expect(misnamed({ authorId: 'a' }, article)).toEqual([
      ['authorId', 'write "author_id" instead'],
    ]);
  });

  it.each<[string, MongoIndexFilter]>([
    ['stored names', { author_id: 'a', 'addr.street': 'b', 'notes.written_by': 'c', words: 5 }],
    ['a schema name that is the stored name of another field', { title: 'a' }],
    ['a schema name that another model of the collection stores a field under', { authorId2: 'a' }],
    ['a schema name that a field no model maps is stored under', { status: 'a' }],
    ['a name the schema does not know', { legacy: 'a', 'legacy.authorId': 'b', 'addr.zip': 'c' }],
    ['a name inside a value', { at: { $gte: { $date: '2020-01-01T00:00:00Z' } } }],
    ['a name in a date', { at: { $gte: new Date(0) } }],
  ])('accepts %s', (_, filter) => {
    expect(misnamed(filter)).toEqual([]);
  });

  it('accepts it in the model that has both, and still refuses its other schema names', () => {
    expect(misnamed({ status: 'a', own: 'b' }, other)).toEqual([
      ['own', 'write "authorId2" instead'],
    ]);
  });

  it('leaves a filter that contains itself to the check of its values', () => {
    const circular: Record<string, unknown> = { authorId: 'a' };
    circular['self'] = circular;
    expect(misnamed(circular as MongoIndexFilter)).toEqual([]);
  });
});
