import { Decimal128, Long, ObjectId } from 'bson';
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

  it.each([
    [{ addr: { street: 'Elm St', city: 'Bonn' } }, 'addr', '"addr.street" and "addr.city"'],
    [{ addr: { $eq: { street: 'x', city: 'y' } } }, 'addr.$eq', '"addr.street" and "addr.city"'],
    [
      { $and: [{ addr: { $in: [{ a: 1 }, { b: 1, a: 1 }] } }] },
      '$and.0.addr.$in.1',
      '"addr.b" and "addr.a"',
    ],
    [{ addr: { geo: { lon: 1, lat: 2 } } }, 'addr.geo', '"addr.geo.lon" and "addr.geo.lat"'],
    [{ ref: { $ref: 'users', $id: { $oid: '64b000000000000000000001' } } }, 'ref', '"ref.$id"'],
  ])('refuses the object in %j, whose keys a contract would sort', (filter, path, paths) => {
    const refusal = storedIndexFilter(filter).assertNotOk();
    expect(refusal.path).toBe(path);
    expect(refusal.fix).toContain(paths);
  });

  it.each([
    [{ addr: { city: 'Bonn', street: 'Elm St' } }],
    [{ addr: { street: 'Elm St' } }],
    [{ total: { $lt: 9, $gt: 5 }, by: { $gte: { $oid: '000000000000000000000000' } } }],
    [{ at: { $gte: { $timestamp: { t: 1, i: 2 } } } }],
    [{ 'ref.$id': { $oid: '64b000000000000000000001' } }],
  ])('takes %j, which means the same with its keys sorted', (filter) => {
    expect(storedIndexFilter(filter).assertOk()).toEqual(filter);
  });
});
