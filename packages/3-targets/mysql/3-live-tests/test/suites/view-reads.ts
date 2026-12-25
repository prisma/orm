import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LiveTargetId } from '#live-types';
import type { mysqlWithViews } from '../fixtures/mysql/with-views';
import type { LiveServer } from '../live-server';

/** A client of the contract with views that each server's test declares with its own contract builder. */
export type ViewsClient = ReturnType<typeof mysqlWithViews>;

const statements = [
  'CREATE TABLE customer (id int NOT NULL PRIMARY KEY, name varchar(191) NOT NULL) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_general_ci',
  'CREATE TABLE orders (id int NOT NULL PRIMARY KEY, customerId int NOT NULL, price decimal(20,2) NOT NULL, paidAt datetime(3) NOT NULL) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_general_ci',
  "INSERT INTO customer VALUES (1, 'Ada'), (2, 'Bob')",
  `INSERT INTO orders VALUES
    (1, 1, 123456789012345678.91, '2026-01-02 03:04:05.678'),
    (2, 1, 0.10, '2026-01-01 00:00:00.000'), (3, 9, 4, '2026-03-01 00:00:00.000')`,
  `CREATE VIEW totals AS SELECT customerId, count(*) AS orders, sum(price) AS spent, max(paidAt) AS lastPaidAt,
    count(*) > 1 AS returning_customer FROM orders GROUP BY customerId`,
  "CREATE VIEW order_line AS SELECT customerId, json_object('id', id) AS info FROM orders",
  'CREATE VIEW broken_flags AS SELECT id AS flag FROM orders WHERE id = 2',
] as const;

export function describeViewReads(
  server: LiveServer,
  connections: Readonly<Record<string, (url: string) => ViewsClient>>,
): void {
  describe.each(Object.entries(connections))(
    `${server.displayName} reads views, in %s`,
    {
      timeout: timeouts.databaseOperation,
    },
    (_loading, connect) => {
      let db: ViewsClient;
      let finish: () => void = () => {};
      let finished: Promise<void> = Promise.resolve();

      beforeAll(
        () =>
          new Promise<void>((ready, failed) => {
            const done = new Promise<void>((resolve) => {
              finish = resolve;
            });
            finished = withMysqlDatabase(async ({ url }) => {
              const driver: SqlControlDriverInstance<LiveTargetId> =
                await server.controlDriver.create(url);
              try {
                for (const sql of statements) await driver.query(sql);
              } finally {
                await driver.close();
              }
              db = connect(url);
              ready();
              await done;
              await db.close();
            }, server.urlVariable);
            finished.catch(failed);
          }),
      );

      afterAll(async () => {
        finish();
        await finished;
      });

      it('reads computed values exactly', async () => {
        const [ada] = await db.orm.Totals.where({ customerId: 1 })
          .select('customerId', 'orders', 'spent', 'lastPaidAt', 'returning')
          .all();
        expect({ ...ada, spent: ada?.spent?.toFixed() }).toEqual({
          customerId: 1,
          orders: 2n,
          spent: '123456789012345679.01',
          lastPaidAt: new Date('2026-01-02T03:04:05.678Z'),
          returning: true,
        });
      });

      it('includes from a table to a view, and gives null for a row that is missing', async () => {
        expect(
          await db.orm.Customer.select('name')
            .orderBy((customer) => customer.id.asc())
            .include('totals', (totals) => totals.select('orders'))
            .all(),
        ).toEqual([
          { name: 'Ada', totals: { orders: 2n } },
          { name: 'Bob', totals: null },
        ]);
      });

      it('includes from a view with a unique key, and from one without', async () => {
        expect(
          await db.orm.Totals.select('customerId')
            .orderBy((totals) => totals.customerId.asc())
            .include('customer', (customer) => customer.select('name'))
            .all(),
        ).toEqual([
          { customerId: 1, customer: { name: 'Ada' } },
          { customerId: 9, customer: null },
        ]);
        const lines = await db.orm.OrderLine.where({ customerId: 1 })
          .select('customerId', 'info')
          .include('customers', (customers) => customers.select('id'))
          .all();
        expect(lines).toHaveLength(2);
        expect(lines).toEqual(
          expect.arrayContaining([
            { customerId: 1, info: { id: 1 }, customers: [{ id: 1 }] },
            { customerId: 1, info: { id: 2 }, customers: [{ id: 1 }] },
          ]),
        );
      });

      it('filters through a relation, from both sides', async () => {
        expect(
          await db.orm.Customer.where((customer) =>
            customer.totals.some((totals) => totals.orders.gt(1n)),
          )
            .select('name')
            .all(),
        ).toEqual([{ name: 'Ada' }]);
        expect(
          await db.orm.Totals.where((totals) =>
            totals.customer.some((customer) => customer.name.eq('Ada')),
          )
            .select('customerId')
            .all(),
        ).toEqual([{ customerId: 1 }]);
      });

      it('reads a view with the SQL query builder', async () => {
        const rows = await db.query(
          db.sql.totals
            .select('customerId', 'orders')
            .where((f, fns) => fns.gt(f.orders, 1n))
            .build(),
        );
        expect(rows).toEqual([{ customerId: 1, orders: 2n }]);
      });

      it('refuses a write that gets past the types', async () => {
        const collection = db.orm.Totals.where({ customerId: 1 });
        const write: unknown = Reflect.get(collection, 'deleteAll');
        if (typeof write !== 'function') throw new Error('deleteAll is there at run time');
        await expect((async () => write.call(collection))()).rejects.toThrow('totals');
      });

      it('refuses to read a value other than 0 and 1 as a Boolean', async () => {
        await expect(db.orm.BrokenFlags.select('flag').all()).rejects.toThrow('0 or 1');
      });
    },
  );
}
