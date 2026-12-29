import { EventEmitter } from 'node:events';
import { newDb } from 'pg-mem';
import { expect, it } from 'vitest';
import postgres from '../src/runtime/postgres';
import { contractFromJson } from '../src/static/contract-from-json';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

function pgMem() {
  const memory = newDb();
  memory.public.none(`
    create table posts (id int primary key, title text not null, user_id int not null, views int not null);
    insert into posts values (1, 'Hello', 7, 2), (2, 'Bye', 7, 3);
  `);
  return memory.adapters.createPg();
}

/** `postgres()` knows a client by these two functions, which pg-mem's lacks. */
function client() {
  const { Client } = pgMem();
  return Object.assign(new Client(), { escapeIdentifier: String, escapeLiteral: String });
}

/** `postgres()` knows a pool by the counters. A connection that no `connect` event has announced is checked with an empty statement, which pg-mem can't read. */
function pool() {
  const { Pool } = pgMem();
  const memoryPool = new Pool();
  const events = new EventEmitter();
  const connect = memoryPool.connect.bind(memoryPool);
  return Object.assign(memoryPool, {
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
    on: events.on.bind(events),
    connect: async () => {
      const connected = await connect();
      events.emit('connect', connected);
      return connected;
    },
  });
}

const posts = [
  { id: 1, title: 'Hello' },
  { id: 2, title: 'Bye' },
];

it.each([
  ['client', client],
  ['pool', pool],
])('queries without parameters run on a %s of pg-mem without an option', async (_kind, pg) => {
  const db = postgres({
    contract: contractFromJson<Contract>(contractJson),
    pg: pg(),
    verifyContractSignature: false,
  });

  const fromOrm = await db.orm.public.Post.select('id', 'title').all();
  const looped = [];
  for await (const row of db.query(db.sql.public.posts.select('id', 'title').build())) {
    looped.push(row);
  }
  const inTransaction = await db.transaction((tx) =>
    tx.query(tx.sql.public.posts.select('id', 'title').build()),
  );

  expect({ fromOrm, looped, inTransaction }).toEqual({
    fromOrm: posts,
    looped: posts,
    inTransaction: posts,
  });
});
