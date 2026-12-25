// Measures our own CPU time per call in one process, with three fake backends that answer at once:
//   pool                 a pg pool, under the driver we ship
//   queryOnlyConnection  a SQL driver by someone else, with only the methods the interface requires
//   mongoClient          a MongoDB client, under the driver we ship
// Prints the µs per call and the first answer of every case, as JSON.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createCacheMiddleware } from '@prisma/orm-extension-middleware-cache';
import mongo from '@prisma/orm-mongo/runtime';
import { contractFromJson as mongoContractFromJson } from '@prisma/orm-mongo/static';
import { orm } from '@prisma/orm-postgres/orm-client';
import postgres, { Ea_PostgresRuntimeImpl } from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { MongoClient, ObjectId } from 'mongodb';
import pg from 'pg';
import type { Contract as ArticleContract } from './article.d.ts';
import articleJson from './article.json' with { type: 'json' };
import { withTypes } from './server.ts';
import type { Contract } from './shop.d.ts';
import contractJson from './shop.json' with { type: 'json' };

interface Table {
  readonly columns: string[];
  readonly rows: (string | null)[][];
}

const WARM_UP_PASSES = 3;
const WARM_UP_CALLS = 2000;
const BATCHES = 5;
const CALLS_PER_BATCH = 1000;

const table = (columns: string[], row: (string | null)[], count = 1): Table => ({
  columns,
  rows: Array.from({ length: count }, () => row),
});

const customerRow = ['City 1', 'Company 1', 'Contact 1', 'NL', '1', '+64 1'];
const customers = (count: number) =>
  table(['city', 'company', 'contact', 'country', 'id', 'phone'], customerRow, count);
const orderColumns = ['customerId', 'freight', 'id', 'placedAt', 'shipCity'];
const orderRow = ['1', '1', '1', '2026-12-24 06:50:37.025+00', 'City 1'];
const orderWithRelations = table(
  [...orderColumns, 'customer', 'items'],
  [
    ...orderRow,
    '[{"city" : "City 4", "company" : "Company 4", "contact" : "Contact 4", "country" : "NL", "id" : 4, "phone" : "+64 4"}]',
    '[{"cents" : 109, "id" : 9, "orderId" : 1, "product" : "Product 9", "quantity" : 1}, {"cents" : 110, "id" : 10, "orderId" : 1, "product" : "Product 10", "quantity" : 2}]',
  ],
);
const products = table(['id', 'name', 'tags'], ['1', 'Product 1', '{red,small,"on sale"}'], 50);

let answer = customers(1);

const answerTo = (sql: string) =>
  sql.startsWith('INSERT INTO "public"."Order"') ? table(orderColumns, orderRow) : answer;

const asObjects = ({ columns, rows }: Table) =>
  rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));

const pgClient = Object.assign(new pg.Client(), {
  release() {},
  async query(query: string | { text: string; rowMode?: string }) {
    const { text, rowMode } = typeof query === 'string' ? { text: query } : query;
    const table = answerTo(text);
    return {
      command: 'SELECT',
      rowCount: table.rows.length,
      fields: table.columns.map((name) => ({ name })),
      rows: rowMode === 'array' ? table.rows : asObjects(table),
    };
  },
});
const pool = Object.assign(new pg.Pool(), {
  connect: async () => pgClient,
  query: pgClient.query,
});

const contract = contractFromJson<Contract>(contractJson);
const options = {
  contract,
  binding: { kind: 'pgPool', pool },
  verifyContractSignature: false,
} as const;
const db = postgres(options);
const cached = postgres({ ...options, middleware: [createCacheMiddleware()] });

/** A driver as others write them, with no more than the interface requires: rows come from `query()`. */
const queryOnlyConnection = {
  async *query({ sql }: { sql: string }) {
    yield* JSON.parse(JSON.stringify(asObjects(answerTo(sql))));
  },
  execute: async () => ({ affectedRows: 1 }),
  release: async () => {},
  destroy: async () => {},
  beginTransaction: async () => assert.fail('No case with this driver starts a transaction'),
};
const queryOnlyDb = orm({
  context: db.context,
  runtime: new Ea_PostgresRuntimeImpl({
    context: db.context,
    adapter: db.stack.adapter.create(db.stack),
    driver: {
      ...queryOnlyConnection,
      connect: async () => {},
      acquireConnection: async () => queryOnlyConnection,
      close: async () => {},
    },
    verifyContractSignature: false,
  }),
});

const articles = Array.from({ length: 50 }, (_, i) => ({
  _id: new ObjectId(String(i).padStart(24, '0')),
  title: `Title ${i}`,
  author: `Author ${i}`,
  views: i,
}));
const mongoClient = Object.assign(new MongoClient('mongodb://localhost'), {
  db: () => ({
    collection: () => ({
      async *aggregate() {
        yield* articles;
      },
    }),
  }),
});
const mongoDb = mongo({
  contract: mongoContractFromJson<ArticleContract>(articleJson),
  mongoClient,
  dbName: 'shop',
});

const { Customer, Order, Product } = db.orm.public;
const fiftyCustomers = (collection: typeof Customer, n: number) =>
  collection
    .where((c) => c.id.gt(n))
    .orderBy((c) => c.id.asc())
    .limit(50)
    .all();

interface Case {
  readonly rows: number;
  readonly answer?: Table;
  run(n: number): PromiseLike<unknown>;
}

const cases: Record<string, Case> = {
  customer: { rows: 1, answer: customers(1), run: (n) => Customer.first({ id: n }) },
  customers: { rows: 50, answer: customers(50), run: (n) => fiftyCustomers(Customer, n) },
  loop: {
    rows: 50,
    answer: customers(50),
    run: async (n) => {
      const seen = [];
      for await (const customer of fiftyCustomers(Customer, n)) seen.push(customer);
      return seen;
    },
  },
  order: {
    rows: 1,
    answer: orderWithRelations,
    run: (n) => Order.where({ id: n }).include('customer').include('items').first(),
  },
  signup: {
    rows: 1,
    answer: customers(1),
    run: () =>
      Customer.create({ company: 'x', contact: 'x', city: null, country: 'NL', phone: 'x' }),
  },
  edit: {
    rows: 1,
    answer: customers(1),
    run: (n) => Customer.where({ id: n }).updateFirst({ city: 'City 1' }),
  },
  checkout: {
    rows: 1,
    answer: customers(0),
    run: (n) =>
      Order.create({
        customerId: n,
        placedAt: new Date(),
        freight: 1,
        shipCity: 'City 1',
        items: (i) => i.create([1, 2, 3].map((q) => ({ product: 'x', quantity: q, cents: 1 }))),
      }),
  },
  'products, list column': {
    rows: 50,
    answer: products,
    run: (n) =>
      Product.where((p) => p.id.gt(n))
        .limit(50)
        .all(),
  },
  'customers, cache installed': {
    rows: 50,
    answer: customers(50),
    run: (n) => fiftyCustomers(cached.orm.public.Customer, n),
  },
  'customers, query() only': {
    rows: 50,
    answer: customers(50),
    run: (n) => fiftyCustomers(queryOnlyDb.public.Customer, n),
  },
  'articles, MongoDB': { rows: 50, run: () => mongoDb.orm.articles.limit(50).all() },
};

const cpu = () => {
  const { user, system } = process.cpuUsage();
  return user + system;
};

/** The cases in an order that depends on the seed, so that every build in a round has the same one. */
const seed = process.argv[2] ?? '';
const place = (name: string) =>
  createHash('sha256')
    .update(seed + name)
    .digest('hex');
const inOrder = Object.entries(cases).sort(([a], [b]) => (place(a) < place(b) ? -1 : 1));

const answers: Record<string, unknown> = {};
for (const [name, { rows, answer: table, run }] of inOrder) {
  if (table !== undefined) answer = table;
  const result = await run(1);
  const got = Array.isArray(result) ? result.length : Number(result !== null);
  assert.equal(got, rows, `${name} returned another number of rows`);
  answers[name] = result;
}

// Cases share code, which Node compiles again when another case uses it differently. Several passes
// over all of them settle that before the first one is measured.
for (let pass = 0; pass < WARM_UP_PASSES; pass++) {
  for (const [, { answer: table, run }] of inOrder) {
    if (table !== undefined) answer = table;
    for (let i = 0; i < WARM_UP_CALLS; i++) await run(i);
  }
}

const times: Record<string, number> = {};
for (const [name, { answer: table, run }] of inOrder) {
  if (table !== undefined) answer = table;
  for (let i = 0; i < CALLS_PER_BATCH; i++) await run(i);
  let lowest = Number.POSITIVE_INFINITY;
  for (let batch = 0; batch < BATCHES; batch++) {
    const before = cpu();
    for (let i = 0; i < CALLS_PER_BATCH; i++) await run(i);
    lowest = Math.min(lowest, (cpu() - before) / CALLS_PER_BATCH);
  }
  times[name] = lowest;
}
process.stdout.write(JSON.stringify({ times, answers }, withTypes), () => process.exit(0));
