import { encodeLiteralDefault } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { pgJsonbDescriptor, pgJsonDescriptor } from '../src/core/codecs';
import { JsonNull } from '../src/exports/codec-types';
import { fromContractJson, toContractJson } from './contract-json';

it('exports an immutable explicit value that serializes to JSON null', () => {
  expect(Object.isFrozen(JsonNull)).toBe(true);
  expect(JSON.stringify(JsonNull)).toBe('null');
});

describe.each([pgJsonDescriptor, pgJsonbDescriptor])('$codecId JSON null', (descriptor) => {
  const codec = descriptor.factory()({ name: 'json-null' });

  it('encodes JSON null as JSON text instead of a SQL null parameter', async () => {
    expect(await codec.toWire(JsonNull, {})).toBe('null');
  });

  it('recognizes a separately allocated sentinel with the shared package tag', async () => {
    const anotherCopy = Object.freeze({ ...JsonNull });
    expect(anotherCopy).not.toBe(JsonNull);
    expect(await codec.toWire(anotherCopy, {})).toBe('null');
    expect(toContractJson(codec, anotherCopy)).toBe(null);
  });

  it('stores JSON null in a contract and recovers an unambiguous input value', () => {
    expect(toContractJson(codec, JsonNull)).toBe(null);
    expect(fromContractJson(codec, null)).toBe(JsonNull);
  });

  it('renders a stored JSON-null default as a non-null wire value for DDL', async () => {
    await expect(
      encodeLiteralDefault(
        { descriptorFor: () => descriptor },
        { codecId: descriptor.codecId },
        null,
        { table: 'json_rows', column: 'payload' },
      ),
    ).resolves.toEqual({ kind: 'wire', wire: 'null' });
  });

  it('decodes JSON null to the ordinary JSON value', async () => {
    expect(await codec.fromWire('null', {})).toBe(null);
    expect(await codec.fromWire(null, {})).toBe(null);
  });

  it('preserves nested JSON nulls without a sentinel inside JSON containers', async () => {
    const value = { nested: null, items: [null, { value: null }] };
    const wire = await codec.toWire(value, {});
    expect(wire).toBe('{"nested":null,"items":[null,{"value":null}]}');
    expect(await codec.fromWire(wire, {})).toEqual(value);
  });

  it('omits undefined object members recursively while preserving nested JSON nulls', async () => {
    const value = {
      retained: 'value',
      absent: undefined,
      nested: { absent: undefined, count: 3 },
      rows: [{ absent: undefined, retained: null }],
    };
    const wire = await codec.toWire(value, {});
    expect(wire).toBe('{"retained":"value","nested":{"count":3},"rows":[{"retained":null}]}');
    expect(await codec.fromWire(wire, {})).toEqual({
      retained: 'value',
      nested: { count: 3 },
      rows: [{ retained: null }],
    });
  });

  it('keeps the string null distinct from JSON null', async () => {
    const wire = await codec.toWire('null', {});
    expect(wire).toBe('"null"');
    expect(await codec.fromWire(wire, {})).toBe('null');
  });
});
