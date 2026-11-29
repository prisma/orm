import type { CodecInstanceContext } from '@internal/framework-components/codec';
import type { SqlCodecCallContext } from '@internal/sql-relational-core/ast';
import { fromAnotherArktypeCopy } from '@repo/test-utils/another-arktype-copy';
import { type Type, type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { arktypeJsonColumn } from '../src/core/arktype-json-codec';

const SYNTH_CTX: CodecInstanceContext = { name: '<arktype-json-schema-copies-test>' };
const CALL_CTX: SqlCodecCallContext = {};

const productSchema = type({ name: 'string', price: 'number' });
const parsedPriceSchema = type({
  name: 'string',
  price: type('string.numeric.parse').to('number > 0'),
});

const copies = [
  ['this copy of arktype', <T extends Type<unknown>>(schema: T) => schema],
  ['another copy of arktype', fromAnotherArktypeCopy],
] as const;

describe.each(copies)('arktypeJsonColumn with a schema built by %s', (_copy, fromCopy) => {
  it('decodes a payload the schema accepts', async () => {
    const codec = arktypeJsonColumn(fromCopy(productSchema)).codecFactory(SYNTH_CTX);
    expect(await codec.fromWire({ name: 'Widget', price: 10 }, CALL_CTX)).toEqual({
      name: 'Widget',
      price: 10,
    });
  });

  it('refuses a payload the schema refuses, with its message', async () => {
    const codec = arktypeJsonColumn(fromCopy(productSchema)).codecFactory(SYNTH_CTX);
    await expect(codec.fromWire({ name: 'Widget' }, CALL_CTX)).rejects.toMatchObject({
      code: 'RUNTIME.JSON_SCHEMA_VALIDATION_FAILED',
      message: `arktype-json schema validation failed (decode): ${summaryOf(productSchema, { name: 'Widget' })}`,
    });
  });

  it('decodes to what the schema’s morphs return', async () => {
    const codec = arktypeJsonColumn(fromCopy(parsedPriceSchema)).codecFactory(SYNTH_CTX);
    expect(await codec.fromWire({ name: 'Widget', price: '12' }, CALL_CTX)).toEqual({
      name: 'Widget',
      price: 12,
    });
  });

  it('refuses a payload the schema refuses after a morph', async () => {
    const codec = arktypeJsonColumn(fromCopy(parsedPriceSchema)).codecFactory(SYNTH_CTX);
    await expect(codec.fromWire({ name: 'Widget', price: '-3' }, CALL_CTX)).rejects.toMatchObject({
      code: 'RUNTIME.JSON_SCHEMA_VALIDATION_FAILED',
      message: `arktype-json schema validation failed (decode): ${summaryOf(parsedPriceSchema, { name: 'Widget', price: '-3' })}`,
    });
  });
});

describe('arktypeJsonColumn with a schema whose Standard Schema validator is missing or asynchronous', () => {
  it('refuses a schema without one', () => {
    const fake = Object.assign(() => undefined, { expression: 'object', json: {} });
    expect(() => arktypeJsonColumn(fake as never)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message:
          'arktypeJsonColumn(schema) expects an arktype Type (missing the `~standard` validator).',
        details: {
          helperPath: 'arktypeJsonColumn',
          expected: 'arktype Type',
          received: 'a function without a ~standard validator',
        },
      }),
    );
  });

  it('refuses to decode with an asynchronous one', async () => {
    const asyncSchema = new Proxy(productSchema, {
      get: (target, key) =>
        key === '~standard'
          ? { vendor: 'arktype', version: 1, validate: async (value: unknown) => ({ value }) }
          : Reflect.get(target, key, target),
    });
    const codec = arktypeJsonColumn(asyncSchema).codecFactory(SYNTH_CTX);
    await expect(codec.fromWire({ name: 'Widget', price: 10 }, CALL_CTX)).rejects.toMatchObject({
      code: 'RUNTIME.JSON_SCHEMA_VALIDATION_FAILED',
      message:
        'arktype-json schema validation is asynchronous; the codec requires a synchronous schema (codecId: arktype/json@1)',
    });
  });
});

function summaryOf(schema: Type<unknown>, data: unknown): string {
  const result = schema(data);
  if (!(result instanceof type.errors)) throw new Error('expected the payload to be refused');
  return result.summary;
}
