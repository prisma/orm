import { contractFromJson } from '@internal/postgres/static';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Submittable {
  submit: (...args: unknown[]) => unknown;
  read: (size: number, callback: (error: Error | null, rows: unknown[]) => void) => void;
  close: (callback: (error?: Error | null) => void) => void;
}

const recorded = vi.hoisted(() => ({
  cursorReadSizes: [] as number[],
  bufferedAppReads: 0,
  poolConfigs: [] as unknown[],
}));

vi.mock('pg', () => {
  function isSubmittable(value: unknown): value is Submittable {
    return (
      typeof value === 'object' &&
      value !== null &&
      'submit' in value &&
      typeof value.submit === 'function'
    );
  }

  function query(request: unknown) {
    if (isSubmittable(request)) {
      request.read = (size, callback) => {
        recorded.cursorReadSizes.push(size);
        callback(null, []);
      };
      request.close = (callback) => callback(null);
      return request;
    }
    const text = typeof request === 'string' ? request : (request as { text: string }).text;
    if (text.includes('"profile"')) recorded.bufferedAppReads += 1;
    return Promise.resolve({ rows: [], rowCount: 0 });
  }

  class Pool {
    on = vi.fn().mockReturnThis();
    connect = vi.fn(async () => {
      return { query, release: vi.fn(), on: vi.fn(), off: vi.fn(), removeListener: vi.fn() };
    });
    end = vi.fn().mockResolvedValue(undefined);
    totalCount = 0;
    idleCount = 0;
    waitingCount = 0;
    constructor(config?: unknown) {
      recorded.poolConfigs.push(config);
    }
  }

  class Client {
    on = vi.fn().mockReturnThis();
    escapeIdentifier = vi.fn();
    escapeLiteral = vi.fn();
  }

  return { Pool, Client };
});

import { Client, Pool } from 'pg';
import supabase, { type SupabaseOptions } from '../src/runtime/supabase';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const jwtSecret = 'fixture-jwt-signing-input-not-a-real-credential';
const url = 'postgres://localhost/db';

type ReadOptions = Pick<SupabaseOptions<Contract>, 'url' | 'binding' | 'cursor' | 'poolOptions'>;

async function readProfilesAsAnon(options: ReadOptions): Promise<void> {
  const db = await supabase({ contract, jwtSecret, verifyContractSignature: false, ...options });
  try {
    const anon = db.asAnon();
    await anon.query(anon.sql.public.profile.select('id').build()).toArray();
  } finally {
    await db.close();
  }
}

beforeEach(() => {
  recorded.cursorReadSizes.length = 0;
  recorded.bufferedAppReads = 0;
  recorded.poolConfigs.length = 0;
});

describe('supabase() cursor option', () => {
  it('reads without a cursor by default', async () => {
    await readProfilesAsAnon({ url });

    expect(recorded).toMatchObject({ cursorReadSizes: [], bufferedAppReads: 1 });
  });

  it('reads through a cursor in batches of batchSize', async () => {
    await readProfilesAsAnon({ url, cursor: { batchSize: 500 } });

    expect(recorded).toMatchObject({ cursorReadSizes: [500], bufferedAppReads: 0 });
  });

  it('reads through a cursor in batches of 100 when cursor is {}', async () => {
    await readProfilesAsAnon({ url, cursor: {} });

    expect(recorded.cursorReadSizes).toEqual([100]);
  });

  it('reads the Supabase contract through the same cursor, on the shared driver', async () => {
    const db = await supabase({
      contract,
      jwtSecret,
      url,
      verifyContractSignature: false,
      cursor: { batchSize: 7 },
    });
    try {
      const internal = db.asServiceRole().supabase;
      await internal.query(internal.sql.auth.users.select('id').build()).toArray();
    } finally {
      await db.close();
    }

    expect(recorded.cursorReadSizes).toEqual([7]);
  });

  it('rejects a batchSize that is not a positive integer', async () => {
    await expect(
      supabase({ contract, jwtSecret, url, cursor: { batchSize: 0 } }),
    ).rejects.toMatchObject({
      code: 'RUNTIME.ARGUMENT_INVALID',
      message: 'Invalid cursor option',
      meta: { helper: 'supabase', argument: 'cursor', received: { batchSize: 0 } },
    });
  });
});

describe('supabase() poolOptions', () => {
  it('sizes the pool it creates for a url', async () => {
    await readProfilesAsAnon({ url, poolOptions: { max: 1 } });

    expect(recorded.poolConfigs).toEqual([expect.objectContaining({ max: 1 })]);
  });
});

describe('supabase() binding option', () => {
  it('connects through a url binding', async () => {
    await readProfilesAsAnon({ binding: { kind: 'url', url } });

    expect(recorded.bufferedAppReads).toBe(1);
  });

  it('connects through a pgPool binding and leaves the pool open', async () => {
    const pool = new Pool();

    await readProfilesAsAnon({ binding: { kind: 'pgPool', pool } });

    expect(recorded.bufferedAppReads).toBe(1);
    expect(pool.end).not.toHaveBeenCalled();
  });

  it('rejects a pg.Client, as pg or as a pgClient binding, with one SUPABASE.CONFIG_INVALID error', async () => {
    const client = new Client();
    const binding = { kind: 'pgClient', client } as unknown as NonNullable<ReadOptions['binding']>;
    const pg = client as unknown as Pool;
    const refusal = {
      code: 'SUPABASE.CONFIG_INVALID',
      message: 'Supabase takes a pg.Pool or a url, not a pg.Client',
    };

    await expect(supabase({ contract, jwtSecret, binding })).rejects.toMatchObject(refusal);
    await expect(supabase({ contract, jwtSecret, pg })).rejects.toMatchObject(refusal);
  });

  it.each([
    ['a client that is not an object', 'not-an-object'],
    ['no client', undefined],
  ])(
    'rejects a pgClient binding with %s with SUPABASE.CONFIG_INVALID, before its contents are checked',
    async (_name, client) => {
      const input = { binding: { kind: 'pgClient', client } } as unknown as ReadOptions;

      await expect(supabase({ contract, jwtSecret, ...input })).rejects.toMatchObject({
        code: 'SUPABASE.CONFIG_INVALID',
        message: 'Supabase takes a pg.Pool or a url, not a pg.Client',
      });
    },
  );

  it('rejects a pg object that is neither a pool nor a client with RUNTIME.BINDING_INVALID, as postgres() does', async () => {
    const pg = {} as unknown as Pool;

    await expect(supabase({ contract, jwtSecret, pg })).rejects.toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
    });
  });

  it.each([
    ['pg', { pg: null }, 'Pass a pg.Pool as pg, or pass a connection string as url.'],
    [
      'url',
      { url: null },
      'Pass a postgres:// or postgresql:// connection string as url, and check that the variable it comes from is set.',
    ],
    [
      'binding',
      { binding: null },
      "Pass binding: { kind: 'url', url } or { kind: 'pgPool', pool }.",
    ],
  ])('rejects %s: null with RUNTIME.BINDING_INVALID', async (_name, input, advice) => {
    await expect(
      supabase({ contract, jwtSecret, ...(input as unknown as ReadOptions) }),
    ).rejects.toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      why: expect.any(String),
      nextActions: [{ kind: 'user-choice', label: advice }],
      meta: { receivedType: 'null' },
    });
  });

  it.each([
    ['an object with no kind', {}],
    ['an unknown kind', { kind: 'bogus' }],
    ['an array', []],
  ])(
    'rejects a binding that is %s with RUNTIME.BINDING_INVALID, naming only the kinds Supabase takes',
    async (_name, binding) => {
      const input = { binding } as unknown as ReadOptions;

      const error = await supabase({ contract, jwtSecret, ...input }).catch(
        (caught: unknown) => caught,
      );

      expect(error).toMatchObject({
        code: 'RUNTIME.BINDING_INVALID',
        message: "The binding option must have kind 'url' or 'pgPool'",
        nextActions: [
          {
            kind: 'user-choice',
            label: "Pass binding: { kind: 'url', url } or { kind: 'pgPool', pool }.",
          },
        ],
        meta: { extension: 'supabase' },
      });
    },
  );

  it.each([
    ['a pg that is not an object', { pg: 'pool' }, 'The pg option must be a pg.Pool'],
    [
      'a pg that is neither a pool nor a client',
      { pg: {} },
      'Unable to determine pg binding type from pg input; use binding with explicit kind',
    ],
  ])('rejects %s without offering a pg.Client', async (_name, input, message) => {
    const options = input as unknown as ReadOptions;

    const error = await supabase({ contract, jwtSecret, ...options }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      message,
      meta: { extension: 'supabase' },
    });
    expect(JSON.stringify(Object.getOwnPropertyDescriptors(error))).not.toMatch(/Client/);
  });

  it.each([
    ['an empty url', { kind: 'url', url: '' }, 'Postgres URL must be a non-empty string'],
    [
      'a url with another scheme',
      { kind: 'url', url: 'mysql://user:secret@host/db' },
      'Postgres URL must use postgres:// or postgresql://',
    ],
    [
      'a url that is null',
      { kind: 'url', url: null },
      'The url in the binding option must be a string',
    ],
    [
      'a pool that is missing',
      { kind: 'pgPool', pool: undefined },
      'The pool in the binding option must be a pg.Pool',
    ],
    [
      'a pool that is an object but no pg.Pool',
      { kind: 'pgPool', pool: {} },
      'The pool in the binding option must be a pg.Pool',
    ],
  ])(
    'rejects a binding with %s with RUNTIME.BINDING_INVALID, with no value in the error',
    async (_name, binding, message) => {
      const input = { binding } as unknown as ReadOptions;

      const error = await supabase({ contract, jwtSecret, ...input }).catch(
        (caught: unknown) => caught,
      );

      expect(error).toMatchObject({
        code: 'RUNTIME.BINDING_INVALID',
        message,
        meta: { extension: 'supabase' },
      });
      expect(JSON.stringify(Object.getOwnPropertyDescriptors(error))).not.toContain('secret');
    },
  );

  it('reports the null input, not the input count, when another input is also given', async () => {
    const input = { url: null, pg: new Pool() } as unknown as ReadOptions;

    await expect(supabase({ contract, jwtSecret, ...input })).rejects.toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      message: 'The url option must be a string',
    });
  });

  it('never copies a wrongly typed input into the error', async () => {
    const secret = 's3cret-password';
    const pg = `postgres://user:${secret}@host/db` as unknown as Pool;

    const error = await supabase({ contract, jwtSecret, pg }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      meta: { receivedType: 'string' },
    });
    expect(JSON.stringify(error)).not.toContain(secret);
    expect(String(error)).not.toContain(secret);
    expect(JSON.stringify(Object.getOwnPropertyDescriptors(error))).not.toContain(secret);
  });

  it('rejects more than one binding input with RUNTIME.BINDING_INVALID', async () => {
    await expect(
      supabase({ contract, jwtSecret, url, binding: { kind: 'url', url } }),
    ).rejects.toMatchObject({ code: 'RUNTIME.BINDING_INVALID' });
  });
});
