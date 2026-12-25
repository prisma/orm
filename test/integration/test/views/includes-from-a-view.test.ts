/** Includes from a view on PostgreSQL. */
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Client } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { data, describeIncludesFromAView, type OpenDb } from './includes-from-a-view';
import { contractOf } from './includes-from-a-view-contract';

let database: DevDatabase;

beforeAll(async () => {
  database = await createDevDatabase();
  const client = new Client({ connectionString: database.connectionString });
  await client.connect();
  await client.query(`
    create table customer (id int primary key, name text not null);
    create table "order" (id int primary key, "customerId" int not null, year int not null, price int not null);
    create table label (id int primary key, text text not null);
    create table customer_label ("customerId" int not null, "labelId" int not null, primary key ("customerId", "labelId"));
    create table line_data (n int not null, "customerId" int, year int not null);
    create table node_data (id int not null, "bossId" int);
    ${data}
  `);
  await client.end();
}, timeouts.spinUpPpgDev);

afterAll(() => database?.close(), timeouts.spinUpPpgDev);

describeIncludesFromAView('PostgreSQL', (loading): OpenDb => {
  const db = postgres({
    contract: contractOf(loading),
    url: database.connectionString,
    verifyContractSignature: false,
  });
  return {
    models: db.orm.public,
    inTransaction: (run) => db.transaction((tx) => run(tx.orm.public)),
    close: () => db.close(),
  };
});
