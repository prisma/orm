import { newDb } from 'pg-mem';
import { expect, it } from 'vitest';
import postgres from '../src/runtime/postgres';
import { contractFromJson } from '../src/static/contract-from-json';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

function clientOnPgMem() {
  const memory = newDb();
  memory.public.none(`
    create table posts (id int primary key, title text not null, user_id int not null, views int not null);
    insert into posts values (1, 'Hello', 7, 2), (2, 'Bye', 7, 3);
  `);
  const { Client } = memory.adapters.createPg();
  return postgres({
    contract: contractFromJson<Contract>(contractJson),
    // `postgres()` knows a client by these two functions, which pg-mem's lacks.
    pg: Object.assign(new Client(), { escapeIdentifier: String, escapeLiteral: String }),
    verifyContractSignature: false,
  });
}

const posts = [
  { id: 1, title: 'Hello' },
  { id: 2, title: 'Bye' },
];

it('a query without parameters runs on pg-mem without an option', async () => {
  const db = clientOnPgMem();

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
