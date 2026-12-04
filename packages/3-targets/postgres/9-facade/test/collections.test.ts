import { Collection } from '@internal/sql-orm-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from './fixtures/generated/contract';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

const statements = vi.hoisted(() => [] as string[]);

vi.mock('pg', async () => {
  const { EventEmitter } = await import('node:events');
  const query = vi.fn(async (request: string | { readonly text: string }) => {
    statements.push(typeof request === 'string' ? request : request.text);
    return { rows: [], rowCount: 0 };
  });
  /** Opens a client on each checkout and, as pg-pool does, emits `connect` for it. */
  class Pool extends EventEmitter {
    connect = vi.fn(async () => {
      const client = { query, release: vi.fn(), on: vi.fn(), off: vi.fn() };
      this.emit('connect', client);
      return client;
    });
    end = vi.fn().mockResolvedValue(undefined);
    totalCount = 0;
    idleCount = 0;
    waitingCount = 0;
  }
  class Client {
    on = vi.fn().mockReturnThis();
    connect = vi.fn().mockResolvedValue(undefined);
    query = query;
    end = vi.fn().mockResolvedValue(undefined);
    release = vi.fn();
  }
  return { Pool, Client };
});

import postgres from '../src/exports/runtime';
import postgresServerless from '../src/exports/serverless';
import { contractFromJson } from '../src/exports/static';

class PostCollection extends Collection<Contract, 'Post'> {
  titled(title: string) {
    return this.where({ title });
  }
}

const contract = contractFromJson<Contract>(fixtureContractJson);
const collections = { Post: PostCollection };
const url = 'postgres://localhost:5432/db';

const titledSelect =
  'SELECT "posts"."id" AS "id", "posts"."title" AS "title", "posts"."user_id" AS "user_id", "posts"."views" AS "views" FROM "public"."posts" WHERE ("posts"."title" = $1)';

afterEach(() => {
  statements.length = 0;
});

describe('a postgres client with custom collection classes', () => {
  it('runs a class method on db.orm', async () => {
    const db = postgres({ contract, url, verifyContractSignature: false, collections });

    await db.orm.public.Post.titled('Hello').all();
    await db.close();

    expect({ collection: db.orm.public.Post instanceof PostCollection, statements }).toEqual({
      collection: true,
      statements: [titledSelect],
    });
  });

  it('runs a class method on tx.orm, and keeps the class through a row lock', async () => {
    const db = postgres({ contract, url, verifyContractSignature: false, collections });

    const isPostCollection = await db.transaction(async (tx) => {
      await tx.orm.public.Post.titled('Hello').forUpdate().all();
      return tx.orm.public.Post.titled('Hello').forUpdate() instanceof PostCollection;
    });
    await db.close();

    expect({ isPostCollection, statements }).toEqual({
      isPostCollection: true,
      statements: ['BEGIN', `${titledSelect} FOR UPDATE OF "posts"`, 'COMMIT'],
    });
  });
});

describe('a client given a class for a model the contract does not have', () => {
  it('postgres() rejects it when it is created', () => {
    expect(() => postgres({ contract, url, collections: { NotAModel: PostCollection } })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining("No model found for custom collection 'NotAModel'"),
      }),
    );
  });

  it('postgresServerless() rejects it when it is created', () => {
    expect(() =>
      postgresServerless({ contract, collections: { NotAModel: PostCollection } }),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining("No model found for custom collection 'NotAModel'"),
      }),
    );
  });
});

describe('a serverless client with custom collection classes', () => {
  it('runs a class method on a connection and on its transactions', async () => {
    const serverless = postgresServerless({
      contract,
      verifyContractSignature: false,
      collections,
    });
    await using db = await serverless.connect({ url });

    await db.orm.public.Post.titled('Hello').all();
    await db.transaction(async (tx) => tx.orm.public.Post.titled('Hello').all());

    expect({
      onConnection: statements.at(-4),
      inTransaction: statements.slice(-3),
    }).toEqual({ onConnection: titledSelect, inTransaction: ['BEGIN', titledSelect, 'COMMIT'] });
  });
});
