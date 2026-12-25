// Measures our own CPU time per call in one process, with three fake backends that answer at once:
//   pool                 a pg pool, under the driver we ship
//   queryOnlyConnection  a SQL driver by someone else, with only the methods the interface requires
//   mongoClient          a MongoDB client, under the driver we ship
// Prints the µs per call and the first answer of every case, as JSON.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { createCacheMiddleware } from '@prisma/orm-extension-middleware-cache';
import { blindCast } from '@prisma/orm-framework/utils/casts';
import mongo from '@prisma/orm-mongo/runtime';
import { contractFromJson as mongoContractFromJson } from '@prisma/orm-mongo/static';
import { orm } from '@prisma/orm-postgres/orm-client';
import postgres, { Ea_PostgresRuntimeImpl } from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { MongoClient, ObjectId } from 'mongodb';
import pg from 'pg';
import type { Contract as ArticleContract } from './article.d.ts';
import articleJson from './article.json' with { type: 'json' };
import { requestsOf } from './prisma8-requests.ts';
import { withTypes } from './server.ts';
import type { Contract } from './shop.d.ts';
import contractJson from './shop.json' with { type: 'json' };

type Row = Record<string, string | null>;

interface Table {
  readonly columns: string[];
  readonly objects: Row[];
  readonly arrays: (string | null)[][];
}

const WARM_UP_PASSES = 3;
const WARM_UP_CALLS = 2000;
const MEASURED_CALLS = 5000;

const table = (row: Row, count = 1): Table => ({
  columns: Object.keys(row),
  objects: Array.from({ length: count }, () => row),
  arrays: Array.from({ length: count }, () => Object.values(row)),
});

const customer = {
  city: 'City 1',
  company: 'Company 1',
  contact: 'Contact 1',
  country: 'NL',
  id: '1',
  phone: '+64 1',
};
const order = {
  customerId: '1',
  freight: '1',
  id: '1',
  placedAt: '2026-12-24 06:50:37.025+00',
  shipCity: 'City 1',
};
const items = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    cents: 109,
    id: i + 1,
    orderId: 1,
    product: `Product ${i}`,
    quantity: 1,
  }));
const orders = Array.from({ length: 5 }, (_, i) => ({
  customerId: 1,
  freight: 1,
  id: i + 1,
  placedAt: '2026-12-24T06:50:37.025+00:00',
  shipCity: 'City 1',
  items: items(4),
}));

let answer = table(customer);

const answerTo = (sql: string) =>
  sql.startsWith('INSERT INTO "public"."Order"') ? table(order) : answer;

// Both ways of reading rows get fresh copies of ready-made ones, so that a driver which changes
// from one way to the other isn't credited with work that this fake stopped doing.
const pgClient = Object.assign(new pg.Client(), {
  release() {},
  async query(query: string | { text: string; rowMode?: string }) {
    const { text, rowMode } = typeof query === 'string' ? { text: query } : query;
    assert.ok(
      typeof query === 'string' || !('submit' in query),
      'This fake pg client cannot run a query object of your own. Judge that change with pnpm compare.',
    );
    const { columns, objects, arrays } = answerTo(text);
    return {
      command: 'SELECT',
      rowCount: objects.length,
      fields: columns.map((name) => ({ name })),
      rows:
        rowMode === 'array' ? arrays.map((row) => row.slice()) : objects.map((row) => ({ ...row })),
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
  async *query<T>({ sql }: { sql: string }): AsyncIterable<T> {
    for (const row of answerTo(sql).objects) {
      yield blindCast<T, 'the caller names the type of the rows, as with every driver'>({ ...row });
    }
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
        for (const article of articles) yield { ...article };
      },
    }),
  }),
});
const mongoDb = mongo({
  contract: mongoContractFromJson<ArticleContract>(articleJson),
  mongoClient,
  dbName: 'shop',
});

interface Case {
  readonly answer?: Table;
  run(n: number): PromiseLike<unknown>;
}

const { Product } = db.orm.public;
const shop = requestsOf(db.orm.public);
const cases: Record<string, Case> = {
  customer: { answer: table(customer), run: shop.customer },
  customers: { answer: table(customer, 50), run: shop.customers },
  names: { answer: table({ id: '1', company: 'Company 1', city: null }, 50), run: shop.names },
  export: { answer: table(customer, 500), run: shop.export },
  loop: { answer: table(customer, 500), run: shop.loop },
  order: {
    answer: table({
      ...order,
      customer: JSON.stringify([{ ...customer, id: 1 }]),
      items: JSON.stringify(items(4)),
    }),
    run: shop.order,
  },
  account: { answer: table({ ...customer, orders: JSON.stringify(orders) }), run: shop.account },
  signup: { answer: table(customer), run: shop.signup },
  edit: { answer: table(customer), run: shop.edit },
  checkout: { answer: table(customer, 0), run: shop.checkout },
  'products, list column': {
    answer: table({ id: '1', name: 'Product 1', tags: '{red,small,"on sale"}' }, 50),
    run: (n) =>
      Product.where((p) => p.id.gt(n))
        .limit(50)
        .all(),
  },
  'customers, cache installed': {
    answer: table(customer, 50),
    run: requestsOf(cached.orm.public).customers,
  },
  'customers, query() only': {
    answer: table(customer, 50),
    run: requestsOf(queryOnlyDb.public).customers,
  },
  'articles, MongoDB': { run: () => mongoDb.orm.articles.limit(50).all() },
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

/** Calls a case many times, or a tenth as often when it reads hundreds of rows. */
async function repeat({ answer: table = answer, run }: Case, calls: number): Promise<number> {
  // The calls never wait, so without this Node wouldn't notice the end of stdin.
  await setImmediate();
  answer = table;
  const count = table.objects.length > 100 ? calls / 10 : calls;
  for (let i = 0; i < count; i++) await run(i);
  return count;
}

// The command that started this process holds its stdin open, so the process ends with it.
process.stdin.resume().on('end', () => process.exit());

const answers: Record<string, unknown> = {};
for (const [name, { answer: table = answer, run }] of inOrder) {
  answer = table;
  answers[name] = await run(1);
  assert.ok(answers[name], `${name} returned nothing`);
}

// Cases share code, which Node compiles again when another case uses it differently. Several passes
// over all of them settle that before the first one is measured.
for (let pass = 0; pass < WARM_UP_PASSES; pass++) {
  for (const [, each] of inOrder) await repeat(each, WARM_UP_CALLS);
}

// The time covers all calls, not the cheapest of them, because collecting the memory that earlier
// calls left behind is part of what a call costs.
const times: Record<string, number> = {};
for (const [name, each] of inOrder) {
  await repeat(each, WARM_UP_CALLS / 2);
  const before = cpu();
  const count = await repeat(each, MEASURED_CALLS);
  times[name] = (cpu() - before) / count;
}
process.stdout.write(JSON.stringify({ times, answers }, withTypes), () => process.exit(0));
