/**
 * A view declared in TypeScript with `.sql({ view })`: its stored form is that of `fixtures/view`, whose contract is built from a definition, and a client reads it from the contract object, without `contract emit`.
 */
import pgvector from '@internal/extension-pgvector/pack';
import {
  defineContract,
  fullTextIndex,
  policySelect,
  postgres18,
  postgresDriver,
  rlsEnabled,
  sql,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import declared from './fixtures/declared/generated/contract.json' with { type: 'json' };
import { contract } from './fixtures/declared-relations/contract';
import fromDefinition from './fixtures/view/generated/contract.json' with { type: 'json' };

describe('the stored form', () => {
  it('is that of the same view in a definition, apart from its value object', () => {
    const expected = structuredClone(fromDefinition);
    const { entries } = expected.storage.namespaces.public;
    const { Totals } = expected.domain.namespaces.public.models;
    Reflect.deleteProperty(entries, 'valueObject');
    Reflect.deleteProperty(entries.view.customer_totals.columns, 'address');
    Reflect.deleteProperty(Totals.fields, 'address');
    Reflect.deleteProperty(Totals.storage.fields, 'address');
    expected.storage.storageHash = expect.any(String);
    expect(declared).toEqual(expected);
  });
});

describe('what a target or an extension attaches to a model', () => {
  const capabilities = { requiredCapabilities: [...postgres18, ...postgresDriver] };

  it.each(['policy', 'rls'])('refuses a view with %s', (kind) => {
    const define = () =>
      defineContract(capabilities, ({ field, model, type }) => {
        const Totals = model('Totals', { fields: { total: field.column(type.Int()) } }).sql({
          view: 'totals',
        });
        const entities =
          kind === 'rls'
            ? [rlsEnabled(Totals)]
            : [policySelect(Totals, { name: 'all', roles: [], using: sql`true` })];
        return { models: { Totals }, entities };
      });
    expect(define).toThrow(
      `declare a "${kind}" on model "Totals", which is read from the view "totals". Only a table can have one.`,
    );
  });

  it('refuses a full-text index', () => {
    expect(() =>
      // @ts-expect-error a view has no indexes
      defineContract(capabilities, ({ field, model, type }) => {
        const Totals = model('Totals', { fields: { title: field.column(type.Text()) } }).sql(
          ({ cols }) => ({
            view: 'totals',
            indexes: [fullTextIndex([cols.title], { name: 'search' })],
          }),
        );
        return { models: { Totals } };
      }),
    ).toThrow('states `indexes` in .sql()');
  });

  it('accepts a column type of an extension', () => {
    const built = defineContract(
      { ...capabilities, extensions: { pgvector } },
      ({ field, model, type }) => ({
        models: {
          Near: model('Near', { fields: { v: field.column(type.pgvector.Vector(3)) } }).sql({
            view: 'near',
          }),
        },
      }),
    );
    expect(built.storage.namespaces.public.entries.view.near.columns.v).toMatchObject({
      codecId: 'pg/vector@1',
      typeParams: { length: 3 },
    });
  });
});

describe('a client on the contract that was never emitted', () => {
  let database: DevDatabase;
  const connect = () =>
    postgres({ contract, url: database.connectionString, verifyContractSignature: false });
  let db: ReturnType<typeof connect>;

  beforeAll(async () => {
    database = await createDevDatabase();
    const client = new Client({ connectionString: database.connectionString });
    await client.connect();
    await client.query(`
      create schema reports;
      create table customer (id int primary key, email text not null unique);
      create table "order" (id int primary key, email text not null);
      create table reading (customer_id int, year int, region text, primary key (customer_id, year, region));
      insert into customer values (1, 'a@x'), (2, 'b@x');
      insert into "order" values (1, 'a@x'), (2, 'a@x'), (3, 'gone@x');
      insert into reading values (1, 2025, 'north'), (1, 2026, 'south'), (2, 2026, 'north');
      create view customer_totals as
        select email as customer_email, count(*) as orders from "order" group by email;
      create materialized view reports.yearly as
        select * from (values (2025, 'north', 5::int8), (2026, 'south', 7), (2026, 'north', 9)) as v(year, region, total);
    `);
    await client.end();
    db = connect();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('includes a view by a field that is not the primary key', async () => {
    const rows = await db.orm.public.Customer.select('id')
      .include('totals', (totals) => totals.select('orders'))
      .orderBy((customer) => customer.id.asc())
      .all();
    expect(rows).toEqual([
      { id: 1, totals: { orders: 2n } },
      { id: 2, totals: null },
    ]);
  });

  it('includes from the view, by its unique key, and gives null for a missing row', async () => {
    const rows = await db.orm.public.Totals.select('customerEmail')
      .include('customer', (customer) => customer.select('id'))
      .include('orderRows', (orders) => orders.select('id').orderBy((order) => order.id.asc()))
      .orderBy((totals) => totals.customerEmail.asc())
      .all();
    expect(rows).toEqual([
      { customerEmail: 'a@x', customer: { id: 1 }, orderRows: [{ id: 1 }, { id: 2 }] },
      { customerEmail: 'gone@x', customer: null, orderRows: [{ id: 3 }] },
    ]);
  });

  it('includes a view with a key on two fields through a junction', async () => {
    const rows = await db.orm.public.Customer.select('id')
      .include('reports', (reports) =>
        reports.select('total').orderBy((report) => report.total.asc()),
      )
      .orderBy((customer) => customer.id.asc())
      .all();
    expect(rows).toEqual([
      { id: 1, reports: [{ total: 5n }, { total: 7n }] },
      { id: 2, reports: [{ total: 9n }] },
    ]);
  });

  it('reads the view with the SQL query builder', async () => {
    const plan = db.sql.public.customer_totals.select('customer_email', 'orders').build();
    expect(await db.query(plan)).toHaveLength(2);
  });

  it('refuses a write, in the types and at run time', async () => {
    const row = { customerEmail: 'c@x', orders: 1n };
    // @ts-expect-error nothing writes to a view
    const write = async () => db.orm.public.Totals.create(row);
    await expect(write()).rejects.toMatchObject({
      code: 'ORM.OPERATION_UNSUPPORTED',
      meta: { reason: 'view' },
    });
  });
});
