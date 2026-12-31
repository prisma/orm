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

const scalar = (codecId: string, nullable = false) => ({
  nullable,
  type: { kind: 'scalar', codecId, dataType: codecId.replace(/@\d+$/, '').toLowerCase() },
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

  it('and value objects record the data type of each scalar, and the models do not', () => {
    const contract = JSON.parse(
      JSON.stringify(
        contractOf(
          model('Doc', { collection: 'docs', fields: { _id, home: field.valueObject(Address) } }),
        ),
      ),
    );

    expect(contract.storage.namespaces[UNBOUND_NAMESPACE_ID].entries.valueObject.Address).toEqual({
      fields: { city: { ...scalar('mongo/string@1'), many: false } },
    });
    expect(JSON.stringify(contract.domain)).toContain('mongo/objectId@1');
    expect(JSON.stringify(contract.domain)).not.toContain('dataType');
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
