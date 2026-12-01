import type { StandardSchemaV1 } from '@standard-schema/spec';
import { type } from 'arktype';
import { type as typeOfSecondCopy } from 'arktype-second-copy';
import { describe, expect, it } from 'vitest';
import {
  assertDataTypeParams,
  createDataTypeLookup,
  type DataTypeParamKeysOf,
  type DataTypeSpec,
  dataType,
  dataTypeId,
  dataTypeParams,
  dataTypeParamsProblem,
  requiredParamKeys,
} from '../src/shared/data-type';

describe('dataTypeId', () => {
  it.each(['pg/int8', 'sqlite/integer', 'postgis/geometry', 'pg/text-array', 'arktype/json'])(
    'reads %s as a data type id',
    (id) => {
      expect(dataTypeId(id)).toBe(id);
    },
  );

  it.each([
    ['a version, which names a codec rather than a type', 'pg/int8@1'],
    ['no owner', 'int8'],
    ['an empty name', 'pg/'],
    ['an empty owner', '/int8'],
    ['a second slash', 'pg/int8/x'],
    ['an upper-case letter', 'Pg/Int8'],
    ['nothing at all', ''],
    ['a space', 'pg/int 8'],
  ])('refuses %s', (_why, id) => {
    expect(() => dataTypeId(id)).toThrow(/is not a data type id/i);
  });
});

describe('dataType', () => {
  it('declares a type that casts from nothing', () => {
    const type = dataType('pg/int2', { read: (json) => json });
    expect(type).toEqual({
      id: 'pg/int2',
      casts: {},
      fromContract: expect.any(Function),
      toContract: expect.any(Function),
      valueFrom: expect.any(Function),
    });
  });

  it('validates its id', () => {
    expect(() => dataType('pg/int2@1', { read: (json) => json })).toThrow();
  });

  it('keeps each cast under the id of the type it casts from', () => {
    const int2 = dataType('pg/int2', { read: (json) => json });
    const int8 = dataType('pg/int8', {
      read: (json) => json,
      casts: { [int2.id]: (value) => String(value) },
    });
    expect(int8.casts[int2.id]?.(42)).toBe('42');
  });

  it('validates the id of every type it casts from', () => {
    expect(() =>
      dataType('pg/int8', { read: (json) => json, casts: { 'pg/int2@1': (value) => value } }),
    ).toThrow();
  });

  it('keeps a list cast and the types its elements may be', () => {
    const int2 = dataType('pg/int2', { read: (json) => json });
    const vector = dataType('pgvector/vector', {
      read: (json) => json,
      listCast: { of: [int2.id], cast: (elements) => [...elements] },
    });
    expect(vector.listCast?.of).toEqual(['pg/int2']);
    expect(vector.listCast?.cast([1, 2])).toEqual([1, 2]);
  });

  it('validates the id of every type a list cast takes elements of', () => {
    expect(() =>
      dataType('pgvector/vector', {
        read: (json) => json,
        listCast: { of: [dataTypeId('pg/int2'), 'nonsense'], cast: (elements) => [...elements] },
      }),
    ).toThrow();
  });

  it('carries the parameter schema and parameter keys it is declared with', () => {
    const params = type({ 'length?': 'number.integer > 0' });
    const varchar = dataType('pg/varchar', {
      read: (json) => json,
      params,
      paramKeys: { length: 'optional' },
    });
    expect({ params: varchar.params, paramKeys: varchar.paramKeys }).toEqual({
      params,
      paramKeys: { length: 'optional' },
    });
  });

  it('has no parameter schema or parameter keys unless they are declared', () => {
    const text = dataType('pg/text', { read: (json) => json });
    expect(text).not.toHaveProperty('params');
    expect(text).not.toHaveProperty('paramKeys');
  });

  it('refuses a parameter schema without parameter keys', () => {
    expect(() =>
      // @ts-expect-error a data type with a parameter schema declares its parameter keys
      dataType('t/char', { read: (json) => json, params: type({ 'length?': 'number' }) }),
    ).toThrow('Data type t/char declares params without paramKeys');
  });

  it('refuses parameter keys without a parameter schema', () => {
    expect(() =>
      // @ts-expect-error parameter keys describe a parameter schema, so they come with one
      dataType('t/char', { read: (json) => json, paramKeys: { length: 'optional' } }),
    ).toThrow('Data type t/char declares paramKeys without params');
  });

  it('refuses a parameter key that is neither required nor optional', () => {
    expect(() =>
      dataType('t/char', {
        read: (json) => json,
        params: type({ 'length?': 'number' }),
        // @ts-expect-error a parameter is required or optional
        paramKeys: { length: 'sometimes' },
      }),
    ).toThrow('Data type t/char declares the parameter "length" as "sometimes"');
  });

  it('refuses a parameter schema that is not a Standard Schema', () => {
    const declaration: unknown = {
      read: (json: unknown) => json,
      params: { length: 'number' },
      paramKeys: { length: 'optional' },
    };
    expect(() => dataType('t/char', declaration as DataTypeSpec)).toThrow(
      'Data type t/char declares params that are not a Standard Schema',
    );
  });

  it('refuses parameter keys that are not an object of keys', () => {
    const declaration: unknown = {
      read: (json: unknown) => json,
      params: type({ 'length?': 'number' }),
      paramKeys: null,
    };
    expect(() => dataType('t/char', declaration as DataTypeSpec)).toThrow(
      'Data type t/char declares paramKeys that are not an object of parameter keys',
    );
  });

  it('types the parameter keys from the parameter schema', () => {
    dataType('t/numeric', {
      read: (json) => json,
      params: type({ precision: 'number', 'scale?': 'number' }),
      // @ts-expect-error precision is required by the schema
      paramKeys: { precision: 'optional', scale: 'optional' },
    });
    dataType('t/numeric', {
      read: (json) => json,
      params: type({ precision: 'number', 'scale?': 'number' }),
      // @ts-expect-error every parameter of the schema is declared
      paramKeys: { precision: 'required' },
    });
    const numericParams = type({ precision: 'number', 'scale?': 'number' });
    const extraKey = {
      precision: 'required',
      scale: 'optional',
      // @ts-expect-error a named constant declares only the parameters of the schema
      extra: 'optional',
    } as const satisfies DataTypeParamKeysOf<typeof numericParams.infer>;
    expect(extraKey).toBeDefined();
  });

  it('normalizes only parameters its schema accepts, and keeps refused ones as given', () => {
    const normalized: unknown[] = [];
    const char = dataType('t/char', {
      read: (json) => json,
      params: type({ 'length?': 'number.integer > 0' }),
      paramKeys: { length: 'optional' },
      normalize: (params) => {
        normalized.push(params);
        return { length: Math.max(params.length ?? 1, 1) };
      },
    });
    expect({
      accepted: char.valueFrom('a', {}).params,
      refused: char.valueFrom('a', { length: 'x' }).params,
      refusedFromContract: char.fromContract('a', { length: 'x' }).params,
      normalized,
    }).toEqual({
      accepted: { length: 1 },
      refused: { length: 'x' },
      refusedFromContract: { length: 'x' },
      normalized: [{}],
    });
  });
});

describe('createDataTypeLookup', () => {
  const int2 = dataType('pg/int2', { read: (json) => json });
  const int8 = dataType('pg/int8', {
    read: (json) => json,
    casts: { [int2.id]: (value) => String(value) },
  });
  const lookup = createDataTypeLookup([int2, int8]);

  it('finds a type by id', () => {
    expect(lookup.get(int8.id)).toBe(int8);
  });

  it('has no type it was not given', () => {
    expect(lookup.get(dataTypeId('pg/int4'))).toBeUndefined();
    expect(lookup.has(dataTypeId('pg/int4'))).toBe(false);
  });

  it('says which ids it holds', () => {
    expect(lookup.has(int2.id)).toBe(true);
  });
});

describe('requiredParamKeys', () => {
  it('lists the parameters a data type declares as required', () => {
    const vector = dataType('t/vector', {
      read: (json) => json,
      params: type({ length: 'number', 'scale?': 'number' }),
      paramKeys: { length: 'required', scale: 'optional' },
    });
    expect(requiredParamKeys(vector)).toEqual(['length']);
  });

  it('is empty for a data type whose parameters are optional', () => {
    expect(
      requiredParamKeys(
        dataType('t/char', {
          read: (json) => json,
          params: type({ 'length?': 'number' }),
          paramKeys: { length: 'optional' },
        }),
      ),
    ).toEqual([]);
  });

  it('is empty for a data type without parameters', () => {
    expect(requiredParamKeys(dataType('t/text', { read: (json) => json }))).toEqual([]);
  });
});

describe('dataTypeParams', () => {
  const numeric = dataType('t/numeric', {
    read: (json) => json,
    params: type({ 'precision?': 'number', 'scale?': 'number' }),
    paramKeys: { precision: 'optional', scale: 'optional' },
  });

  it('keeps the parameters the data type declares and drops the keys a codec keeps', () => {
    expect(dataTypeParams(numeric, { precision: 10, expression: 'x' })).toEqual({ precision: 10 });
  });

  it('is empty for a data type without parameters, and for type parameters that are not an object', () => {
    expect({
      none: dataTypeParams(dataType('t/text', { read: (json) => json }), { length: 3 }),
      notAnObject: dataTypeParams(numeric, 'precision'),
    }).toEqual({ none: {}, notAnObject: {} });
  });
});

describe('assertDataTypeParams', () => {
  const vector = dataType('demo/vector', {
    params: type({ 'length?': 'number.integer >= 1' }),
    paramKeys: { length: 'optional' },
    read: (json) => json,
  });

  it('accepts parameters the data type allows, and any parameters for a type without a schema', () => {
    expect(() => assertDataTypeParams(vector, { length: 3 })).not.toThrow();
    expect(() =>
      assertDataTypeParams(dataType('demo/plain', { read: (json) => json }), { length: 0 }),
    ).not.toThrow();
  });

  it.each([0, -1, 2.5])(
    'refuses a length of %s, naming the data type and the parameter',
    (length) => {
      expect(() => assertDataTypeParams(vector, { length })).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.TYPE_PARAMS_INVALID',
          message: expect.stringMatching(/^demo\/vector: /),
          meta: { dataType: 'demo/vector', parameters: ['length'] },
        }),
      );
    },
  );

  it('adds the facts the caller gives to the error', () => {
    expect(() => assertDataTypeParams(vector, { length: 0 }, { fieldName: 'embedding' })).toThrow(
      expect.objectContaining({
        meta: { dataType: 'demo/vector', parameters: ['length'], fieldName: 'embedding' },
      }),
    );
  });
});

describe('dataTypeParamsProblem', () => {
  const vector = dataType('demo/vector', {
    params: type({ 'length?': 'number.integer >= 1' }),
    paramKeys: { length: 'optional' },
    read: (json) => json,
  });

  it('describes what is wrong with the parameters, or nothing when the type accepts them', () => {
    expect(dataTypeParamsProblem(vector, { length: 3 })).toBeUndefined();
    expect(dataTypeParamsProblem(vector, { length: 0 })).toEqual({
      dataType: 'demo/vector',
      message: expect.stringMatching(/^demo\/vector: /),
      parameters: ['length'],
    });
  });

  it('joins the messages of every issue and names each refused parameter once', () => {
    const numeric = dataType('demo/numeric', {
      params: type({ 'precision?': 'number.integer >= 1', 'scale?': 'number.integer' }),
      paramKeys: { precision: 'optional', scale: 'optional' },
      read: (json) => json,
    });
    expect(dataTypeParamsProblem(numeric, { precision: 0, scale: 1.5 })).toEqual({
      dataType: 'demo/numeric',
      message:
        'demo/numeric: precision must be at least 1 (was 0)\nscale must be an integer (was 1.5)',
      parameters: ['precision', 'scale'],
    });
  });

  it('refuses parameters through a schema built by another copy of arktype', () => {
    expect(typeOfSecondCopy({ 'length?': 'number' })({ length: 'x' }) instanceof type.errors).toBe(
      false,
    );
    const bit = dataType('demo/bit', {
      params: typeOfSecondCopy({ 'length?': 'number.integer >= 1' }),
      paramKeys: { length: 'optional' },
      read: (json) => json,
    });
    expect({
      accepted: dataTypeParamsProblem(bit, { length: 3 }),
      refused: dataTypeParamsProblem(bit, { length: 0 }),
    }).toEqual({
      accepted: undefined,
      refused: {
        dataType: 'demo/bit',
        message: 'demo/bit: length must be at least 1 (was 0)',
        parameters: ['length'],
      },
    });
  });

  it('refuses parameters through a Standard Schema that is not arktype, reading each path segment', () => {
    const lengthParams: StandardSchemaV1<{ readonly length?: number }> = {
      '~standard': {
        vendor: 'hand-written',
        version: 1,
        validate: (value) => {
          const length =
            typeof value === 'object' && value !== null ? Reflect.get(value, 'length') : undefined;
          return length === undefined || (typeof length === 'number' && length >= 1)
            ? { value: { length } }
            : {
                issues: [
                  { message: 'length must be positive', path: [{ key: 'length' }] },
                  { message: 'the whole is wrong' },
                ],
              };
        },
      },
    };
    const bit = dataType('demo/bit', {
      params: lengthParams,
      paramKeys: { length: 'optional' },
      read: (json) => json,
    });
    expect({
      accepted: dataTypeParamsProblem(bit, { length: 3 }),
      refused: dataTypeParamsProblem(bit, { length: 0 }),
    }).toEqual({
      accepted: undefined,
      refused: {
        dataType: 'demo/bit',
        message: 'demo/bit: length must be positive\nthe whole is wrong',
        parameters: ['length', ''],
      },
    });
  });

  it('refuses a schema that answers asynchronously', () => {
    const asynchronous: StandardSchemaV1<{ readonly length?: number }> = {
      '~standard': { vendor: 'test', version: 1, validate: async () => ({ value: {} }) },
    };
    const bit = dataType('demo/bit', {
      params: asynchronous,
      paramKeys: { length: 'optional' },
      read: (json) => json,
    });
    expect(() => dataTypeParamsProblem(bit, { length: 3 })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { dataType: 'demo/bit', reason: 'validator-asynchronous' },
      }),
    );
  });
});
