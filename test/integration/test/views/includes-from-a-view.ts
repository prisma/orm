/** The includes of views that have no unique key, or state one that isn't unique, with one set of expected rows for every database and for both ways to load an include. */
import type postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import { type contractOf, type Loading, loadings } from './includes-from-a-view-contract';

/** The models of a client for PostgreSQL. A client for another database has the same ones. */
export type Models = ReturnType<typeof postgres<ReturnType<typeof contractOf>>>['orm']['public'];

export interface OpenDb {
  readonly models: Models;
  inTransaction<Result>(run: (models: Models) => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
}

/** Rows 1 and 2 of `line` have equal relation columns, row 4 has a null in them, and row 5 has no related row. The key `wrong_key` states holds 1 twice. */
export const data = `
  insert into customer (id, name) values (1, 'Ada'), (2, 'Bob'), (3, 'Cid');
  insert into "order" (id, "customerId", year, price) values
    (1, 1, 2026, 5), (2, 1, 2026, 7), (3, 1, 2026, 7), (4, 1, 2025, 1), (5, 2, 2026, 9);
  insert into label (id, text) values (1, 'red'), (2, 'blue');
  insert into customer_label ("customerId", "labelId") values (1, 1), (1, 2), (2, 1);
  insert into line_data (n, "customerId", year) values
    (1, 1, 2026), (2, 1, 2026), (3, 2, 2026), (4, null, 2026), (5, 9, 2026), (6, 1, 2025);
  insert into node_data (id, "bossId") values (1, null), (2, 1), (3, 1), (4, 2);
  create view line as select n, "customerId", year from line_data;
  create view wrong_key as select 1 as key, 1 as "customerId" union all select 1, 2 union all select 2, 3;
  create view node as select id, "bossId" from node_data;
`;

export function describeIncludesFromAView(
  database: string,
  open: (loading: Loading) => OpenDb,
): void {
  describe.each(loadings)(
    `${database}: including from a view without a unique key, in %s`,
    (loading) => {
      async function using(run: (models: Models, db: OpenDb) => Promise<void>): Promise<void> {
        const db = open(loading);
        try {
          await run(db.models, db);
        } finally {
          await db.close();
        }
      }
      const linesOf = ({ Line }: Models) => Line.select('n').orderBy((line) => line.n.asc());

      it('gives a to-one row to every view row that refers to it, and null without one', () =>
        using(async (models) => {
          expect(
            await linesOf(models)
              .include('customer', (customer) => customer.select('name'))
              .all(),
          ).toEqual([
            { n: 1, customer: { name: 'Ada' } },
            { n: 2, customer: { name: 'Ada' } },
            { n: 3, customer: { name: 'Bob' } },
            { n: 4, customer: null },
            { n: 5, customer: null },
            { n: 6, customer: { name: 'Ada' } },
          ]);
        }));

      it('gives the to-many rows that match on every column of the relation', () =>
        using(async (models) => {
          expect(
            await linesOf(models)
              .include('orders', (orders) => orders.select('id').orderBy((order) => order.id.asc()))
              .all(),
          ).toEqual([
            { n: 1, orders: [{ id: 1 }, { id: 2 }, { id: 3 }] },
            { n: 2, orders: [{ id: 1 }, { id: 2 }, { id: 3 }] },
            { n: 3, orders: [{ id: 5 }] },
            { n: 4, orders: [] },
            { n: 5, orders: [] },
            { n: 6, orders: [{ id: 4 }] },
          ]);
        }));

      it('gives many-to-many rows through the junction', () =>
        using(async (models) => {
          expect(
            await linesOf(models)
              .where((line) => line.n.lte(4))
              .include('labels', (labels) =>
                labels.select('text').orderBy((label) => label.text.asc()),
              )
              .all(),
          ).toEqual([
            { n: 1, labels: [{ text: 'blue' }, { text: 'red' }] },
            { n: 2, labels: [{ text: 'blue' }, { text: 'red' }] },
            { n: 3, labels: [{ text: 'red' }] },
            { n: 4, labels: [] },
          ]);
        }));

      it('gives the rows of a view related to itself, two levels deep', () =>
        using(async ({ Node }) => {
          expect(
            await Node.select('id')
              .orderBy((node) => node.id.asc())
              .include('reports', (reports) =>
                reports
                  .select('id')
                  .orderBy((report) => report.id.asc())
                  .include('boss', (boss) => boss.select('id')),
              )
              .include('boss', (boss) => boss.select('id'))
              .all(),
          ).toEqual([
            {
              id: 1,
              boss: null,
              reports: [
                { id: 2, boss: { id: 1 } },
                { id: 3, boss: { id: 1 } },
              ],
            },
            { id: 2, boss: { id: 1 }, reports: [{ id: 4, boss: { id: 2 } }] },
            { id: 3, boss: { id: 1 }, reports: [] },
            { id: 4, boss: { id: 2 }, reports: [] },
          ]);
        }));

      it('counts limit and offset for each view row, also where two have equal columns', () =>
        using(async (models) => {
          expect(
            await linesOf(models)
              .include('orders', (orders) =>
                orders
                  .select('id')
                  .orderBy([(order) => order.price.desc(), (order) => order.id.desc()])
                  .offset(1)
                  .limit(1),
              )
              .all(),
          ).toEqual([
            { n: 1, orders: [{ id: 2 }] },
            { n: 2, orders: [{ id: 2 }] },
            { n: 3, orders: [] },
            { n: 4, orders: [] },
            { n: 5, orders: [] },
            { n: 6, orders: [] },
          ]);
        }));

      it('removes duplicates, filters and starts after a cursor for each view row', () =>
        using(async (models) => {
          const firstLines = linesOf(models).where((line) => line.n.in([1, 2, 3]));
          const [five, seven, nine] = [5, 7, 9].map((price) => ({ price }));
          expect(
            await firstLines
              .include('orders', (orders) =>
                orders
                  .select('price')
                  .distinct('price')
                  .orderBy((order) => order.price.asc()),
              )
              .all(),
          ).toEqual([
            { n: 1, orders: [five, seven] },
            { n: 2, orders: [five, seven] },
            { n: 3, orders: [nine] },
          ]);
          expect(
            await firstLines
              .include('orders', (orders) =>
                orders
                  .select('id')
                  .where((order) => order.price.gt(5))
                  .orderBy((order) => order.id.asc())
                  .cursor({ id: 2 }),
              )
              .all(),
          ).toEqual([
            { n: 1, orders: [{ id: 3 }] },
            { n: 2, orders: [{ id: 3 }] },
            { n: 3, orders: [{ id: 5 }] },
          ]);
        }));

      it('aggregates the related rows of each view row, limited or not', () =>
        using(async (models) => {
          expect(
            await linesOf(models)
              .include('orders', (orders) =>
                orders.combine({
                  count: orders.count(),
                  dearest: orders
                    .orderBy((order) => order.price.desc())
                    .limit(2)
                    .max('price'),
                  two: orders
                    .orderBy((order) => order.id.asc())
                    .limit(2)
                    .count(),
                }),
              )
              .all(),
          ).toEqual([
            { n: 1, orders: { count: 3, dearest: 7, two: 2 } },
            { n: 2, orders: { count: 3, dearest: 7, two: 2 } },
            { n: 3, orders: { count: 1, dearest: 9, two: 1 } },
            { n: 4, orders: { count: 0, dearest: null, two: 0 } },
            { n: 5, orders: { count: 0, dearest: null, two: 0 } },
            { n: 6, orders: { count: 1, dearest: 1, two: 1 } },
          ]);
        }));

      it('loads the includes of a view that is itself included in a table', () =>
        using(async ({ Customer }) => {
          expect(
            await Customer.select('name')
              .orderBy((customer) => customer.id.asc())
              .include('lines', (lines) =>
                lines
                  .select('n')
                  .orderBy((line) => line.n.asc())
                  .limit(2)
                  .include('orders', (orders) => orders.count())
                  .include('customer', (customer) =>
                    customer.select('name').include('labels', (labels) => labels.count()),
                  ),
              )
              .all(),
          ).toEqual([
            {
              name: 'Ada',
              lines: [
                { n: 1, orders: 3, customer: { name: 'Ada', labels: 2 } },
                { n: 2, orders: 3, customer: { name: 'Ada', labels: 2 } },
              ],
            },
            { name: 'Bob', lines: [{ n: 3, orders: 1, customer: { name: 'Bob', labels: 1 } }] },
            { name: 'Cid', lines: [] },
          ]);
        }));

      it('gives the includes of a filtered, ordered, limited and deduplicated read of the view', () =>
        using(async ({ Line }) => {
          expect(
            await Line.select('n')
              .where((line) => line.year.eq(2026))
              .orderBy((line) => line.n.desc())
              .offset(2)
              .limit(2)
              .include('customer', (customer) => customer.select('name'))
              .all(),
          ).toEqual([
            { n: 3, customer: { name: 'Bob' } },
            { n: 2, customer: { name: 'Ada' } },
          ]);
          expect(
            await Line.select('customerId', 'year')
              .distinct('customerId', 'year')
              .orderBy([(line) => line.customerId.asc(), (line) => line.year.asc()])
              .where((line) => line.customerId.lte(2))
              .include('customer', (customer) => customer.select('name'))
              .all(),
          ).toEqual([
            { customerId: 1, year: 2025, customer: { name: 'Ada' } },
            { customerId: 1, year: 2026, customer: { name: 'Ada' } },
            { customerId: 2, year: 2026, customer: { name: 'Bob' } },
          ]);
        }));

      it('reads in a transaction the rows the transaction wrote', () =>
        using(async (_models, db) => {
          const undone = new Error('rolls the transaction back');
          let lines: unknown;
          await expect(
            db.inTransaction(async ({ Customer, Line }) => {
              await Customer.create({ id: 9, name: 'Ivy' });
              lines = await Line.select('n')
                .where((line) => line.n.eq(5))
                .include('customer', (customer) => customer.select('name'))
                .all();
              throw undone;
            }),
          ).rejects.toBe(undone);
          expect(lines).toEqual([{ n: 5, customer: { name: 'Ivy' } }]);
        }));

      it('attaches the right rows where the unique key the view states is not unique', () =>
        using(async ({ WrongKey }) => {
          const rows = WrongKey.select('key').orderBy([
            (row) => row.key.asc(),
            (row) => row.customerId.asc(),
          ]);
          const named = rows.include('customer', (customer) => customer.select('name'));
          expect(await named.all()).toEqual([
            { key: 1, customer: { name: 'Ada' } },
            { key: 1, customer: { name: 'Bob' } },
            { key: 2, customer: { name: 'Cid' } },
          ]);
          expect(await named.limit(1).all()).toEqual([{ key: 1, customer: { name: 'Ada' } }]);
        }));
    },
  );
}
