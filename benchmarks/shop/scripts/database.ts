import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

/** Connects to the benchmark's database, and fills it when it is empty. */
export async function openDatabase(): Promise<pg.Client> {
  const url = process.env['SHOP_DATABASE_URL'];
  if (!url) {
    throw new Error(
      'Set SHOP_DATABASE_URL to an empty PostgreSQL database for this benchmark, such as postgresql://postgres@localhost:5432/shop',
    );
  }
  const database = new pg.Client({ connectionString: url });
  await database.connect().catch((error) => {
    throw new Error(`Could not connect to SHOP_DATABASE_URL: ${error.message || error.code}`);
  });
  try {
    const tables = await database.query(
      `select relname, obj_description(oid) = 'shop benchmark' as ours from pg_class
       where relkind in ('r', 'p') and relnamespace::regnamespace::text not in ('pg_catalog', 'information_schema')`,
    );
    if (tables.rows.length === 0) {
      console.error('Filling the empty database');
      const seed = readFileSync(join(import.meta.dirname, 'seed.sql'), 'utf8');
      await database.query(`begin; ${seed} commit;`);
    } else if (!tables.rows.some((table) => table.ours)) {
      throw new Error(
        'SHOP_DATABASE_URL names a database with tables that are not this benchmark’s. It deletes and changes rows, so give it an empty database.',
      );
    }
    return database;
  } catch (error) {
    await database.end();
    throw error;
  }
}

/** Takes back what the writing requests did. */
export async function resetRows(database: pg.Client): Promise<void> {
  await database.query(`
    delete from "Item" where id > 200000;
    delete from "Order" where id > 50000;
    delete from "Customer" where id > 10000;
    update "Customer" set city = 'City ' || id % 500 where city is distinct from 'City ' || id % 500;
  `);
}

/** Everything the writing requests changed, without the ids, which depend on earlier runs. */
export async function changedRows(database: pg.Client): Promise<unknown> {
  const { rows } = await database.query(`select
    (select json_agg(json_build_array(company, contact, city, country, phone) order by id)
     from "Customer" where id > 10000 or city is distinct from 'City ' || id % 500) customers,
    (select json_agg(json_build_array("customerId", freight, "shipCity", "placedAt" > now() - interval '1 minute', (
       select json_agg(json_build_array(product, quantity, cents) order by product)
       from "Item" i where i."orderId" = o.id
     )) order by id) from "Order" o where id > 50000) orders`);
  return rows[0];
}
