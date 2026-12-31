import { describe, expect, it } from 'vitest';
import { parseValidator, propertyBsonTypesOf } from '../src/validator-shapes';

const user = {
  bsonType: 'object',
  required: ['_id', 'email'],
  properties: { _id: { bsonType: 'objectId' }, email: { bsonType: 'string' } },
  additionalProperties: false,
};
const task = {
  bsonType: 'object',
  required: ['_id', 'type'],
  properties: { _id: { bsonType: 'objectId' }, type: { bsonType: 'string' } },
  oneOf: [
    {
      required: ['severity', 'type'],
      properties: { type: { enum: ['bug'] }, severity: { bsonType: 'int' } },
      additionalProperties: false,
    },
  ],
};

describe('parseValidator, root models', () => {
  it('reads no shapes without a validator', () => {
    expect(parseValidator(undefined)).toEqual({ rootShapes: [], documentShapes: [] });
  });

  it('reads one root model with its variants', () => {
    expect(parseValidator(task).rootShapes).toEqual([
      {
        properties: task.properties,
        required: ['_id', 'type'],
        closed: false,
        variants: [
          {
            properties: { type: { enum: ['bug'] }, severity: { bsonType: 'int' } },
            required: ['severity', 'type'],
            closed: true,
          },
        ],
      },
    ]);
  });

  it('reads one root model per anyOf branch', () => {
    expect(parseValidator({ bsonType: 'object', anyOf: [task, user] }).rootShapes).toEqual([
      expect.objectContaining({ required: ['_id', 'type'] }),
      { properties: user.properties, required: ['_id', 'email'], closed: true, variants: [] },
    ]);
  });
});

describe('parseValidator, kinds of document', () => {
  it('reads each root model, or each of its variants with the root fields, in the order of the validator', () => {
    const jsonSchema = { bsonType: 'object', anyOf: [user, task] };
    const { rootShapes, documentShapes } = parseValidator(jsonSchema);
    const [userRoot, taskRoot] = rootShapes;
    expect(documentShapes).toEqual([
      {
        root: userRoot,
        discriminator: undefined,
        required: ['_id', 'email'],
        properties: user.properties,
        closed: true,
      },
      {
        root: taskRoot,
        discriminator: { field: 'type', value: 'bug' },
        required: ['_id', 'type', 'severity'],
        properties: {
          _id: { bsonType: 'objectId' },
          type: { enum: ['bug'] },
          severity: { bsonType: 'int' },
        },
        closed: true,
      },
    ]);
  });

  it('gives a variant with no single-valued field no discriminator', () => {
    const unnamed = { ...task, oneOf: [{ required: [], properties: {} }] };
    expect(
      parseValidator(unnamed).documentShapes.map(({ discriminator }) => discriminator),
    ).toEqual([undefined]);
  });
});

describe('parseValidator, a base field with a one-value enum', () => {
  it('reads the discriminator as the property that is only an enum, not a field typed by a one-value enum', () => {
    const region = { bsonType: 'string', enum: ['EU'] };
    const withRegion = {
      bsonType: 'object',
      required: ['_id', 'type', 'region'],
      properties: { _id: { bsonType: 'objectId' }, type: { bsonType: 'string' }, region },
      oneOf: ['bug', 'feature'].map((value) => ({
        required: ['type'],
        properties: { region, type: { enum: [value] } },
        additionalProperties: false,
      })),
    };

    expect(
      parseValidator(withRegion).documentShapes.map(({ discriminator }) => discriminator),
    ).toEqual([
      { field: 'type', value: 'bug' },
      { field: 'type', value: 'feature' },
    ]);
  });
});

describe('propertyBsonTypesOf', () => {
  it('reads one type, a list of types, and number as every numeric type', () => {
    expect([
      propertyBsonTypesOf({ bsonType: 'string' }),
      propertyBsonTypesOf({ bsonType: ['null', 'int'] }),
      propertyBsonTypesOf({ bsonType: 'number' }),
      propertyBsonTypesOf({}),
      propertyBsonTypesOf(undefined),
    ]).toEqual([['string'], ['null', 'int'], ['int', 'long', 'double', 'decimal'], [], []]);
  });
});
