import { runInNewContext } from 'node:vm';
import { instantiateAuthoringTypeCall } from '@internal/framework-components/authoring';
import { CastExpr, ColumnRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import { postgresAggregateDescriptors } from '../src/core/aggregates';
import { pgDateDateDescriptor } from '../src/core/date-codecs';
import { postgresNowGeneratorIdFor } from '../src/core/now-generators';
import { prisma7PostgresTypeMap } from '../src/core/prisma7-type-map';
import { postgresCodecRegistry } from '../src/core/registry';
import { postgresScalarTypes } from '../src/core/type-constructors';
import { fromContractJson, toContractJson } from './contract-json';

const codecId = 'pg/date-date@1';
const codec = () => pgDateDateDescriptor.factory()({ name: 'calendar-day' });

describe('Postgres calendar dates represented by JavaScript Date', () => {
  it.each([
    ['2024-02-29', '2024-02-29T00:00:00.000Z'],
    ['1969-12-31', '1969-12-31T00:00:00.000Z'],
    ['0001-01-01', '0001-01-01T00:00:00.000Z'],
    ['0001-01-01 BC', '0000-01-01T00:00:00.000Z'],
    ['0044-03-15 BC', '-000043-03-15T00:00:00.000Z'],
    ['4714-11-24 BC', '-004713-11-24T00:00:00.000Z'],
    ['12026-01-02', '+012026-01-02T00:00:00.000Z'],
    ['275760-09-13', '+275760-09-13T00:00:00.000Z'],
  ])('reads %s at UTC midnight through wire and contract JSON', async (wire, iso) => {
    const value = new Date(iso);
    const day = iso.slice(0, iso.indexOf('T'));
    const instance = codec();
    expect({
      wire: await instance.toWire(value, {}),
      read: await instance.fromWire(wire, {}),
      stored: toContractJson(instance, value),
      decoded: fromContractJson(instance, day),
    }).toEqual({ wire, read: value, stored: day, decoded: value });
  });

  it.each([
    ['2024-03-01T01:30:00+02:00', '2024-02-29'],
    ['2024-02-29T23:30:00-08:00', '2024-03-01'],
    ['2024-02-29T12:34:56.789Z', '2024-02-29'],
  ])('writes the UTC calendar day of %s', async (iso, day) => {
    const instance = codec();
    const value = new Date(iso);
    expect(await instance.toWire(value, {})).toBe(day);
    expect(toContractJson(instance, value)).toBe(day);
    expect(await instance.fromWire(day, {})).toEqual(new Date(`${day}T00:00:00.000Z`));
  });

  it.each(['infinity', '-infinity', '2026-02-30', '2026-01-01T00:00:00Z', '5874897-12-31'])(
    'refuses %s rather than changing the calendar day',
    async (value) => {
      await expect(codec().fromWire(value, {})).rejects.toThrow();
      expect(() => fromContractJson(codec(), value)).toThrow();
    },
  );

  it('refuses non-ISO DateStyle output and invalid Date inputs', async () => {
    await expect(codec().fromWire('29.02.2024', {})).rejects.toMatchObject({
      code: 'RUNTIME.DATE_STYLE_NOT_ISO',
      meta: { codecId, received: '29.02.2024' },
    });
    await expect(codec().toWire(new Date(Number.NaN), {})).rejects.toThrow(RangeError);
    await expect(codec().toWire(new Date('-004713-11-23T23:59:59.999Z'), {})).rejects.toThrow(
      RangeError,
    );
  });

  it('accepts a Date from another realm without using the process time zone', async () => {
    const value: Date = runInNewContext("new Date('2024-02-29T23:59:59.999Z')");
    expect(await codec().toWire(value, {})).toBe('2024-02-29');
  });

  it('requires no global Temporal implementation', async () => {
    vi.stubGlobal('Temporal', undefined);
    try {
      const day = new Date('2024-02-29T00:00:00.000Z');
      expect(await codec().fromWire(await codec().toWire(day, {}), {})).toEqual(day);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the same text projection for flat and nested result decoding', () => {
    const expression = ColumnRef.of('calendar', 'day');
    expect(pgDateDateDescriptor.projectJson(expression, { codecId })).toEqual(
      CastExpr.as(expression, 'text'),
    );
    expect(pgDateDateDescriptor.jsonType).toBe('string');
  });

  it('registers an explicit choice without changing database inference', () => {
    expect(postgresCodecRegistry.descriptorFor(codecId)).toBe(pgDateDateDescriptor);
    expect(instantiateAuthoringTypeCall(postgresScalarTypes, 'DateJsDate', [])).toEqual({
      codecId,
    });
    expect(instantiateAuthoringTypeCall(postgresScalarTypes, 'Date', ['jsDate'])).toEqual({
      codecId,
    });
    expect(instantiateAuthoringTypeCall(postgresScalarTypes, 'Date', [])).toEqual({
      codecId: 'pg/date-string@1',
    });
    expect(prisma7PostgresTypeMap.nativeTypes['Date']).toEqual({
      constructorPath: ['DateString'],
      args: [],
    });
    expect(postgresNowGeneratorIdFor(codecId)).toBe('timestampNow');
    expect(
      postgresAggregateDescriptors.filter(
        (row) => row.input.kind === 'codec' && row.input.codecId === codecId,
      ),
    ).toEqual(
      ['min', 'max'].map((operation) => ({
        operation,
        input: { kind: 'codec', codecId },
        output: { kind: 'self' },
        nullable: true,
      })),
    );
  });
});
