import { BigNumber } from '@internal/mongo/bson';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { Decimal128 } from 'mongodb';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';
import type { Contract, FieldOutputTypes } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

const THIRTY_FOUR_DIGITS = '-1234567890123456789012345678901.234';
const THIRTY_FIVE_DIGITS = '12345678901234567890123456789012345';

const described = (value: unknown) =>
  value instanceof BigNumber ? { bigNumber: value.toFixed() } : value;

const purse = (amount: string, code: string) => ({
  amount: new BigNumber(amount),
  printed: '12.50',
  code: new BigNumber(code),
  history: [] as BigNumber[],
});

describe('a bare Decimal on MongoDB', () => {
  it('is typed BigNumber in the emitted contract, and Decimal(as: string) as text', () => {
    type Purse = FieldOutputTypes['__unbound__']['Purse'];
    expectTypeOf<Purse['amount']>().toEqualTypeOf<BigNumber>();
    expectTypeOf<Purse['history']>().toEqualTypeOf<readonly BigNumber[]>();
    expectTypeOf<Purse['limit']>().toEqualTypeOf<{ readonly value: BigNumber } | null>();
    expectTypeOf<Purse['printed']>().toEqualTypeOf<string>();
  });

  it(
    'writes and reads a BigNumber of 34 digits, NaN and both infinities, and Decimal(as: string) as its text',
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
        expectTypeOf(rows[0]?.amount).toEqualTypeOf<BigNumber | undefined>();
        const sorted = [...rows].sort((a, b) => (a.code.lt(b.code) ? -1 : 1));
        expect({
          nan: sorted[1]?.amount.isNaN(),
          rows: sorted.map((row) => ({
            amount: row.amount.isNaN() ? 'NaN' : described(row.amount),
            printed: row.printed,
          })),
        }).toEqual({
          nan: true,
          rows: [
            { amount: { bigNumber: THIRTY_FOUR_DIGITS }, printed: '12.50' },
            { amount: 'NaN', printed: '12.50' },
            { amount: { bigNumber: 'Infinity' }, printed: '12.50' },
            { amount: { bigNumber: '-Infinity' }, printed: '12.50' },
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
          db.purses.create({ ...purse('1', '1'), amount: new BigNumber(THIRTY_FIVE_DIGITS) }),
        ).rejects.toThrow(
          `${failed('amount', 'mongo/decimal128-bignumber@1')}mongo/decimal128-bignumber@1 value cannot be stored as a Decimal128 exactly: "${THIRTY_FIVE_DIGITS}" is not a valid Decimal128 string - inexact rounding`,
        );
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'finds documents by a unique BigNumber in concurrent lookups, and by a comparison',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        await db.purses.create(purse('1', '1.20'));
        await db.purses.create(purse('20', '2.40'));
        const found = await Promise.all([
          db.purses.where({ code: new BigNumber('1.2') }).first(),
          db.purses.where({ code: new BigNumber('2.40') }).first(),
          db.purses.where({ code: new BigNumber('7') }).first(),
        ]);
        const greater = await db.purses
          .where(MongoFieldFilter.gt('amount', new BigNumber('1.5') as never))
          .all();
        expect({
          found: found.map((row) => (row === null ? null : described(row.code))),
          greater: greater.map((row) => described(row.amount)),
        }).toEqual({
          found: [{ bigNumber: '1.2' }, { bigNumber: '2.4' }, null],
          greater: [{ bigNumber: '20' }],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'writes and reads a list of BigNumber values and a BigNumber inside an embedded document',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        await db.purses.create({
          ...purse('1', '1'),
          history: [new BigNumber(THIRTY_FOUR_DIGITS), new BigNumber('NaN'), new BigNumber('1.50')],
          limit: { value: new BigNumber('0.000000000000000000000000000001') },
        });
        const [row] = await db.purses.all();
        expect({
          history: row?.history.map((value) => (value.isNaN() ? 'NaN' : described(value))),
          limit: described(row?.limit?.value),
        }).toEqual({
          history: [{ bigNumber: THIRTY_FOUR_DIGITS }, 'NaN', { bigNumber: '1.5' }],
          limit: { bigNumber: '0.000000000000000000000000000001' },
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'increments and multiplies a bare Decimal by a BigNumber',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db }) => {
        await db.purses.create(purse('1.25', '1'));
        await db.purses
          .where({ code: new BigNumber('1') })
          .updateFirst((u) => [u.amount.mul(new BigNumber('2'))]);
        await db.purses
          .where({ code: new BigNumber('1') })
          .updateFirst((u) => [u.amount.inc(new BigNumber('0.5'))]);
        const row = await db.purses.where({ code: new BigNumber('1') }).first();
        expect(described(row?.amount)).toEqual({ bigNumber: '3' });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'stores a BigNumber without trailing zeros, finds a stored 1.50 by BigNumber 1.5, and reads -0 as the library reads it, a zero that prints 0 and is negative',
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
        const byValue = await db.purses.where({ amount: new BigNumber('1.5') }).all();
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
          negativeZero: { code: { bigNumber: '0' }, negative: true },
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
