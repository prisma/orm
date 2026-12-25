import pg from 'pg';
import { databaseUrl, newCustomer, newOrder, serve } from './server.ts';

const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });

const rows = async (text: string, values: unknown[]) => (await pool.query(text, values)).rows;
const row = async (text: string, values: unknown[]) => (await rows(text, values))[0] ?? null;

const CUSTOMER = 'id, company, contact, city, country, phone';
const ORDER = 'o.id, o."customerId", o."placedAt", o.freight, o."shipCity"';
const ITEMS = `(select coalesce(json_agg(i), '[]') from "Item" i where i."orderId" = o.id) items`;

const customersAfter = (n: number, count: number) =>
  rows(`select ${CUSTOMER} from "Customer" where id > $1 order by id limit ${count}`, [n]);

serve({
  customer: (n) => row(`select ${CUSTOMER} from "Customer" where id = $1`, [n]),
  customers: (n) => customersAfter(n, 50),
  names: (n) =>
    rows('select id, company, city from "Customer" where id > $1 order by id limit 50', [n]),
  export: (n) => customersAfter(n, 500),
  loop: async (n) => {
    let total = 0;
    for (const customer of await customersAfter(n, 500)) total += customer.id;
    return { total };
  },
  order: (n) =>
    row(
      `select ${ORDER}, to_json(c) customer, ${ITEMS}
       from "Order" o join "Customer" c on c.id = o."customerId" where o.id = $1`,
      [n],
    ),
  account: async (n) => {
    const customer = await row(
      `select ${CUSTOMER}, (
         select coalesce(json_agg(x), '[]') from (
           select ${ORDER}, ${ITEMS} from "Order" o
           where o."customerId" = c.id order by o.id desc limit 10
         ) x
       ) orders
       from "Customer" c where id = $1`,
      [n],
    );
    for (const order of customer?.orders ?? []) order.placedAt = new Date(order.placedAt);
    return customer;
  },
  signup: (n) => {
    const { company, contact, city, country, phone } = newCustomer(n);
    return row(
      `insert into "Customer" (company, contact, city, country, phone)
       values ($1, $2, $3, $4, $5) returning ${CUSTOMER}`,
      [company, contact, city, country, phone],
    );
  },
  edit: (n) =>
    row(`update "Customer" set city = $1 where id = $2 returning ${CUSTOMER}`, [
      `City ${n % 7}`,
      n,
    ]),
  checkout: async (n) => {
    const { order, items } = newOrder(n);
    const client = await pool.connect();
    try {
      await client.query('begin');
      const inserted = await client.query(
        `insert into "Order" ("customerId", "placedAt", freight, "shipCity")
         values ($1, $2, $3, $4) returning *`,
        [order.customerId, order.placedAt, order.freight, order.shipCity],
      );
      const created = inserted.rows[0];
      const tuples = items.map((_, i) => `($1, $${i * 3 + 2}, $${i * 3 + 3}, $${i * 3 + 4})`);
      await client.query(
        `insert into "Item" ("orderId", product, quantity, cents) values ${tuples.join()}`,
        [created.id, ...items.flatMap((item) => [item.product, item.quantity, item.cents])],
      );
      await client.query('commit');
      return created;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  },
});
