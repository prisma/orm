/** A view declared in a Prisma schema: it stores what the same view in TypeScript stores, `contract print` writes it back, and a client reads it. */

import type { Contract } from '@internal/contract/types';
import {
  defineContract,
  enumType,
  member,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  printAndReadBack,
  printContract,
  readPsl,
  serializedWithoutCapabilities,
} from '../psl-print/print-and-read-back';

const requiredCapabilities = [...postgres18, ...postgresDriver];

const Mood = enumType(
  'Mood',
  { codecId: 'pg/text@1' } as const,
  member('Calm', 'calm'),
  member('Busy', 'busy'),
);

/** Everything a view may state that both languages have, apart from the value object of `fixtures/view`. */
const inTypeScript = (joined: readonly ['year', 'region'] | readonly ['region', 'year']) =>
  defineContract(
    { requiredCapabilities, namespaces: ['reports'] },
    ({ field, model, rel, type }) => {
      const Customer = model('Customer', {
        fields: { id: field.column(type.Int()).id(), email: field.column(type.String()).unique() },
      });
      const Order = model('Order', {
        fields: { id: field.column(type.Int()).id(), email: field.column(type.String()) },
      });
      const Totals = model('Totals', {
        fields: {
          customerEmail: field.column(type.String()).unique().column('customer_email'),
          orders: field.column(type.BigInt()),
          spent: field.column(type.Decimal()).optional(),
          lastOrder: field.column(type.DateTime()).optional().column('last_order'),
          mood: field.namedType(Mood),
          products: field.column(type.String()).many(),
        },
        relations: {
          customer: rel.belongsTo(Customer, { from: 'customerEmail', to: 'email', optional: true }),
          orderRows: rel.hasMany(Order, { by: 'email' }),
        },
      }).sql({ view: 'customer_totals' });
      const Yearly = model('Yearly', {
        namespace: 'reports',
        fields: {
          year: field.column(type.Int()),
          region: field.column(type.String()),
          total: field.column(type.BigInt()),
        },
      })
        .attributes(({ fields, constraints }) => ({
          uniques: [constraints.unique([fields.year, fields.region])],
        }))
        .sql({ view: 'yearly', control: 'observed' });
      const Reading = model('Reading', {
        fields: {
          customerId: field.column(type.Int()).column('customer_id'),
          year: field.column(type.Int()),
          region: field.column(type.String()),
        },
        relations: {
          customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id' }).sql({ fk: {} }),
          report: rel.belongsTo(Yearly, {
            from: ['year', 'region'],
            to: ['year', 'region'],
            optional: true,
          }),
        },
      }).attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.customerId, fields.year, fields.region]),
      }));
      return {
        enums: { Mood },
        models: {
          Customer: Customer.relations({
            totals: rel.hasOne(Totals, { by: 'customerEmail', localFields: 'email' }),
            reports: rel.manyToMany(Yearly, {
              through: Reading,
              from: 'customerId',
              to: joined,
              targetFields: joined,
            }),
          }).sql({ table: 'customer' }),
          Order: Order.relations({
            totals: rel.belongsTo(Totals, { from: 'email', to: 'customerEmail', optional: true }),
          }).sql({ table: 'order' }),
          Reading: Reading.sql({ table: 'reading' }),
          Totals,
          Yearly: Yearly.relations({
            customers: rel.manyToMany(Customer, {
              through: Reading,
              from: ['year', 'region'],
              to: 'customerId',
              localFields: ['year', 'region'],
            }),
          }),
        },
      };
    },
  );

const inSchema = `// use prisma-8

enum Mood {
  Calm = "calm"
  Busy = "busy"
}

model Customer {
  id      Int              @id
  email   String           @unique
  totals  Totals?
  reports reports.Yearly[]

  @@map("customer")
}

model Order {
  id     Int     @id
  email  String
  totals Totals? @relation(fields: [email], references: [customerEmail])

  @@map("order")
}

model Reading {
  customerId Int             @map("customer_id")
  year       Int
  region     String
  customer   Customer        @relation(fields: [customerId], references: [id])
  report     reports.Yearly? @relation(fields: [year, region], references: [year, region])

  @@id([customerId, year, region])
  @@map("reading")
}

model Totals {
  customerEmail String    @unique @map("customer_email")
  orders        BigInt
  spent         Decimal?
  lastOrder     DateTime? @map("last_order")
  mood          Mood
  products      String[]
  customer      Customer? @relation(fields: [customerEmail], references: [email])
  orderRows     Order[]

  @@map("customer_totals")
  @@view
}

namespace reports {
  model Yearly {
    year      Int
    region    String
    total     BigInt
    customers Customer[]

    @@unique([region, year])
    @@map("yearly")
    @@view
    @@control(observed)
  }
}
`;

let contract: Contract<SqlStorage>;

beforeAll(async () => {
  contract = await readPsl(inSchema);
});

describe('a view in a Prisma schema', () => {
  it('stores what the same view in TypeScript stores', () => {
    const declared = inTypeScript(['year', 'region']);
    expect(serializedWithoutCapabilities(contract)).toEqual(
      serializedWithoutCapabilities(declared),
    );
    expect(contract.storage.storageHash).toBe(declared.storage.storageHash);
    expect(contract.profileHash).toBe(declared.profileHash);
  });

  it('is printed as a schema that stores the same', async () => {
    const readBack = await printAndReadBack(contract);
    expect(serializedWithoutCapabilities(readBack)).toEqual(
      serializedWithoutCapabilities(contract),
    );
    expect(readBack.storage.storageHash).toBe(contract.storage.storageHash);
  });

  it('refuses to print a many-to-many relation whose order the schema would lose', () => {
    expect(() => printContract(inTypeScript(['region', 'year']))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        message: expect.stringContaining(
          'it does not join the fields that the relations of its junction model "Reading" name, or names them in another order',
        ),
        meta: { model: 'Customer', field: 'reports', reason: 'join' },
      }),
    );
  });
});

describe('a view with two relations over the same fields', () => {
  it('is refused, because a schema reads the second as a many-to-many relation without a name', () => {
    const twice = defineContract({ requiredCapabilities }, ({ field, model, rel, type }) => {
      const Customer = model('Customer', { fields: { id: field.column(type.Int()).id() } });
      const Totals = model('Totals', {
        fields: { customerId: field.column(type.Int()) },
        relations: {
          customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
        },
      }).sql({ view: 'totals' });
      return {
        models: {
          Customer: Customer.relations({
            first: rel.hasMany(Totals, { by: 'customerId' }),
            second: rel.hasMany(Totals, { by: 'customerId' }),
          }),
          Totals,
        },
      };
    });
    expect(() => printContract(twice)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        meta: { model: 'Customer', field: 'second' },
      }),
    );
  });

  it('is printed when each has a relation of the view as its other side', async () => {
    const paired = await readPsl(`// use prisma-8

model Customer {
  id     Int      @id
  first  Totals[] @relation("First")
  second Totals[] @relation("Second")
}

model Totals {
  customerId Int
  one        Customer? @relation("First", fields: [customerId], references: [id])
  two        Customer? @relation("Second", fields: [customerId], references: [id])

  @@view
}
`);
    expect(serializedWithoutCapabilities(await printAndReadBack(paired))).toEqual(
      serializedWithoutCapabilities(paired),
    );
  });
});

describe('a client on it', () => {
  let database: DevDatabase;
  const connect = () =>
    postgres({
      contract: inTypeScript(['year', 'region']),
      url: database.connectionString,
      verifyContractSignature: false,
    });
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
      insert into "order" values (1, 'a@x'), (2, 'b@x');
      insert into reading values (1, 2025, 'north'), (1, 2026, 'south'), (2, 2026, 'north');
      create view customer_totals as
        select email as customer_email, count(*) as orders, null::numeric as spent,
          null::timestamptz(3) as last_order, 'calm' as mood, array['pen'] as products
        from "order" where email = 'a@x' group by email;
      create view reports.yearly as
        select * from (values (2025, 'north', 5::int8), (2026, 'south', 7), (2026, 'north', 9)) as v(year, region, total);
    `);
    await client.end();
    db = connect();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('reads the many-to-many relation from both sides, and null where the view has no row', async () => {
    const customers = await db.orm.public.Customer.select('id')
      .include('totals', (totals) => totals.select('orders', 'products'))
      .include('reports', (reports) =>
        reports.select('total').orderBy((report) => report.total.asc()),
      )
      .orderBy((customer) => customer.id.asc())
      .all();
    expect(customers).toEqual([
      { id: 1, totals: { orders: 1n, products: ['pen'] }, reports: [{ total: 5n }, { total: 7n }] },
      { id: 2, totals: null, reports: [{ total: 9n }] },
    ]);
    const reports = await db.orm.reports.Yearly.select('total')
      .include('customers', (customer) => customer.select('id'))
      .orderBy((report) => report.total.asc())
      .all();
    expect(reports).toEqual([
      { total: 5n, customers: [{ id: 1 }] },
      { total: 7n, customers: [{ id: 1 }] },
      { total: 9n, customers: [{ id: 2 }] },
    ]);
  });
});
