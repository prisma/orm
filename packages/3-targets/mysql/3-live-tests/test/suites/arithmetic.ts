import { BigDecimal } from '@internal/mysql/runtime';
import { timeouts } from '@repo/test-utils';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { withSeededDatabase } from '../live-database';
import type { LiveServer } from '../live-server';

const database = [
  'CREATE TABLE `Task` (`id` int NOT NULL, `title` varchar(191) NOT NULL, `type` varchar(191) NOT NULL, `parentId` int NULL, `severity` varchar(191) NULL, PRIMARY KEY (`id`))',
  "INSERT INTO `Task` VALUES (7, 'a', 'bug', NULL, NULL), (10, 'b', 'bug', 4, NULL)",
  'CREATE TABLE `Ledger` (`id` int NOT NULL, `wide` decimal(65,0) NOT NULL, `cents` decimal(10,2) NOT NULL, PRIMARY KEY (`id`))',
  "INSERT INTO `Ledger` VALUES (1, 10, '10.00')",
  'CREATE TABLE `Purse` (`id` int NOT NULL, `amount` decimal(65,30) NOT NULL, `printed` decimal(65,30) NOT NULL, `code` decimal(10,2) NOT NULL, `walletId` int NOT NULL, PRIMARY KEY (`id`))',
  "INSERT INTO `Purse` VALUES (1, 0, 0, '10.00', 1)",
] as const;

export function describeArithmetic(server: LiveServer): void {
  describe(`${server.displayName} arithmetic`, { timeout: timeouts.databaseOperation }, () => {
    it('adds, subtracts and multiplies', async () => {
      await withSeededDatabase(server, database, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        const rows = await db.query(
          db.sql.Task.select((f, fns) => ({
            sum: fns.add(f.id, 4),
            diff: fns.subtract(f.id, 2),
            product: fns.multiply(f.id, 3),
          }))
            .where((f, fns) => fns.eq(f.id, 10))
            .build(),
        );
        expectTypeOf(rows).toEqualTypeOf<{ sum: number; diff: number; product: number }[]>();
        expect(rows).toEqual([{ sum: 14, diff: 8, product: 30 }]);
      });
    });

    it('divides to a decimal, and to an integer with integerDivide', async () => {
      await withSeededDatabase(server, database, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        const tasks = await db.query(
          db.sql.Task.select((f, fns) => ({
            quotient: fns.divide(f.id, 3),
            truncated: fns.integerDivide(f.id, 3),
            byParent: fns.integerDivide(f.id, f.parentId),
          }))
            .orderBy('id')
            .build(),
        );
        const ledgers = await db.query(
          db.sql.Ledger.select((f, fns) => ({ cents: fns.divide(f.cents, '3') })).build(),
        );

        expectTypeOf(tasks).toEqualTypeOf<
          { quotient: string; truncated: number; byParent: number | null }[]
        >();
        expectTypeOf(ledgers).toEqualTypeOf<{ cents: string }[]>();
        expect({ tasks, ledgers }).toEqual({
          tasks: [
            { quotient: '2.3333', truncated: 2, byParent: null },
            { quotient: '3.3333', truncated: 3, byParent: 2 },
          ],
          ledgers: [{ cents: '3.333333' }],
        });
      });
    });

    it('divides a bare Decimal column to a BigDecimal, as Decimal(as: string) divides to decimal text', async () => {
      await withSeededDatabase(server, database, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        const purses = await db.query(
          db.sql.Purse.select((f, fns) => ({
            third: fns.divide(f.code, new BigDecimal('3')),
          })).build(),
        );

        expectTypeOf(purses).toEqualTypeOf<{ third: BigDecimal }[]>();
        expect(purses.map((row) => row.third.toString())).toEqual(['3.333333']);
        expect(purses[0]?.third).toBeInstanceOf(BigDecimal);
      });
    });

    it('sets an int column from integerDivide in an update', async () => {
      await withSeededDatabase(server, database, async (url) => {
        await using db = server.client({ url, verifyContractSignature: false });
        await db.query(
          db.sql.Task.update((f, fns) => ({ parentId: fns.integerDivide(f.id, 4) })).build(),
        );

        expect(await db.query(db.sql.Task.select('parentId').orderBy('id').build())).toEqual([
          { parentId: 1 },
          { parentId: 2 },
        ]);
      });
    });
  });
}
