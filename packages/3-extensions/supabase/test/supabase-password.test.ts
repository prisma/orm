import { contractFromJson } from '@internal/postgres/static';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { type SupabaseOptions, supabase } from '../src/exports/runtime';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };
import { fixtureJwt } from './fixtures/example-app/db';

const contract = contractFromJson<Contract>(contractJson);
const secret = 'hunter2-secret';

async function refusalOf(options: Record<string, unknown>): Promise<unknown> {
  return (async () =>
    supabase({
      contract,
      jwtSecret: fixtureJwt,
      ...options,
    } as unknown as SupabaseOptions<Contract>))().catch((error: unknown) => error);
}

function visibleTextOf(error: unknown): string {
  const { message, why, nextActions, meta } = error as {
    message?: string;
    why?: string;
    nextActions?: unknown;
    meta?: unknown;
  };
  return JSON.stringify({ message, why, nextActions, meta });
}

describe('supabase() refuses a password', () => {
  it('next to a pg.Pool, as the supabase extension', async () => {
    const pool = new Pool();
    const error = await refusalOf({ pg: pool, password: secret });

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      message: 'The password option is taken only with a url',
      meta: { extension: 'supabase', reason: 'password without url' },
    });
    expect(visibleTextOf(error)).not.toContain(secret);
    await pool.end();
  });

  it('inside a pgPool binding, naming only the binding kinds supabase takes', async () => {
    const pool = new Pool();
    const error = await refusalOf({ binding: { kind: 'pgPool', pool, password: secret } });

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      message: "The binding option takes a password only with kind 'url'",
      meta: { extension: 'supabase', reason: 'password without url', receivedKind: 'pgPool' },
    });
    expect(visibleTextOf(error)).not.toContain(secret);
    expect(visibleTextOf(error)).not.toContain('pgClient');
    await pool.end();
  });

  it('without a database input', async () => {
    const error = await refusalOf({ password: secret });

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      meta: { extension: 'supabase', reason: 'password without url' },
    });
  });

  it('next to a url that has one, without either password or the url in the error', async () => {
    const error = await refusalOf({
      url: 'postgres://app:url-secret@db.example.com/app',
      password: secret,
    });

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      meta: { extension: 'supabase', reason: 'password in url and password option' },
    });
    for (const value of [secret, 'url-secret', 'db.example.com']) {
      expect(visibleTextOf(error)).not.toContain(value);
    }
  });
});
