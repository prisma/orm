import { indexLookupKey } from '@internal/mongo-contract';
import { mongoshText } from '@internal/mongo-value/extended-json';
import * as bson from 'bson';
import { describe, expect, it } from 'vitest';
import { indexFilterValues, schemaIndexFilter } from '../src/index-filter';

const { BSONRegExp, DBRef, Long, ObjectId } = bson;

const oid = '64b000000000000000000001';
const fromServer = (filter: Record<string, unknown>) =>
  schemaIndexFilter(filter, { objects: 'literal' });
const fromContract = (filter: Record<string, unknown>) =>
  schemaIndexFilter(filter, { objects: 'extendedJson' });
const lookupKey = (partialFilterExpression: Record<string, unknown>) =>
  indexLookupKey({ keys: [{ field: 'a', direction: 1 }], partialFilterExpression });

describe('schemaIndexFilter', () => {
  it('gives the values the server returns the form the contract has', () => {
    const contract = {
      a: { $gte: { $oid: oid } },
      b: { $in: [{ $date: '2020-01-01T00:00:00Z' }, 'x'] },
      c: { $eq: { $regularExpression: { pattern: 'a', options: 'is' } } },
      d: { $eq: { $ref: 'users', $id: { $oid: oid } } },
    };
    const live = fromServer({
      a: { $gte: new ObjectId(oid) },
      b: { $in: [new Date('2020-01-01T00:00:00Z'), 'x'] },
      c: { $eq: new BSONRegExp('a', 'is') },
      d: { $eq: new DBRef('users', new ObjectId(oid)) },
    });
    expect(live).toEqual(contract);
    expect(fromContract(contract)).toEqual(contract);
  });

  it('keeps an ordinary object that looks like Extended JSON apart from the value', () => {
    const live = fromServer({ a: { $gte: { $oid: oid } } });
    expect(live).toEqual({ a: { $gte: { $literal: { $oid: oid } } } });
    expect(lookupKey(live)).not.toBe(lookupKey(fromContract({ a: { $gte: { $oid: oid } } })));
  });

  it('keeps an object with the only key $literal apart from the one it marks', () => {
    const live = fromServer({ a: { $gte: { $oid: oid } } });
    const written = { a: { $gte: { $literal: { $oid: oid } } } };
    expect(lookupKey(fromContract(written))).not.toBe(lookupKey(live));
    expect(fromContract(written)).toEqual(
      fromServer({ a: { $gte: { $literal: new ObjectId(oid) } } }),
    );
  });

  it('compares numbers by value, as the driver returns a long as a number', () => {
    expect(lookupKey(fromServer({ a: { $gte: 5 }, b: { c: 5 } }))).toBe(
      lookupKey(
        fromContract({ a: { $gte: { $numberLong: '5' } }, b: { c: { $numberDecimal: '5.0' } } }),
      ),
    );
    expect(lookupKey(fromServer({ a: { $gte: Long.fromString('9007199254740993') } }))).not.toBe(
      lookupKey(fromContract({ a: { $gte: { $numberLong: '9007199254740992' } } })),
    );
  });

  it('leaves a value Extended JSON does not hold as it is', () => {
    const invalid = new Date(Number.NaN);
    expect(fromServer({ a: { $gte: invalid } })).toEqual({ a: { $gte: invalid } });
  });
});

describe('indexFilterValues', () => {
  it('gives back the filter MongoDB holds', () => {
    const live = {
      a: { $gte: new ObjectId(oid) },
      b: { $in: [new Date('2020-01-01T00:00:00Z'), 'x'] },
      c: { $gte: { $oid: oid } },
      d: { $eq: { $literal: { e: new ObjectId(oid) } } },
      f: { $gte: Number.NEGATIVE_INFINITY },
    };
    expect(mongoshText(indexFilterValues(fromServer(live), bson))).toBe(mongoshText(live));
  });
});
