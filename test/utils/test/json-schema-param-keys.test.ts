import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { jsonSchemaParamKeys } from '../src/json-schema-param-keys';

describe('jsonSchemaParamKeys', () => {
  it('lists each key of an object schema, required unless the schema makes it optional', () => {
    expect(jsonSchemaParamKeys(type({ precision: 'number', 'scale?': 'number' }))).toEqual({
      precision: 'required',
      scale: 'optional',
    });
  });

  it('reads a narrowed schema as the object it narrows', () => {
    const narrowed = type({ 'length?': 'number' }).narrow((params) => params.length !== 0);
    expect(jsonSchemaParamKeys(narrowed)).toEqual({ length: 'optional' });
  });

  it('is undefined for a schema that offers no JSON Schema', () => {
    const schema = {
      '~standard': { version: 1, vendor: 'x', validate: (value: unknown) => ({ value }) },
    };
    expect(jsonSchemaParamKeys(schema)).toBeUndefined();
  });

  it('is undefined for a schema whose JSON Schema cannot be built', () => {
    const schema = {
      '~standard': {
        version: 1,
        vendor: 'x',
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          input: () => {
            throw new Error('no JSON Schema');
          },
        },
      },
    };
    expect(jsonSchemaParamKeys(schema)).toBeUndefined();
  });
});
