import { coreHash, crossRef, profileHash, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  collectionDocumentShapesOf,
  type UnmappedDocumentFields,
} from '../src/collection-document-shapes';
import type { MongoContract } from '../src/contract-types';
import { deriveCollectionValidators } from '../src/derive-collection-validators';
import { mongoTypeLookups } from '../src/fake-type-lookups';
import { buildMongoNamespace } from '../src/ir/build-mongo-namespace';
import { MongoCollection } from '../src/ir/mongo-collection';
import { MongoStorage } from '../src/ir/mongo-storage';
import { unmappedStoredNamesOf } from '../src/unmapped-fields';
import { validateMongoStorage } from '../src/validate-storage';
import { type Model, model, objectId } from './collection-validator-helpers';
import { scalarField } from './derive-json-schema-helpers';

const string = () => scalarField('mongo/string@1');
const legacy = { nullable: true, type: { kind: 'scalar', codecId: 'mongo/int32@1' } } as const;
const stored = { collection: 'items' };

function contractOf(
  models: Record<string, Model>,
  unmapped: UnmappedDocumentFields,
): MongoContract {
  const contract: MongoContract = {
    target: 'mongo',
    targetFamily: 'mongo',
    roots: {},
    domain: applicationDomainOf({ models }),
    storage: new MongoStorage({
      storageHash: coreHash('test'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: buildMongoNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            collection: Object.fromEntries(
              Object.entries(collectionDocumentShapesOf(models, unmapped)).map(
                ([name, documentShapes]) => [name, new MongoCollection({ documentShapes })],
              ),
            ),
          },
        }),
      },
    }),
    requiredCapabilities: [],
    extensions: {},
    profileHash: profileHash('test'),
    meta: {},
  };
  validateMongoStorage(contract);
  return contract;
}

function unmappedOf(models: Record<string, Model>, unmapped: UnmappedDocumentFields) {
  const contract = contractOf(models, unmapped);
  return Object.fromEntries(
    Object.keys(models).map((name) => [
      name,
      [...unmappedStoredNamesOf(contract, { namespaceId: UNBOUND_NAMESPACE_ID, model: name })],
    ]),
  );
}

const Item = model({ _id: objectId(), title: string() }, { storage: stored });

describe('stored fields that no field of a model maps', () => {
  it('are in the entry of the model, and found there again', () => {
    expect(
      collectionDocumentShapesOf({ Item }, { Item: { legacy } })['items']?.[0]?.fields,
    ).toEqual({
      _id: { nullable: false, type: { kind: 'scalar', codecId: 'mongo/objectId@1' } },
      title: { nullable: false, type: { kind: 'scalar', codecId: 'mongo/string@1' } },
      legacy,
    });
    expect(unmappedOf({ Item }, { Item: { legacy } })).toEqual({ Item: ['legacy'] });
  });

  it('are none when every stored field is mapped, or the contract records no documentShapes', () => {
    const { storage, ...rest } = contractOf({ Item }, {});
    const before = {
      ...rest,
      storage: new MongoStorage({
        storageHash: storage.storageHash,
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: buildMongoNamespace({
            id: UNBOUND_NAMESPACE_ID,
            entries: { collection: { items: new MongoCollection() } },
          }),
        },
      }),
    };
    expect(unmappedOf({ Item }, {})).toEqual({ Item: [] });
    expect([
      ...unmappedStoredNamesOf(before, { namespaceId: UNBOUND_NAMESPACE_ID, model: 'Item' }),
    ]).toEqual([]);
  });

  it('do not count the _id MongoDB adds', () => {
    const Bare = model({ title: string() }, { storage: stored });
    expect(unmappedOf({ Bare }, { Bare: { legacy } })).toEqual({ Bare: ['legacy'] });
  });

  it('belong to the root model or to the variant that stores them', () => {
    const models = {
      Base: model(
        { _id: objectId(), kind: string() },
        {
          storage: stored,
          discriminator: { field: 'kind' },
          variants: { a: crossRef('A'), b: crossRef('B') },
        },
      ),
      A: model({ own: string() }, { storage: stored, base: crossRef('Base') }),
      B: model({}, { storage: stored, base: crossRef('Base') }),
    };
    expect(unmappedOf(models, { Base: { shared: legacy }, A: { legacy } })).toEqual({
      Base: ['shared'],
      A: ['legacy'],
      B: [],
    });
  });

  describe('of root models that share a collection', () => {
    const Other = model({ _id: objectId(), other: string() }, { storage: stored });
    const Wider = model(
      { _id: objectId(), title: string(), legacy: scalarField('mongo/int32@1', true) },
      { storage: stored },
    );

    it('are found for the model that has them', () => {
      expect(unmappedOf({ Item, Other }, { Item: { legacy } })).toEqual({
        Item: ['legacy'],
        Other: [],
      });
    });

    it('are found when another model maps them and stores the same documents', () => {
      expect(unmappedOf({ Item, Wider }, { Item: { legacy } })).toEqual({
        Item: ['legacy'],
        Wider: [],
      });
    });

    it('are none for a model whose own entry is there, beside one that holds more', () => {
      expect(unmappedOf({ Item, Wider }, {})).toEqual({ Item: [], Wider: [] });
    });

    const Twin = model({ _id: objectId(), title: string() }, { storage: stored });

    it('count for both models that declare the same documents, when one of them has them', () => {
      expect(unmappedOf({ Item, Twin }, { Item: { legacy } })).toEqual({
        Item: ['legacy'],
        Twin: ['legacy'],
      });
    });

    it('count beside a third model that maps them', () => {
      expect(unmappedOf({ Item, Twin, Wider }, { Item: { legacy } })).toEqual({
        Item: ['legacy'],
        Twin: ['legacy'],
        Wider: [],
      });
    });

    it('are found when the entry with exactly the fields of the model is of another model', () => {
      const Bare = model({ _id: objectId() }, { storage: stored });
      const title = {
        nullable: false,
        type: { kind: 'scalar', codecId: 'mongo/string@1' },
      } as const;
      expect(unmappedOf({ Item, Bare }, { Item: { legacy }, Bare: { title } })).toEqual({
        Item: ['legacy'],
        Bare: ['title', 'legacy'],
      });
    });

    it('count for each model an entry can belong to', () => {
      expect(unmappedOf({ Item, Twin }, { Item: { legacy }, Twin: { older: legacy } })).toEqual({
        Item: ['legacy', 'older'],
        Twin: ['legacy', 'older'],
      });
    });
  });

  it('are accepted by the validator of the collection', () => {
    const validators = deriveCollectionValidators({
      models: { Item },
      lookups: mongoTypeLookups,
      storage: { namespaces: {} },
      valueSets: {},
      controlPolicies: { collections: {}, defaultControlPolicy: undefined },
      unmappedFields: { Item: { legacy } },
    });
    expect(validators['items']?.jsonSchema).toEqual({
      bsonType: 'object',
      additionalProperties: false,
      required: ['_id', 'title'],
      properties: {
        _id: { bsonType: 'objectId' },
        title: { bsonType: 'string' },
        legacy: { bsonType: ['null', 'int'] },
      },
    });
  });
});
