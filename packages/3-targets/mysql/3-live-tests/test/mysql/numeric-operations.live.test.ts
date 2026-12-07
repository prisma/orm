import { timeouts } from '@repo/test-utils';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { withSeededDatabase } from '../live-database';
import { mysqlLiveServer as server } from './server';

const database = [
  'CREATE TABLE `Task` (`id` int NOT NULL, `title` varchar(191) NOT NULL, `type` varchar(191) NOT NULL, `parentId` int NULL, `severity` varchar(191) NULL, PRIMARY KEY (`id`))',
  "INSERT INTO `Task` VALUES (2, 'a', 'bug', NULL, NULL), (3, 'b', 'bug', 4, NULL)",
  'CREATE TABLE `Ledger` (`id` int NOT NULL, `wide` decimal(65,0) NOT NULL, `cents` decimal(10,2) NOT NULL, PRIMARY KEY (`id`))',
  "INSERT INTO `Ledger` VALUES (1, 10, '10.00')",
] as const;

describe('MySQL numeric operations', { timeout: timeouts.databaseOperation }, () => {
  it('computes the operations, a nested call and a nullable side in a select', async () => {
    await withSeededDatabase(server, database, async (url) => {
      await using db = server.client({ url, verifyContractSignature: false });
      const tasks = await db.query(
        db.sql.Task.select((f, fns) => ({
          added: fns.add(f.id, 4),
          subtracted: fns.subtract(f.id, 1),
          multiplied: fns.multiply(f.id, 3),
          nested: fns.multiply(fns.add(f.id, 1), 2),
          withParent: fns.add(f.id, f.parentId),
        }))
          .orderBy('id')
          .build(),
      );
      const ledgers = await db.query(
        db.sql.Ledger.select((f, fns) => ({
          cents: fns.add(f.cents, '0.25'),
          wide: fns.multiply(f.wide, '3'),
        })).build(),
      );

      expectTypeOf(tasks).toEqualTypeOf<
        {
          added: number;
          subtracted: number;
          multiplied: number;
          nested: number;
          withParent: number | null;
        }[]
      >();
      expectTypeOf(ledgers).toEqualTypeOf<{ cents: string; wide: string }[]>();
      expect({ tasks, ledgers }).toEqual({
        tasks: [
          { added: 6, subtracted: 1, multiplied: 6, nested: 6, withParent: null },
          { added: 7, subtracted: 2, multiplied: 9, nested: 8, withParent: 7 },
        ],
        ledgers: [{ cents: `10.25${'0'.repeat(28)}`, wide: '30' }],
      });
    });
  });

  it('filters on an operation in a where and sets a column from one in an update', async () => {
    await withSeededDatabase(server, database, async (url) => {
      await using db = server.client({ url, verifyContractSignature: false });
      await db.query(
        db.sql.Task.update((f, fns) => ({ parentId: fns.multiply(f.id, 5) }))
          .where((f, fns) => fns.gt(fns.add(f.id, 2), 4))
          .build(),
      );

      expect(await db.query(db.sql.Task.select('parentId').orderBy('id').build())).toEqual([
        { parentId: null },
        { parentId: 15 },
      ]);
    });
  });
});
