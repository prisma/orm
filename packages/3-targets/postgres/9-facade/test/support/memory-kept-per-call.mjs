/**
 * Prints, for each case, how many bytes each finished query still keeps in use until a full garbage collection. The database is a stand-in that answers on a later turn of the event loop. The ORM and SQL builder cases replace pg's client by one that keeps nothing, and the driver cases run pg's own.
 *
 * It measures the built packages, so run `pnpm build` after a change to the source. To measure one case only, pass its name as the argument.
 */
import { constants, PerformanceObserver } from 'node:perf_hooks';
import { getHeapSpaceStatistics } from 'node:v8';
import postgresDriver from '@internal/driver-postgres/runtime';
import postgres from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import pg from 'pg';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };
import { clientOfStandInServer } from './stand-in-server.mjs';

const warmUpCalls = 5_000;
const windows = 8;
const callsPerWindow = 2_000;
const concurrency = 10;
const ballastObjects = 300_000;
const longLivedSpaces = new Set([
  'old_space',
  'large_object_space',
  'trusted_space',
  'trusted_large_object_space',
]);

const post = { id: 1, title: 'Hello', user_id: 1, views: 0 };
const comment = { id: 1, body: 'Hi', post_id: 1 };

function answerTo(request) {
  const { text, rowMode } = typeof request === 'string' ? { text: request } : request;
  const command = text.split(' ', 1)[0];
  const row = text.startsWith('INSERT INTO "public"."comments"')
    ? comment
    : { ...post, comments: JSON.stringify([comment]) };
  const rows = ['SELECT', 'INSERT', 'UPDATE'].includes(command) ? [row] : [];
  return {
    command,
    rowCount: rows.length,
    fields: Object.keys(row).map((name) => ({ name })),
    rows: rowMode === 'array' ? rows.map(Object.values) : rows,
  };
}

const idleClients = [];

/** The driver takes a client whose class has these two methods for one of pg, and asks it for rows as lists. */
class StandInClient {
  query(request) {
    return new Promise((resolve) => setImmediate(() => resolve(answerTo(request))));
  }
  getTypeParser() {}
  on() {}
  once() {}
  off() {}
  removeListener() {}
  release() {
    idleClients.push(this);
  }
}

const pool = new pg.Pool({ max: concurrency });
pool.connect = async () => idleClients.pop() ?? new StandInClient();

const db = postgres({
  contract: contractFromJson(contractJson),
  pg: pool,
  verifyContractSignature: false,
});
const { Post } = db.orm.public;

const rowsPerStatement = 50;
const driversOnPg = (options) =>
  Promise.all(
    Array.from({ length: concurrency }, async () => {
      const driver = postgresDriver.create({ cursor: { disabled: true } });
      const client = await clientOfStandInServer(rowsPerStatement, options);
      await driver.connect({ kind: 'pgClient', client, ownedByDriver: false });
      return driver;
    }),
  );
const pgClients = await driversOnPg();
const pgClientsWithTimeout = await driversOnPg({ query_timeout: 60_000 });
const statement = (id) => ({ sql: 'select * from things where id = $1', params: [id] });
const driverFor = (id) => pgClients[id % concurrency];

const cases = {
  read: (id) => Post.where((p) => p.id.eq(id)).first(),
  write: (id) => Post.where({ id }).updateFirst({ title: 'Hello' }),
  transaction: (id) => db.transaction((tx) => tx.orm.public.Post.first({ id })),
  transactionWithTimeout: (id) =>
    db.transaction((tx) => tx.orm.public.Post.first({ id }), { timeout: 60_000 }),
  include: (id) => Post.where({ id }).include('comments').all(),
  nestedCreate: (id) =>
    Post.create({
      id,
      title: 'Hello',
      userId: 1,
      views: 0,
      comments: (comments) => comments.create([{ id, body: 'Hi' }]),
    }),
  sqlBuilderLoop: async (id) => {
    const plan = db.sql.public.posts
      .select('id', 'title')
      .where((p, fns) => fns.eq(p.id, id))
      .build();
    for await (const row of db.query(plan)) row.title.length;
  },
  aggregate: () => Post.aggregate((a) => ({ id: a.count(), views: a.sum('views') })),
  groupedAggregate: () =>
    Post.groupBy('userId')
      .having((having) => having.count().gt(1))
      .aggregate((a) => ({ id: a.count() })),
  driverQueryAll: (id) => driverFor(id).queryAll(statement(id)),
  driverQueryAllWithTimeout: (id) => pgClientsWithTimeout[id % concurrency].queryAll(statement(id)),
  driverQuery: async (id) => {
    for await (const row of driverFor(id).query(statement(id))) row.column0.length;
  },
  driverExecute: (id) => driverFor(id).execute(statement(id)),
};

let fullCollections = 0;
new PerformanceObserver((list) => {
  for (const { detail } of list.getEntries()) {
    if (detail.kind !== constants.NODE_PERFORMANCE_GC_MINOR) fullCollections++;
  }
}).observe({ entryTypes: ['gc'] });

function longLivedBytes() {
  return getHeapSpaceStatistics()
    .filter(({ space_name }) => longLivedSpaces.has(space_name))
    .reduce((total, { space_used_size }) => total + space_used_size, 0);
}

async function runCalls(call, count) {
  let started = 0;
  const caller = async () => {
    while (started < count) await call((started++ % 1_000) + 1);
  };
  await Promise.all(Array.from({ length: concurrency }, caller));
}

const observerDelivery = () => new Promise((resolve) => setTimeout(resolve, 5));

async function measure(call) {
  await runCalls(call, warmUpCalls);
  const kept = [];
  for (let window = 0; window < windows; window++) {
    await observerDelivery();
    const collectionsBefore = fullCollections;
    const bytesBefore = longLivedBytes();
    await runCalls(call, callsPerWindow);
    const bytesAfter = longLivedBytes();
    await observerDelivery();
    if (fullCollections === collectionsBefore) {
      kept.push((bytesAfter - bytesBefore) / callsPerWindow);
    }
  }
  return kept;
}

// Objects that stay alive make the heap large, so full collections are rare.
globalThis.ballast = Array.from({ length: ballastObjects }, (_, index) => ({ index }));

const onlyCase = process.argv[2];
if (onlyCase !== undefined && !Object.hasOwn(cases, onlyCase)) {
  console.error(`No case is called ${onlyCase}. The cases are: ${Object.keys(cases).join(', ')}`);
  process.exit(1);
}
const results = {};
for (const [name, call] of Object.entries(cases)) {
  if (onlyCase === undefined || onlyCase === name) results[name] = await measure(call);
}
process.stdout.write(JSON.stringify(results), () => process.exit(0));
