import { Decimal128, Long, ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { storedIndexFilter } from '../src/index-filter';

describe('storedIndexFilter', () => {
  const stored = {
    createdBy: { $gte: { $oid: '64b000000000000000000001' } },
    at: { $gt: { $date: '2020-01-01T00:00:00Z' } },
    total: { $in: [{ $numberLong: '5' }, { $numberDecimal: '1.50' }] },
    low: { $gte: { $numberDouble: '-Infinity' } },
    status: 'active',
  };

  it('gives one form for the values themselves and for their Extended JSON', () => {
    const values = {
      createdBy: { $gte: new ObjectId('64b000000000000000000001') },
      at: { $gt: new Date('2020-01-01T00:00:00Z') },
      total: { $in: [new Long(5), new Decimal128('1.50')] },
      low: { $gte: Number.NEGATIVE_INFINITY },
      status: 'active',
    };
    expect([values, stored].map((filter) => storedIndexFilter(filter).assertOk())).toEqual([
      stored,
      stored,
    ]);
  });

  it('refuses another spelling of a value, with the right one in both languages', () => {
    expect(
      storedIndexFilter({ by: { $gte: { $oid: '64B00000000000000000000A' } } }).assertNotOk(),
    ).toMatchObject({
      path: 'by.$gte',
      found: expect.stringContaining('{"$oid":"64B00000000000000000000A"}'),
      spelling: {
        isExample: false,
        json: '{"$oid":"64b00000000000000000000a"}',
        typescript: 'new ObjectId("64b00000000000000000000a")',
      },
    });
  });

  it('shows an example when the text names no value', () => {
    expect(storedIndexFilter({ by: { $oid: 'ann' } }).assertNotOk().spelling).toEqual({
      isExample: true,
      json: '{"$oid":"64b000000000000000000001"}',
      typescript: 'new ObjectId("64b000000000000000000001")',
    });
  });

  it('refuses undefined, which would leave the condition out', () => {
    expect(storedIndexFilter({ by: undefined }).assertNotOk()).toEqual({
      path: 'by',
      found: 'undefined',
      fix: 'write the value, or leave the condition out',
    });
  });
});
