import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const seed = readFileSync(join(import.meta.dirname, 'seed.sql'), 'utf8');
const LABEL = `shop benchmark ${createHash('sha256').update(seed).digest('hex').slice(0, 8)}`;
const LOCK = 7467;

/** Connects to the benchmark's database, keeps other runs out of it, and fills it when it is empty. */
export async function openDatabase(): Promise<pg.Client> {
  const url = process.env['SHOP_DATABASE_URL'];
  if (!url) {
    throw new Error(
      'Set SHOP_DATABASE_URL to an empty PostgreSQL database for this benchmark, such as postgresql://postgres@localhost:5432/shop',
    );
  }
  const database = new pg.Client({ connectionString: url, statement_timeout: 60_000 });
  database.on('error', (error) => {
    console.error(`Lost the connection to SHOP_DATABASE_URL: ${error.message}`);
    process.exit(1);
  });
  await database.connect().catch((error) => {
    throw new Error(`Could not connect to SHOP_DATABASE_URL: ${error.message || error.code}`);
  });
  try {
    const lock = await database.query('select pg_try_advisory_lock($1) as taken', [LOCK]);
    if (!lock.rows[0].taken) {
      throw new Error('Another comparison is using this database. Wait until it has finished.');
    }
    const { rows: tables } = await database.query(
      `select obj_description(oid) as label from pg_class
       where relkind in ('r', 'p') and relnamespace::regnamespace::text not in ('pg_catalog', 'information_schema')`,
    );
    if (tables.length === 0) {
      console.error('Filling the empty database');
      await database.query(`begin; ${seed}; comment on table "Customer" is '${LABEL}'; commit;`);
    } else if (!tables.some(({ label }) => label === LABEL)) {
      throw new Error(
        'SHOP_DATABASE_URL names a database that this version of the benchmark did not fill. The benchmark deletes and changes rows, so give it an empty database.',
      );
    }
    return database;
  } catch (error) {
    await database.end();
    throw error;
  }
}

/** Takes back what the writing requests did, so that every round reads the same rows. */
export async function resetRows(database: pg.Client): Promise<void> {
  await database.query(`
    delete from "Item" where id > 200000;
    delete from "Order" where id > 50000;
    delete from "Customer" where id > 10000;
    update "Customer" set city = seeded_city(id) where city is distinct from seeded_city(id);
  `);
  await database.query('vacuum analyze');
}

/** Everything the writing requests changed, without the ids, which depend on earlier runs. */
export async function changedRows(database: pg.Client): Promise<unknown> {
  const { rows } = await database.query(`select
    (select json_agg(json_build_array(company, contact, city, country, phone) order by id)
     from "Customer" where id > 10000 or city is distinct from seeded_city(id)) customers,
    (select json_agg(json_build_array("customerId", freight, "shipCity", "placedAt" > now() - interval '1 minute', (
       select json_agg(json_build_array(product, quantity, cents) order by product)
       from "Item" i where i."orderId" = o.id
     )) order by id) from "Order" o where id > 50000) orders`);
  return rows[0];
}
