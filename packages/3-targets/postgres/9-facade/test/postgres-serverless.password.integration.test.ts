import {
  createDevDatabase,
  type DevDatabase,
  type PasswordCheckingProxy,
  startPasswordCheckingProxy,
  timeouts,
} from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import postgresServerless from '../src/exports/serverless';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const serverless = postgresServerless({ contract, verifyContractSignature: false });

type Connection = Awaited<ReturnType<typeof serverless.connect>>;

async function selectOne(db: Connection): Promise<unknown> {
  return db.query(db.raw.sql`SELECT 1 AS one`.returnsRow({ one: 'pg/int4@1' }).build()).toArray();
}

function causesOf(error: unknown): unknown[] {
  const causes: unknown[] = [];
  let current: unknown = error;
  while (current instanceof Error && current.cause !== undefined) {
    causes.push(current.cause);
    current = current.cause;
  }
  return causes;
}

describe('postgresServerless().connect() with a password', () => {
  let database: DevDatabase;
  let proxy: PasswordCheckingProxy;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await database.close();
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await proxy.close();
  });

  async function proxyAccepting(accepts: (password: string) => boolean) {
    proxy = await startPasswordCheckingProxy(database.connectionString, accepts);
    return proxy.url;
  }

  it('logs in with what the function returns, calling it on each connect()', async () => {
    const issued: string[] = [];
    const password = async () => {
      const token = `token-${issued.length + 1}`;
      issued.push(token);
      return token;
    };
    const url = await proxyAccepting((given) => given.startsWith('token-'));

    for (const _ of [1, 2]) {
      const db = await serverless.connect({ url, password });
      try {
        expect(await selectOne(db)).toEqual([{ one: 1 }]);
      } finally {
        await db.close();
      }
    }

    expect(issued).toEqual(['token-1', 'token-2']);
    expect(proxy.passwords).toEqual(['token-1', 'token-2']);
  });

  it('logs in with a string password', async () => {
    const url = await proxyAccepting((given) => given === 'string-secret');
    const db = await serverless.connect({ url, password: 'string-secret' });
    try {
      expect(await selectOne(db)).toEqual([{ one: 1 }]);
    } finally {
      await db.close();
    }

    expect(proxy.passwords).toEqual(['string-secret']);
  });

  it('fails connect() with the error of a function that rejects among its causes', async () => {
    const tokenServiceDown = new Error('token service unavailable');
    const url = await proxyAccepting(() => true);

    const failure = await serverless
      .connect({ url, password: () => Promise.reject(tokenServiceDown) })
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ code: 'DRIVER.CONNECTION_FAILED' });
    expect(causesOf(failure)).toContain(tokenServiceDown);
    expect(proxy.passwords).toEqual([]);
  });
});
