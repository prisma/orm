import {
  type AnyCodecDescriptor,
  createDataTypeLookup,
  dataTypeId,
  type TypeLookups,
} from '@internal/framework-components/codec';
import { describe, expect, it } from 'vitest';
import { deriveCollectionValidators } from '../src/derive-collection-validators';
import { documentIdBsonTypesOf } from '../src/document-id-refusal';
import { type MongoDataTypeFacts, mongoDataType } from '../src/mongo-data-type';
import { propertyValuesOf } from '../src/validator-shapes';
import { model, storageWithValueObjects } from './collection-validator-helpers';
import { arrayField, scalarField } from './derive-json-schema-helpers';

const ticks = mongoDataType('demo/ticks', {
  read: (json) => json,
  bsonTypes: ['long'],
  accepts: [
    { bsonType: 'int' },
    { bsonType: 'double', whole: true, minimum: -100, maximum: 100 },
    { bsonType: 'decimal', whole: true, minimum: -100, maximum: 100 },
  ],
});
const loose = mongoDataType('demo/loose', {
  read: (json) => json,
  bsonTypes: ['string'],
  accepts: [{ bsonType: 'array' }],
});

function descriptor(codecId: string, dataType: string): AnyCodecDescriptor {
  return {
    codecId,
    dataType: dataTypeId(dataType),
    traits: ['equality'],
    paramsSchema: undefined,
    isParameterized: false,
    factory: () => () => {
      throw new Error('no value is converted here');
    },
  };
}

const descriptors = new Map(
  [descriptor('demo/ticks@1', 'demo/ticks'), descriptor('demo/loose@1', 'demo/loose')].map(
    (each) => [each.codecId, each],
  ),
);
const lookups: TypeLookups = {
  codecLookup: { descriptorFor: (id: string) => descriptors.get(id) },
  dataTypeLookup: createDataTypeLookup([ticks, loose]),
};

const CONDITION = { multipleOf: 1, minimum: -100, maximum: 100 };
const TICKS = {
  bsonType: ['long', 'int', 'double', 'decimal'],
  anyOf: [
    { bsonType: 'long' },
    { bsonType: 'int' },
    { bsonType: ['double', 'decimal'], ...CONDITION },
  ],
};
const TICKS_OR_NULL = {
  bsonType: ['null', 'long', 'int', 'double', 'decimal'],
  anyOf: [
    { bsonType: ['null', 'long'] },
    { bsonType: 'int' },
    { bsonType: ['double', 'decimal'], ...CONDITION },
  ],
};

describe('the validator of a data type that accepts other BSON types', () => {
  it('names the written type in the first branch, and each accepted type with its condition', () => {
    const validators = deriveCollectionValidators({
      models: {
        Item: model(
          {
            one: scalarField('demo/ticks@1'),
            maybe: scalarField('demo/ticks@1', true),
            list: arrayField('demo/ticks@1'),
            gaps: arrayField('demo/ticks@1', true, true),
          },
          { storage: { collection: 'items' } },
        ),
      },
      lookups,
      storage: storageWithValueObjects({}),
      valueSets: {},
      controlPolicies: { collections: {}, defaultControlPolicy: undefined },
    });
    expect(validators['items']?.jsonSchema['properties']).toEqual({
      _id: { bsonType: 'objectId' },
      one: TICKS,
      maybe: TICKS_OR_NULL,
      list: { bsonType: 'array', items: TICKS },
      gaps: { bsonType: ['null', 'array'], items: TICKS_OR_NULL },
    });
  });

  it('puts the accepted types among those an _id can hold', () => {
    expect([
      documentIdBsonTypesOf(scalarField('demo/ticks@1'), lookups),
      documentIdBsonTypesOf(scalarField('demo/loose@1'), lookups),
      documentIdBsonTypesOf(arrayField('demo/ticks@1'), lookups),
    ]).toEqual([['long', 'int', 'double', 'decimal'], ['string', 'array'], ['array']]);
  });
});

describe('propertyValuesOf', () => {
  it('reads the written type from the first branch, and the rest as accepted', () => {
    const condition = { whole: true, minimum: -100, maximum: 100 };
    const accepted = [
      { bsonType: 'int' },
      { bsonType: 'double', ...condition },
      { bsonType: 'decimal', ...condition },
    ];
    expect([
      propertyValuesOf(TICKS),
      propertyValuesOf({ ...TICKS_OR_NULL, enum: [5, null] }),
      propertyValuesOf({ bsonType: ['null', 'int'] }),
      propertyValuesOf({}),
    ]).toEqual([
      { written: ['long'], accepted },
      { written: ['null', 'long'], accepted },
      { written: ['null', 'int'], accepted: [] },
      { written: [], accepted: [] },
    ]);
  });

  it('reads no values from an anyOf that no data type gives', () => {
    expect(
      [
        { anyOf: [{ bsonType: 'int', minimum: 0 }, { bsonType: 'string' }] },
        { anyOf: [{ bsonType: 'object', properties: {} }] },
        { anyOf: [{ bsonType: 'int' }, { bsonType: 'string', pattern: 'x' }] },
        { title: 'hand-written', anyOf: [{ bsonType: 'int' }, { bsonType: 'long' }] },
        { anyOf: [] },
      ].map(propertyValuesOf),
    ).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe('mongoDataType, a declaration of accepted values that cannot work', () => {
  it.each<[string, Pick<MongoDataTypeFacts, 'bsonTypes' | 'accepts'>, string]>([
    [
      'no written type',
      { bsonTypes: [], accepts: [{ bsonType: 'int' }] },
      'its "bsonTypes" is empty, so a field accepts any value already. Leave out "accepts", or name in "bsonTypes" the BSON types that the codec writes.',
    ],
    [
      'a written type again',
      { bsonTypes: ['long'], accepts: [{ bsonType: 'long', maximum: 5 }] },
      '"long" is in "bsonTypes" too, so a field accepts every value of it already. Leave it out of "accepts".',
    ],
    [
      'a type twice',
      { bsonTypes: ['long'], accepts: [{ bsonType: 'int' }, { bsonType: 'int' }] },
      '"int" is there twice. Write one entry for each BSON type.',
    ],
    [
      'the alias number',
      { bsonTypes: ['string'], accepts: [{ bsonType: 'number' }] },
      '"number" stands for several BSON types. Write one entry for each of "int", "long", "double" and "decimal" that applies.',
    ],
    [
      'a range on a string',
      { bsonTypes: ['long'], accepts: [{ bsonType: 'string', minimum: 0 }] },
      '"string" is not a number type, and "minimum", "maximum" and "whole" apply only to numbers. Leave them out.',
    ],
    [
      'a range with no number in it',
      { bsonTypes: ['long'], accepts: [{ bsonType: 'int', minimum: 2, maximum: 1 }] },
      'the "minimum" of "int" is above its "maximum", so no value fits. Write the smaller number as "minimum".',
    ],
  ])('refuses %s', (_case, facts, problem) => {
    expect(() => mongoDataType('demo/wrong', { read: (json) => json, ...facts })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DATA_TYPE_ACCEPTS_INVALID',
        message: `Data type "demo/wrong" declares "accepts" wrongly: ${problem}`,
      }),
    );
  });
});
