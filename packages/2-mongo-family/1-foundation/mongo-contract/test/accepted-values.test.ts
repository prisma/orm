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
const mixed = mongoDataType('demo/mixed', {
  read: (json) => json,
  bsonTypes: ['string'],
  accepts: [
    { bsonType: 'int', minimum: 0 },
    { bsonType: 'bool' },
    { bsonType: 'long', minimum: 0 },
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
  [
    descriptor('demo/ticks@1', 'demo/ticks'),
    descriptor('demo/mixed@1', 'demo/mixed'),
    descriptor('demo/loose@1', 'demo/loose'),
  ].map((each) => [each.codecId, each]),
);
const lookups: TypeLookups = {
  codecLookup: { descriptorFor: (id: string) => descriptors.get(id) },
  dataTypeLookup: createDataTypeLookup([ticks, mixed, loose]),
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

const MIXED = {
  bsonType: ['string', 'int', 'long', 'bool'],
  anyOf: [{ bsonType: 'string' }, { bsonType: ['int', 'long'], minimum: 0 }, { bsonType: 'bool' }],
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
            mixed: scalarField('demo/mixed@1'),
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
      mixed: MIXED,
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
      propertyValuesOf(MIXED),
      propertyValuesOf({ bsonType: ['null', 'int'] }),
      propertyValuesOf({}),
    ]).toEqual([
      { written: ['long'], accepted },
      { written: ['null', 'long'], accepted },
      {
        written: ['string'],
        accepted: [
          { bsonType: 'int', minimum: 0 },
          { bsonType: 'long', minimum: 0 },
          { bsonType: 'bool' },
        ],
      },
      { written: ['null', 'int'], accepted: [] },
      { written: [], accepted: [] },
    ]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['has no bsonType beside it', { anyOf: TICKS.anyOf }],
    [
      'has the types beside it in another order',
      { ...TICKS, bsonType: ['int', 'long', 'double', 'decimal'] },
    ],
    ['has one more type beside it', { ...TICKS, bsonType: [...TICKS.bsonType, 'string'] }],
    ['has one type less beside it', { ...TICKS, bsonType: ['long', 'int', 'double'] }],
    [
      'has an alias beside it',
      { bsonType: 'number', anyOf: [{ bsonType: 'int' }, { bsonType: 'long' }] },
    ],
    [
      'names null after the first branch',
      { bsonType: ['string', 'null'], anyOf: [{ bsonType: 'string' }, { bsonType: 'null' }] },
    ],
    [
      'has a condition in the first branch',
      {
        bsonType: ['int', 'string'],
        anyOf: [{ bsonType: 'int', minimum: 0 }, { bsonType: 'string' }],
      },
    ],
    [
      'describes an object',
      { bsonType: ['object'], anyOf: [{ bsonType: 'object', properties: {} }] },
    ],
    [
      'has a keyword that no data type gives',
      {
        bsonType: ['int', 'string'],
        anyOf: [{ bsonType: 'int' }, { bsonType: 'string', pattern: 'x' }],
      },
    ],
    [
      'asks for another multiple than 1',
      {
        bsonType: ['int', 'long'],
        anyOf: [{ bsonType: 'int' }, { bsonType: 'long', multipleOf: 5 }],
      },
    ],
    ['has a title beside it', { ...TICKS, title: 'hand-written' }],
    ['has a branch that is no schema', { ...TICKS, anyOf: [...TICKS.anyOf, 'int'] }],
    ['is empty', { bsonType: [], anyOf: [] }],
  ])('reads no values from an anyOf that %s', (_title, schema) => {
    expect(propertyValuesOf(schema)).toBeUndefined();
  });
});

describe('mongoDataType', () => {
  it('copies the accepted values, as it does the written types', () => {
    const accepts = [{ bsonType: 'int' }];
    const type = mongoDataType('demo/copied', {
      read: (json) => json,
      bsonTypes: ['long'],
      accepts,
    });
    accepts.push({ bsonType: 'string' });
    expect(type.mongo.accepts).toEqual([{ bsonType: 'int' }]);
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
      'null',
      { bsonTypes: ['long'], accepts: [{ bsonType: 'int' }, { bsonType: 'null' }] },
      '"null" is not for a data type to accept, because each field says whether its value may be null. Leave it out of "accepts", and make the field optional.',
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
      'the alias number among the written types',
      { bsonTypes: ['number'], accepts: [{ bsonType: 'string' }] },
      'its "bsonTypes" has "number", which stands for several BSON types. Write there those of "int", "long", "double" and "decimal" that the codec writes.',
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
