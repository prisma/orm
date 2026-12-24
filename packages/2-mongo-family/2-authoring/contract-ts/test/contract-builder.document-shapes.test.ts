import { type ControlPolicy, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model, rel, valueObject } from '../src/contract-builder';
import type { AnyModelBuilder } from '../src/contract-dsl';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const scaffold = { family: mongoFamilyPack, target: mongoTargetPack } as const;
const _id = field.scalar(type.ObjectId());
const text = field.scalar(type.String());
const Address = valueObject('Address', { fields: { city: text } });

function contractOf(...models: readonly AnyModelBuilder[]) {
  return defineContract({
    ...scaffold,
    models: Object.fromEntries(models.map((builder) => [builder.__name, builder])),
    valueObjects: { Address },
  });
}

const hashOf = (...models: readonly AnyModelBuilder[]) =>
  String(contractOf(...models).storage.storageHash);

function collectionsOf(...models: readonly AnyModelBuilder[]) {
  const { storage } = contractOf(...models);
  return JSON.parse(JSON.stringify(storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection));
}

function errorOf(...models: readonly AnyModelBuilder[]) {
  try {
    contractOf(...models);
  } catch (error) {
    const { code, message, meta } = error as { code: string; message: string; meta: unknown };
    return { code, message, meta };
  }
  return undefined;
}

const scalar = (codecId: string, nullable = false) => ({
  nullable,
  type: { kind: 'scalar', codecId },
});

const POLICIES: readonly ControlPolicy[] = ['managed', 'tolerated', 'external', 'observed'];

describe('documentShapes in a built contract', () => {
  it.each(POLICIES)('are written for a collection that is %s', (controlPolicy) => {
    const Doc = model('Doc', {
      collection: 'docs',
      controlPolicy,
      fields: { id: _id.mongo({ field: '_id' }), title: text.mongo({ field: 't' }) },
      relations: { author: rel.hasOne('Author') },
      storageRelations: { author: { field: 'a' } },
    });
    const Author = model('Author', { owner: Doc, fields: { name: text } });

    expect(collectionsOf(Doc, Author)['docs'].documentShapes).toEqual([
      {
        fields: {
          _id: scalar('mongo/objectId@1'),
          t: scalar('mongo/string@1'),
          a: {
            nullable: true,
            type: { kind: 'document', fields: { name: scalar('mongo/string@1') } },
          },
        },
      },
    ]);
  });

  describe.each(POLICIES)('and the storage hash of a collection that is %s', (controlPolicy) => {
    interface Names {
      readonly model?: string;
      readonly embedded?: string;
      readonly title?: typeof text;
      readonly variants?: readonly ('Article' | 'Note')[];
    }

    function hash({
      model: Post = 'Post',
      embedded = 'Author',
      title = text,
      variants = ['Article', 'Note'],
    }: Names = {}) {
      const base = model(Post, {
        collection: 'posts',
        controlPolicy,
        fields: { _id, kind: text, title, home: field.valueObject(Address).optional() },
        relations: { author: rel.hasOne(embedded) },
        discriminator: {
          field: 'kind',
          variants: Object.fromEntries(
            variants.map((variant) => [variant, { value: variant.toLowerCase() }]),
          ),
        },
      });
      return hashOf(
        base,
        ...variants.map((variant) => model(variant, { base, fields: { [variant]: text } })),
        model(embedded, { owner: Post, fields: { name: text } }),
      );
    }

    it.each<[string, Names]>([
      ['the model gets another name', { model: 'Entry' }],
      ['the embedded model gets another name', { embedded: 'Writer' }],
    ])('stays the same when %s', (_label, names) => {
      expect(hash(names)).toBe(hash());
    });

    it.each<[string, Names]>([
      ['stored name', { title: text.mongo({ field: 't' }) }],
      ['type', { title: field.scalar(type.Int32()) as never }],
      ['nullability', { title: text.optional() as never }],
      ['list setting', { title: text.many() as never }],
    ])('changes with the %s of a field', (_label, names) => {
      expect(hash(names)).not.toBe(hash());
    });
  });

  it('are the same set whatever the order of two root models and their names', () => {
    const first = (name: string) => model(name, { collection: 'docs', fields: { _id, a: text } });
    const second = (name: string) => model(name, { collection: 'docs', fields: { _id, b: text } });
    const shapes = (...models: readonly AnyModelBuilder[]) =>
      collectionsOf(...models)['docs'].documentShapes;

    expect(shapes(second('A'), first('B'))).toEqual(shapes(first('A'), second('B')));
  });
});

describe('documents a collection cannot hold', () => {
  const Base = model('Base', {
    collection: 'items',
    fields: { kind: text },
    discriminator: { field: 'kind', variants: { Leaf: { value: 'leaf' } } },
  });

  it('are refused when a variant declares an _id of another type than its base leaves to MongoDB', () => {
    expect(errorOf(Base, model('Leaf', { base: Base, fields: { _id: text } }))).toEqual({
      code: 'CONTRACT.COLLECTION_INVALID',
      message:
        'Variant model "Leaf" field "_id" is stored as "_id", but its base "Base" declares no _id, so the collection\'s documents have the ObjectId that MongoDB adds. Declare the field on "Base" and remove it from "Leaf".',
      meta: {
        modelName: 'Leaf',
        fieldName: '_id',
        baseModel: 'Base',
        reason: 'document-id-on-variant',
      },
    });
  });

  it('are accepted when the variant declares the _id MongoDB adds, which the entry holds once', () => {
    expect(
      collectionsOf(Base, model('Leaf', { base: Base, fields: { _id, leaf: text } }))['items']
        .documentShapes,
    ).toEqual([
      {
        fields: { _id: scalar('mongo/objectId@1'), kind: scalar('mongo/string@1') },
        discriminator: 'kind',
        variants: { leaf: { fields: { leaf: scalar('mongo/string@1') } } },
      },
    ]);
  });

  it('are refused when a list of embedded models is stored as _id', () => {
    const Doc = model('Doc', {
      collection: 'docs',
      fields: { title: text },
      relations: { parts: rel.hasMany('Part') },
      storageRelations: { parts: { field: '_id' } },
    });
    expect(errorOf(Doc, model('Part', { owner: Doc, fields: { name: text } }))).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message:
        'Relation "Doc.parts" stores a list of "Part" as "_id", but MongoDB does not allow an array there. Give the relation another stored name in storageRelations, or embed one with rel.hasOne.',
      meta: {
        modelName: 'Doc',
        relationName: 'parts',
        embeddedModel: 'Part',
        reason: 'embedded-list-as-document-id',
      },
    });
  });

  it.each([
    [
      field.valueObject(Address).optional(),
      'is optional and is stored as "_id", but every document has an _id. Remove .optional(), or give the field another stored name.',
      'value-object-document-id-optional',
    ],
    [
      field.valueObject(Address).many(),
      'is a list and is stored as "_id", but MongoDB does not allow an array there. Remove .many(), or give the field another stored name.',
      'value-object-document-id-list',
    ],
  ])('are refused when a value object is stored as _id and %#', (id, why, reason) => {
    expect(errorOf(model('Doc', { collection: 'docs', fields: { _id: id } }))).toEqual({
      code: 'CONTRACT.COLLECTION_INVALID',
      message: `Model "Doc" field "_id" ${why}`,
      meta: { modelName: 'Doc', fieldName: '_id', valueObjectName: 'Address', reason },
    });
  });

  it('are refused when a field and an embed relation have one stored name', () => {
    const Doc = model('Doc', {
      collection: 'docs',
      fields: { _id, writer: text.mongo({ field: 'author' }) },
      relations: { author: rel.hasOne('Author') },
    });
    expect(errorOf(Doc, model('Author', { owner: Doc, fields: { name: text } }))).toEqual({
      code: 'CONTRACT.NAME_DUPLICATE',
      message:
        'The field "Doc.writer" and the relation "Doc.author" are both stored as "author" in the same documents, so one would overwrite the other. Give one of them another stored name: .mongo({ field }) on a field, storageRelations for a relation.',
      meta: {
        kind: 'field',
        name: 'author',
        first: 'Doc.writer',
        second: 'Doc.author',
        reason: 'stored-name-shared-with-embed',
      },
    });
  });

  it('are refused when a variant field has the stored name of a relation of its base', () => {
    const Task = model('Task', {
      collection: 'tasks',
      fields: { _id, kind: text },
      relations: { notes: rel.hasMany('Note') },
      discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
    });
    expect(
      errorOf(
        Task,
        model('Note', { owner: Task, fields: { text } }),
        model('Bug', { base: Task, fields: { notes: text } }),
      )?.message,
    ).toContain('The relation "Task.notes" and the field "Bug.notes" are both stored as "notes"');
  });

  it('are refused when a variant names a collection and its base has none', () => {
    const Loose = model('Loose', {
      fields: { kind: text },
      discriminator: { field: 'kind', variants: { Leaf: { value: 'leaf' } } },
    });
    const Leaf = model('Leaf', { base: Loose, collection: 'leaves', fields: { leaf: text } });
    expect(errorOf(Loose, Leaf)).toEqual({
      code: 'CONTRACT.COLLECTION_INVALID',
      message:
        'Variant model "Leaf" is stored in collection "leaves", but its base "Loose" has no collection. A variant is stored in its base\'s collection: give "Loose" the collection "leaves" and leave it out of "Leaf".',
      meta: {
        modelName: 'Leaf',
        collection: 'leaves',
        baseModel: 'Loose',
        reason: 'variant-collection-without-base-collection',
      },
    });
  });
});
