import { BigDecimal } from '@internal/mongo/bson';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { Decimal128 } from 'mongodb';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';
import type { Contract, FieldOutputTypes } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

const THIRTY_FOUR_DIGITS = '-1234567890123456789012345678901.234';
const THIRTY_FIVE_DIGITS = '12345678901234567890123456789012345';

const described = (value: unknown) =>
  value instanceof BigDecimal ? { bigDecimal: value.toString() } : value;

const purse = (amount: string, code: string) => ({
  amount: new BigDecimal(amount),
  printed: '12.50',
  code: new BigDecimal(code),
  history: [] as BigDecimal[],
});

describe('a bare Decimal on MongoDB', () => {
  it('is typed BigDecimal in the emitted contract, and Decimal(as: string) as text', () => {
    type Purse = FieldOutputTypes['__unbound__']['Purse'];
    expectTypeOf<Purse['amount']>().toEqualTypeOf<BigDecimal>();
    expectTypeOf<Purse['history']>().toEqualTypeOf<readonly BigDecimal[]>();
    expectTypeOf<Purse['limit']>().toEqualTypeOf<{ readonly value: BigDecimal } | null>();
    expectTypeOf<Purse['printed']>().toEqualTypeOf<string>();
  });

  it(
    'writes and reads a BigDecimal of 34 digits, NaN and both infinities, and Decimal(as: string) as its text',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        for (const [amount, code] of [
          [THIRTY_FOUR_DIGITS, '1'],
          ['NaN', '2'],
          ['Infinity', '3'],
          ['-Infinity', '4'],
        ] as const) {
          await db.purses.create(purse(amount, code));
        }
        const rows = await db.purses.all();
        expectTypeOf(rows[0]?.amount).toEqualTypeOf<BigDecimal | undefined>();
        const sorted = [...rows].sort((a, b) => (a.code.lessThan(b.code) ? -1 : 1));
        expect({
          nan: sorted[1]?.amount.isNaN(),
          rows: sorted.map((row) => ({
            amount: row.amount.isNaN() ? 'NaN' : described(row.amount),
            printed: row.printed,
          })),
        }).toEqual({
          nan: true,
          rows: [
            { amount: { bigDecimal: THIRTY_FOUR_DIGITS }, printed: '12.50' },
            { amount: 'NaN', printed: '12.50' },
            { amount: { bigDecimal: 'Infinity' }, printed: '12.50' },
            { amount: { bigDecimal: '-Infinity' }, printed: '12.50' },
          ],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'refuses a value of 35 digits with the refusal Decimal(as: string) gives its text',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        const failed = (field: string, codecId: string) =>
          `Failed to encode field ${field} in collection 'purses' with codec '${codecId}': `;
        await expect(
          db.purses.create({ ...purse('1', '1'), printed: THIRTY_FIVE_DIGITS }),
        ).rejects.toThrow(
          `${failed('printed', 'mongo/decimal128@1')}mongo/decimal128@1 value cannot be stored as a Decimal128 exactly: "${THIRTY_FIVE_DIGITS}" is not a valid Decimal128 string - inexact rounding`,
        );
        await expect(
          db.purses.create({ ...purse('1', '1'), amount: new BigDecimal(THIRTY_FIVE_DIGITS) }),
        ).rejects.toThrow(
          `${failed('amount', 'mongo/decimal128-bigdecimal@1')}mongo/decimal128-bigdecimal@1 value cannot be stored as a Decimal128 exactly: "${THIRTY_FIVE_DIGITS}" is not a valid Decimal128 string - inexact rounding`,
        );
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'finds documents by a unique BigDecimal in concurrent lookups, and by a comparison',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        await db.purses.create(purse('1', '1.20'));
        await db.purses.create(purse('20', '2.40'));
        const found = await Promise.all([
          db.purses.where({ code: new BigDecimal('1.2') }).first(),
          db.purses.where({ code: new BigDecimal('2.40') }).first(),
          db.purses.where({ code: new BigDecimal('7') }).first(),
        ]);
        const greater = await db.purses
          .where(MongoFieldFilter.gt('amount', new BigDecimal('1.5') as never))
          .all();
        expect({
          found: found.map((row) => (row === null ? null : described(row.code))),
          greater: greater.map((row) => described(row.amount)),
        }).toEqual({
          found: [{ bigDecimal: '1.2' }, { bigDecimal: '2.4' }, null],
          greater: [{ bigDecimal: '20' }],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'writes and reads a list of BigDecimal values and a BigDecimal inside an embedded document',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        await db.purses.create({
          ...purse('1', '1'),
          history: [
            new BigDecimal(THIRTY_FOUR_DIGITS),
            new BigDecimal('NaN'),
            new BigDecimal('1.50'),
          ],
          limit: { value: new BigDecimal('0.000000000000000000000000000001') },
        });
        const [row] = await db.purses.all();
        expect({
          history: row?.history.map((value) => (value.isNaN() ? 'NaN' : described(value))),
          limit: described(row?.limit?.value),
        }).toEqual({
          history: [{ bigDecimal: THIRTY_FOUR_DIGITS }, 'NaN', { bigDecimal: '1.5' }],
          limit: { bigDecimal: '0.000000000000000000000000000001' },
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'increments and multiplies a bare Decimal by a BigDecimal',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        await db.purses.create(purse('1.25', '1'));
        await db.purses
          .where({ code: new BigDecimal('1') })
          .updateFirst((u) => [u.amount.mul(new BigDecimal('2'))]);
        await db.purses
          .where({ code: new BigDecimal('1') })
          .updateFirst((u) => [u.amount.inc(new BigDecimal('0.5'))]);
        const row = await db.purses.where({ code: new BigDecimal('1') }).first();
        expect(described(row?.amount)).toEqual({ bigDecimal: '3' });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'stores a BigDecimal without trailing zeros, finds a stored 1.50 by BigDecimal 1.5, and reads -0 as the library reads it, a zero that prints 0 and is negative',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await db.purses.create(purse('1.50', '1'));
        await mongoDb.collection('purses').insertOne({
          amount: Decimal128.fromString('1.50'),
          printed: Decimal128.fromString('-0'),
          code: Decimal128.fromString('-0'),
          history: [],
        });
        const stored = await mongoDb
          .collection('purses')
          .find({}, { projection: { _id: 0, amount: 1 } })
          .toArray();
        const byValue = await db.purses.where({ amount: new BigDecimal('1.5') }).all();
        const negativeZero = await db.purses.where({ printed: '-0' }).first();
        expect({
          stored: stored.map((document) => String(document['amount'])),
          byValue: byValue.length,
          negativeZero: {
            code: described(negativeZero?.code),
            negative: negativeZero?.code.isNegative(),
          },
        }).toEqual({
          stored: ['1.5', '1.50'],
          byValue: 2,
          negativeZero: { code: { bigDecimal: '0' }, negative: true },
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
