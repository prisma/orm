import { BigDecimal } from '@internal/mysql/runtime';
import { timeouts } from '@repo/test-utils';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { withSeededDatabase } from '../live-database';
import type { LiveServer } from '../live-server';

const SIXTY_FIVE_DIGITS = `-${'9'.repeat(34)}1.${'1'.repeat(29)}9`;
const TWENTY_FIVE_DIGITS = '1234567890123456789012345.5';

const pursesDatabase = [
  'CREATE TABLE `Wallet` (`id` int NOT NULL, PRIMARY KEY (`id`))',
  'CREATE TABLE `Purse` (`id` int NOT NULL, `amount` decimal(65,30) NOT NULL, `printed` decimal(65,30) NOT NULL, `code` decimal(10,2) NOT NULL, `walletId` int NOT NULL, PRIMARY KEY (`id`), UNIQUE KEY `Purse_code_key` (`code`))',
  'INSERT INTO `Wallet` VALUES (1), (2)',
] as const;

const described = (value: unknown) =>
  value instanceof BigDecimal ? { bigDecimal: value.toString() } : value;

const purse = (id: number, amount: string, code: string, walletId = 1) => ({
  id,
  amount: new BigDecimal(amount),
  printed: '12.50',
  code: new BigDecimal(code),
  walletId,
});

export function describeOrmBigDecimal(server: LiveServer): void {
  describe(`${server.displayName} reads and writes a bare Decimal as a BigDecimal through the ORM`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    it('writes and reads a BigDecimal of 65 digits through a bare Decimal, and Decimal(as: string) as the text the server prints', async () => {
      await withSeededDatabase(server, pursesDatabase, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        await db.orm.Purse.createAll([
          purse(1, SIXTY_FIVE_DIGITS, '1.5'),
          purse(2, TWENTY_FIVE_DIGITS, '2.4'),
        ]);
        const rows = await db.orm.Purse.select('id', 'amount', 'printed', 'code')
          .orderBy((p) => p.id.asc())
          .all();
        expectTypeOf(rows[0]?.amount).toEqualTypeOf<BigDecimal | undefined>();
        expectTypeOf(rows[0]?.printed).toEqualTypeOf<string | undefined>();
        expect(
          rows.map((row) => ({
            id: row.id,
            amount: described(row.amount),
            printed: row.printed,
            code: described(row.code),
          })),
        ).toEqual([
          {
            id: 1,
            amount: { bigDecimal: SIXTY_FIVE_DIGITS },
            printed: `12.5${'0'.repeat(29)}`,
            code: { bigDecimal: '1.5' },
          },
          {
            id: 2,
            amount: { bigDecimal: TWENTY_FIVE_DIGITS },
            printed: `12.5${'0'.repeat(29)}`,
            code: { bigDecimal: '2.4' },
          },
        ]);
      });
    });

    it.each(['NaN', 'Infinity', '-Infinity'])(
      'refuses to write %s, which a MySQL decimal does not hold, asking for a finite BigDecimal',
      async (value) => {
        await withSeededDatabase(server, pursesDatabase, async (url) => {
          await using db = server.client({ url, verifyContractSignature: false });
          await expect(
            db.orm.Purse.create({ ...purse(1, '1', '1'), printed: value }),
          ).rejects.toThrow(
            `Cannot write ${JSON.stringify(value)} to a mysql/decimal@1 value, which holds decimal text, such as "12.50".`,
          );
          await expect(
            db.orm.Purse.create({ ...purse(1, '1', '1'), amount: new BigDecimal(value) }),
          ).rejects.toThrow(
            `Cannot write ${value} to a mysql/decimal-bigdecimal@1 value, which holds a finite decimal number: a MySQL decimal holds no NaN and no infinity.`,
          );
        });
      },
    );

    it('finds rows by a unique Decimal written as a BigDecimal, in concurrent lookups', async () => {
      await withSeededDatabase(server, pursesDatabase, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        await db.orm.Purse.createAll([purse(1, '1', '1.20'), purse(2, '2', '2.40')]);
        const found = await Promise.all([
          db.orm.Purse.select('id', 'code').first({ code: new BigDecimal('1.2') }),
          db.orm.Purse.select('id', 'code').first({ code: new BigDecimal('2.40') }),
          db.orm.Purse.select('id', 'code').first({ code: new BigDecimal('7') }),
        ]);
        expect(
          found.map((row) => (row === null ? null : { id: row.id, code: described(row.code) })),
        ).toEqual([
          { id: 1, code: { bigDecimal: '1.2' } },
          { id: 2, code: { bigDecimal: '2.4' } },
          null,
        ]);
      });
    });

    it('answers sum, min and max over a bare Decimal as a BigDecimal', async () => {
      await withSeededDatabase(server, pursesDatabase, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        await db.orm.Purse.createAll([
          purse(1, `${'1'.repeat(35)}.${'1'.repeat(30)}`, '1'),
          purse(2, `0.${'0'.repeat(29)}1`, '2'),
          purse(3, '-1', '3'),
        ]);
        const totals = await db.orm.Purse.aggregate((a) => ({
          total: a.sum('amount'),
          least: a.min('amount'),
          most: a.max('amount'),
        }));
        expectTypeOf(totals.total).toEqualTypeOf<BigDecimal | null>();
        expect({
          total: described(totals.total),
          least: described(totals.least),
          most: described(totals.most),
        }).toEqual({
          total: { bigDecimal: `${'1'.repeat(34)}0.${'1'.repeat(29)}2` },
          least: { bigDecimal: '-1' },
          most: { bigDecimal: `${'1'.repeat(35)}.${'1'.repeat(30)}` },
        });
      });
    });

    it('reads a BigDecimal of 65 digits through an include', async () => {
      await withSeededDatabase(server, pursesDatabase, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        await db.orm.Purse.createAll([purse(1, SIXTY_FIVE_DIGITS, '1'), purse(2, '0.5', '2', 2)]);
        const wallets = await db.orm.Wallet.select('id')
          .include('purses', (purses) => purses.select('id', 'amount'))
          .orderBy((w) => w.id.asc())
          .all();
        expect(
          wallets.map((wallet) => ({
            id: wallet.id,
            purses: wallet.purses.map((p) => ({ id: p.id, amount: described(p.amount) })),
          })),
        ).toEqual([
          { id: 1, purses: [{ id: 1, amount: { bigDecimal: SIXTY_FIVE_DIGITS } }] },
          { id: 2, purses: [{ id: 2, amount: { bigDecimal: '0.5' } }] },
        ]);
      });
    });
  });
}
