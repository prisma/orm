import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const seed = readFileSync(join(import.meta.dirname, 'seed.sql'), 'utf8');
const LABEL = `shop benchmark ${createHash('sha256').update(seed).digest('hex').slice(0, 8)}`;
const TABLES = ['Customer', 'Order', 'Item'];
const LOCK = 7467;

/** Connects to the benchmark's database, keeps other runs out of it, and fills it when it is empty. */
export async function openDatabase(): Promise<pg.Client> {
  const url = process.env['SHOP_DATABASE_URL'];
  if (!url) {
    throw new Error(
      'Set SHOP_DATABASE_URL to an empty PostgreSQL database for this benchmark, such as postgresql://postgres@localhost:5432/shop',
    );
  }
  const database = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 60_000,
    // PostgreSQL applies the limit above, and this one also holds when PostgreSQL is frozen.
    query_timeout: 65_000,
  });
  database.on('error', (error) => {
    console.error(`Lost the connection to SHOP_DATABASE_URL: ${error.message}`);
    process.exit(1);
  });
  await database.connect().catch((error) => {
    throw new Error(`Could not connect to SHOP_DATABASE_URL: ${error.message || error.code}`);
  });
  const lock = await database.query('select pg_try_advisory_lock($1) as taken', [LOCK]);
  if (!lock.rows[0].taken) {
    throw new Error('Another comparison is using this database. Wait until it has finished.');
  }
  const { rows: tables } = await database.query(
    `select from pg_class where relkind in ('r', 'p')
     and relnamespace::regnamespace::text not in ('pg_catalog', 'information_schema') limit 1`,
  );
  if (tables.length === 0) {
    console.error('Filling the empty database');
    const labels = TABLES.map((name) => `comment on table "${name}" is '${LABEL}'`);
    await database.query(`begin; ${seed}; ${labels.join('; ')}; commit;`);
  }
  await requireOwnTables(database);
  return database;
}

/** Some clients name the schema `public` and others don't, so both have to lead to our tables. */
async function requireOwnTables(database: pg.Client): Promise<void> {
  const { rows } = await database.query(
    `select from unnest($1::text[]) name
     where to_regclass(quote_ident(name)) = to_regclass('public.' || quote_ident(name))
     and obj_description(to_regclass(quote_ident(name)), 'pg_class') = $2`,
    [TABLES, LABEL],
  );
  if (rows.length < TABLES.length) {
    throw new Error(
      'SHOP_DATABASE_URL names a database that this version of the benchmark did not fill. The benchmark deletes and changes rows, so give it an empty database.',
    );
  }
}

async function query(database: pg.Client, sql: string) {
  return database.query(sql).catch((error) => {
    throw new Error(`The database at SHOP_DATABASE_URL failed: ${error.message}`);
  });
}

/** Takes back what the writing requests did, so that every round reads the same rows. */
export async function resetRows(database: pg.Client): Promise<void> {
  await query(
    database,
    `
    delete from "Item" where id > 200000;
    delete from "Order" where id > 50000;
    delete from "Customer" where id > 10000;
    update "Customer" set city = seeded_city(id) where city is distinct from seeded_city(id);
  `,
  );
  await query(database, 'vacuum analyze "Customer", "Order", "Item"');
}

/** The rows that each writing request stored, without the ids, which depend on earlier runs. */
export async function storedRows(database: pg.Client): Promise<Record<string, unknown>> {
  const { rows } = await query(
    database,
    `select
    (select json_agg(json_build_array(company, contact, city, country, phone) order by company)
     from "Customer" where id > 10000) signup,
    (select json_agg(c order by id)
     from "Customer" c where id <= 10000 and city is distinct from seeded_city(id)) edit,
    (select json_agg(json_build_array("customerId", freight, "shipCity",
       "placedAt" between now() - interval '1 minute' and now() + interval '1 minute', (
         select json_agg(json_build_array(product, quantity, cents) order by product)
         from "Item" i where i."orderId" = o.id
     )) order by "customerId") from "Order" o where id > 50000) checkout`,
  );
  return rows[0];
}
