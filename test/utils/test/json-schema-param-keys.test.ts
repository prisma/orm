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

  it('lists every key of a union schema, required only when every member requires it', () => {
    const union = type({ length: 'number', label: 'string' }).or({
      precision: 'number',
      label: 'string',
    });
    expect(jsonSchemaParamKeys(union)).toEqual({
      length: 'optional',
      precision: 'optional',
      label: 'required',
    });
  });

  it('makes a key of a union schema optional when any member makes it optional', () => {
    const union = type({ length: 'number' }).or({ 'length?': 'string' });
    expect(jsonSchemaParamKeys(union)).toEqual({ length: 'optional' });
  });

  it('is undefined for a union schema with a member that is not an object', () => {
    const union = type({ length: 'number' }).or('string');
    expect(jsonSchemaParamKeys(union)).toBeUndefined();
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
