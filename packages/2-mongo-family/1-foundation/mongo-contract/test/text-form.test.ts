import {
  type AnyCodecDescriptor,
  createDataTypeLookup,
  dataTypeId,
  type TypeLookups,
} from '@internal/framework-components/codec';
import { describe, expect, it } from 'vitest';
import { deriveCollectionValidators } from '../src/derive-collection-validators';
import { type MongoDataTypeFacts, mongoDataType } from '../src/mongo-data-type';
import { propertyValuesOf } from '../src/validator-shapes';
import { model, storageWithValueObjects } from './collection-validator-helpers';
import {
  arrayEnumField,
  arrayField,
  enumField,
  scalarField,
  voField,
} from './derive-json-schema-helpers';

const PATTERN = '^[A-Z]{3}$(?!\\n)';
const TEXT_FORM = { pattern: PATTERN, example: 'PRG' };
const airport = mongoDataType('demo/airport', {
  read: (json) => json,
  bsonTypes: ['string'],
  textForm: TEXT_FORM,
});
const descriptor: AnyCodecDescriptor = {
  codecId: 'demo/airport@1',
  dataType: dataTypeId('demo/airport'),
  traits: ['equality'],
  paramsSchema: undefined,
  isParameterized: false,
  factory: () => () => {
    throw new Error('no value is converted here');
  },
};
const lookups: TypeLookups = {
  codecLookup: { descriptorFor: (id) => (id === descriptor.codecId ? descriptor : undefined) },
  dataTypeLookup: createDataTypeLookup([airport]),
};

const AIRPORT = { bsonType: 'string', pattern: PATTERN };
const AIRPORT_OR_NULL = { bsonType: ['null', 'string'], pattern: PATTERN };

function propertiesOf(
  fields: Parameters<typeof model>[0],
  valueSets: Record<string, { readonly values: readonly string[] }> = {},
): unknown {
  return deriveCollectionValidators({
    models: { Item: model(fields, { storage: { collection: 'items' } }) },
    lookups,
    storage: storageWithValueObjects({ Leg: { fields: { from: scalarField('demo/airport@1') } } }),
    valueSets,
    controlPolicies: { collections: {}, defaultControlPolicy: undefined },
  })['items']?.jsonSchema['properties'];
}

describe('the validator of a data type that declares the form of its text', () => {
  it('has the pattern directly beside the type, wherever the field is', () => {
    expect(
      propertiesOf({
        one: scalarField('demo/airport@1'),
        maybe: scalarField('demo/airport@1', true),
        list: arrayField('demo/airport@1'),
        gaps: arrayField('demo/airport@1', true, true),
        leg: voField('Leg'),
      }),
    ).toEqual({
      _id: { bsonType: 'objectId' },
      one: AIRPORT,
      maybe: AIRPORT_OR_NULL,
      list: { bsonType: 'array', items: AIRPORT },
      gaps: { bsonType: ['null', 'array'], items: AIRPORT_OR_NULL },
      leg: {
        bsonType: 'object',
        properties: { from: AIRPORT },
        required: ['from'],
        additionalProperties: false,
      },
    });
  });

  it('lists the members of an enum in place of the pattern', () => {
    const one = enumField('demo/airport@1', 'Hub');
    const list = arrayEnumField('demo/airport@1', 'Hub');

    expect({
      written: propertiesOf({ one, list }, { Hub: { values: ['PRG'] } }),
      notWritten: propertiesOf({ one, list }),
    }).toEqual({
      written: {
        _id: { bsonType: 'objectId' },
        one: { bsonType: 'string', enum: ['PRG'] },
        list: { bsonType: 'array', items: { bsonType: 'string', enum: ['PRG'] } },
      },
      notWritten: {
        _id: { bsonType: 'objectId' },
        one: AIRPORT,
        list: { bsonType: 'array', items: AIRPORT },
      },
    });
  });

  it('gives a field the same type as one without a pattern', () => {
    expect([propertyValuesOf(AIRPORT), propertyValuesOf(AIRPORT_OR_NULL)]).toEqual([
      { written: ['string'], accepted: [] },
      { written: ['null', 'string'], accepted: [] },
    ]);
  });
});

describe('mongoDataType, the form of a text', () => {
  it('copies the form', () => {
    const textForm = { ...TEXT_FORM };
    const type = mongoDataType('demo/copied', {
      read: (json) => json,
      bsonTypes: ['string'],
      textForm,
    });
    textForm.example = 'changed';
    expect(type.mongo.textForm).toEqual(TEXT_FORM);
  });

  it.each([
    ['only the start of the text', '^https://', 'https://prisma.io'],
    ['a dollar sign at the end', '^[0-9]+\\$', '5$'],
  ])('may ask for %s', (_case, pattern, example) => {
    const type = mongoDataType('demo/open', {
      read: (json) => json,
      bsonTypes: ['string'],
      textForm: { pattern, example },
    });
    expect(type.mongo.textForm).toEqual({ pattern, example });
  });

  it.each<[string, Pick<MongoDataTypeFacts, 'bsonTypes' | 'accepts' | 'textForm'>, string]>([
    [
      'a type that is not stored as a string',
      { bsonTypes: ['int'], textForm: TEXT_FORM },
      'its "bsonTypes" has to be exactly ["string"], because a pattern says nothing about a value of another type. Leave out "textForm", or store the value as a string.',
    ],
    [
      'a type that is stored as more than a string',
      { bsonTypes: ['string', 'int'], textForm: TEXT_FORM },
      'its "bsonTypes" has to be exactly ["string"], because a pattern says nothing about a value of another type. Leave out "textForm", or store the value as a string.',
    ],
    [
      'a type that stores any value',
      { bsonTypes: [], textForm: TEXT_FORM },
      'its "bsonTypes" has to be exactly ["string"], because a pattern says nothing about a value of another type. Leave out "textForm", or store the value as a string.',
    ],
    [
      'a type that accepts other values',
      { bsonTypes: ['string'], accepts: [{ bsonType: 'int' }], textForm: TEXT_FORM },
      'it declares "accepts" too, and a validator can\'t say both. Leave one of them out.',
    ],
    [
      'an expression that does not compile',
      { bsonTypes: ['string'], textForm: { pattern: '^[A-Z', example: 'PRG' } },
      'its "pattern" is not a regular expression that JavaScript can read with the flag "u". Correct it, and try it on a MongoDB server too.',
    ],
    [
      'an escape that only MongoDB knows',
      { bsonTypes: ['string'], textForm: { pattern: '\\A[A-Z]{3}\\z', example: 'PRG' } },
      'its "pattern" is not a regular expression that JavaScript can read with the flag "u". Correct it, and try it on a MongoDB server too.',
    ],
    [
      'a pattern that lets in text before the value',
      { bsonTypes: ['string'], textForm: { pattern: '[A-Z]{3}$(?!\\n)', example: 'PRG' } },
      'its "pattern" doesn\'t begin with "^", so a field would accept other text before the value. Write "^" at its start.',
    ],
    [
      'a pattern that lets in a final line break',
      { bsonTypes: ['string'], textForm: { pattern: '^[A-Z]{3}$', example: 'PRG' } },
      'its "pattern" ends in "$", which in MongoDB also matches before a final line break. Write "$(?!\\\\n)" at its end, as in a string literal.',
    ],
    [
      'a pattern that ends in a backslash and a bare $',
      { bsonTypes: ['string'], textForm: { pattern: '^[A-Z]{3}\\\\$', example: 'PRG\\' } },
      'its "pattern" ends in "$", which in MongoDB also matches before a final line break. Write "$(?!\\\\n)" at its end, as in a string literal.',
    ],
    [
      'an example in another form',
      { bsonTypes: ['string'], textForm: { pattern: PATTERN, example: 'prg' } },
      'its "example" "prg" doesn\'t match its "pattern". If the codec stores such a text, correct the "pattern". Otherwise, give as "example" a text that the codec stores.',
    ],
  ])('is refused for %s', (_case, facts, problem) => {
    expect(() => mongoDataType('demo/wrong', { read: (json) => json, ...facts })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DATA_TYPE_TEXT_FORM_INVALID',
        message: `Data type "demo/wrong" declares "textForm" wrongly: ${problem}`,
      }),
    );
  });
});
