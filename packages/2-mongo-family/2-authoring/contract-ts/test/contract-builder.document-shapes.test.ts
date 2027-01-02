import { type ControlPolicy, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model, rel, valueObject } from '../src/contract-builder';
import type { AnyFieldBuilder, AnyModelBuilder } from '../src/contract-dsl';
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

describe('the order of variants in a built contract', () => {
  function post(values: readonly string[]) {
    const base = model('Post', {
      collection: 'posts',
      fields: { _id, kind: text },
      discriminator: {
        field: 'kind',
        variants: Object.fromEntries(values.map((value) => [`Variant${value}`, { value }])),
      },
    });
    return [
      base,
      ...values.map((value) =>
        model(`Variant${value}`, { base, fields: { [`of${value}`]: text } }),
      ),
    ];
  }

  it('follows their discriminator values, so the order in the source does not reach the storage hash', () => {
    const inOrder = post(['10', '9', 'b']);
    const swapped = post(['b', '9', '10']);

    expect(
      collectionsOf(...swapped)['posts'].validator.jsonSchema.oneOf.map(
        (branch: { properties: { kind: unknown } }) => branch.properties.kind,
      ),
    ).toEqual([{ enum: ['10'] }, { enum: ['9'] }, { enum: ['b'] }]);
    expect(hashOf(...swapped)).toBe(hashOf(...inOrder));
  });
});

describe('documentShapes in a built contract', () => {
  it.each(POLICIES)('are written for a collection that is %s', (controlPolicy) => {
    const Doc = model('Doc', {
      collection: 'docs',
      controlPolicy,
      fields: { id: _id.mongo({ field: '_id' }), title: text.mongo({ field: 't' }) },
    });

    expect(collectionsOf(Doc)['docs'].documentShapes).toEqual([
      { fields: { _id: scalar('mongo/objectId@1'), t: scalar('mongo/string@1') } },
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
      readonly title?: AnyFieldBuilder;
    }

    function hash({ model: Post = 'Post', embedded = 'Author', title = text }: Names = {}) {
      const base = model(Post, {
        collection: 'posts',
        controlPolicy,
        fields: { _id, kind: text, title, home: field.valueObject(Address).optional() },
        relations: { author: rel.hasOne(embedded) },
        discriminator: {
          field: 'kind',
          variants: { Article: { value: 'article' }, Note: { value: 'note' } },
        },
      });
      return hashOf(
        base,
        model('Article', { base, fields: { summary: text } }),
        model('Note', { base, fields: { color: text } }),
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
      ['type', { title: field.scalar(type.Int32()) }],
      ['nullability', { title: text.optional() }],
      ['list setting', { title: text.many() }],
    ])('changes with the %s of a field', (_label, names) => {
      expect(hash(names)).not.toBe(hash());
    });
  });
});
