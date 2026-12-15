import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import postgres from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };
import {
  type PasswordCheckingProxy,
  startPasswordCheckingProxy,
} from './support/password-checking-proxy';

const contract = contractFromJson<Contract>(contractJson);
const options = { contract, verifyContractSignature: false as const };

type Db = ReturnType<typeof postgres<Contract>>;

async function selectOne(db: Db): Promise<unknown> {
  return db.query(db.raw.sql`SELECT 1 AS one`.returnsRow({ one: 'pg/int4@1' }).build()).toArray();
}

function tokens(): { readonly issued: string[]; readonly next: () => Promise<string> } {
  const issued: string[] = [];
  return {
    issued,
    next: async () => {
      const token = `token-${issued.length + 1}`;
      issued.push(token);
      return token;
    },
  };
}

describe('postgres() with a password', () => {
  let database: DevDatabase;
  let proxy: PasswordCheckingProxy;
  let db: Db | undefined;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await database.close();
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await db?.close();
    db = undefined;
    await proxy.close();
  });

  async function proxyAccepting(accepts: (password: string) => boolean) {
    proxy = await startPasswordCheckingProxy(database.connectionString, accepts);
    return proxy.url;
  }

  it('logs in with what the function returns, and calls it again for each new connection', async () => {
    const token = tokens();
    const url = await proxyAccepting((password) => password.startsWith('token-'));
    db = postgres({ ...options, url, password: token.next, poolOptions: { idleTimeoutMillis: 1 } });

    expect(await selectOne(db)).toEqual([{ one: 1 }]);
    await proxy.closedConnections(1);
    expect(await selectOne(db)).toEqual([{ one: 1 }]);

    expect(token.issued).toEqual(['token-1', 'token-2']);
    expect(proxy.passwords).toEqual(['token-1', 'token-2']);
  });

  it('logs in with a synchronous function', async () => {
    const url = await proxyAccepting((password) => password === 'sync-secret');
    db = postgres({ ...options, url, password: () => 'sync-secret' });

    expect(await selectOne(db)).toEqual([{ one: 1 }]);
    expect(proxy.passwords).toEqual(['sync-secret']);
  });

  it('logs in with a string password', async () => {
    const url = await proxyAccepting((password) => password === 'string-secret');
    db = postgres({ ...options, url, password: 'string-secret' });

    expect(await selectOne(db)).toEqual([{ one: 1 }]);
    expect(proxy.passwords).toEqual(['string-secret']);
  });

  it('logs in with the password of a url binding', async () => {
    const url = await proxyAccepting((password) => password === 'binding-secret');
    db = postgres({ ...options, binding: { kind: 'url', url, password: () => 'binding-secret' } });

    expect(await selectOne(db)).toEqual([{ one: 1 }]);
    expect(proxy.passwords).toEqual(['binding-secret']);
  });

  it('logs in with the password given to connect()', async () => {
    const url = await proxyAccepting((password) => password === 'deferred-secret');
    db = postgres(options);
    await db.connect({ url, password: async () => 'deferred-secret' });

    expect(await selectOne(db)).toEqual([{ one: 1 }]);
    expect(proxy.passwords).toEqual(['deferred-secret']);
  });

  it('fails the connection with the error of a function that rejects as its cause', async () => {
    const tokenServiceDown = new Error('token service unavailable');
    const url = await proxyAccepting(() => true);
    db = postgres({ ...options, url, password: () => Promise.reject(tokenServiceDown) });

    const failure = await selectOne(db).catch((error: unknown) => error);

    expect(failure).toMatchObject({ name: 'SqlConnectionError', kind: 'sql_connection' });
    expect(failure).toHaveProperty('cause', tokenServiceDown);
    expect(proxy.passwords).toEqual([]);
  });

  it('fails the connection with the error of a function that throws as its cause', async () => {
    const tokenServiceDown = new Error('token service unavailable');
    const url = await proxyAccepting(() => true);
    db = postgres({
      ...options,
      url,
      password: () => {
        throw tokenServiceDown;
      },
    });

    const failure = await selectOne(db).catch((error: unknown) => error);

    expect(failure).toMatchObject({ name: 'SqlConnectionError', kind: 'sql_connection' });
    expect(failure).toHaveProperty('cause', tokenServiceDown);
    expect(proxy.passwords).toEqual([]);
  });

  it('still applies the settings the url gives', async () => {
    const proxyUrl = new URL(await proxyAccepting((password) => password === 'secret'));
    proxyUrl.searchParams.set('application_name', 'password-check');
    db = postgres({ ...options, url: proxyUrl.toString(), password: () => 'secret' });

    expect(await selectOne(db)).toEqual([{ one: 1 }]);
    expect(proxy.startupParameters).toEqual([
      expect.objectContaining({ application_name: 'password-check' }),
    ]);
  });

  it('still asks for SSL when the url sets sslmode=require', async () => {
    const proxyUrl = new URL(await proxyAccepting(() => true));
    proxyUrl.searchParams.set('sslmode', 'require');
    db = postgres({ ...options, url: proxyUrl.toString(), password: () => 'secret' });

    await expect(selectOne(db)).rejects.toThrow();
    expect(proxy.sslRequests).toBe(1);
  });
});
