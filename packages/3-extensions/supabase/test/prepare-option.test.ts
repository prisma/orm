import type * as DriverModule from '@internal/driver-postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import type { SqlExecuteRequest } from '@internal/sql-relational-core/ast';
import { ifDefined } from '@internal/utils/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const recorded = vi.hoisted(() => ({
  queries: [] as SqlExecuteRequest[],
}));

vi.mock('@internal/driver-postgres/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof DriverModule>();

  function createRecordingConnection() {
    return {
      async *query(request: SqlExecuteRequest) {
        recorded.queries.push(request);
        yield { id: '00000000-0000-4000-8000-000000000001' };
      },
      execute: vi.fn().mockResolvedValue({ affectedRows: 0 }),
      beginTransaction: vi.fn(),
      release: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
  }

  function createRecordingDriver() {
    return {
      connect: vi.fn().mockResolvedValue(undefined),
      acquireConnection: vi.fn().mockImplementation(async () => createRecordingConnection()),
      async *query(request: SqlExecuteRequest) {
        recorded.queries.push(request);
        yield { id: '00000000-0000-4000-8000-000000000001' };
      },
      execute: vi.fn().mockResolvedValue({ affectedRows: 0 }),
      close: vi.fn().mockResolvedValue(undefined),
    };
  }

  return {
    ...actual,
    default: { ...actual.default, create: createRecordingDriver },
  };
});

import supabase from '../src/runtime/supabase';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

async function runPreparedQueryAsAnon(prepare: 'client' | 'database' | undefined) {
  const db = await supabase({
    contract,
    url: 'postgres://localhost/db',
    verifyContractSignature: false,
    jwtSecret: 'fixture-jwt-signing-input-not-a-real-credential',
    ...ifDefined('prepare', prepare),
  });
  const anon = db.asAnon();
  const byName = await anon.prepare({ username: 'pg/text@1' }, (params) =>
    anon.sql.public.profile
      .select('id')
      .where((f, fns) => fns.eq(f.username, params.username))
      .build(),
  );
  await byName.query(anon, { username: 'ada' }).toArray();
  await byName.query(anon, { username: 'grace' }).toArray();
  await db.close();
  return recorded.queries.map((request) => ({
    params: request.params,
    hasHandle: Object.hasOwn(request, 'preparedStatementHandle'),
  }));
}

beforeEach(() => {
  recorded.queries.length = 0;
});

describe('the supabase() prepare option', () => {
  it('hands the driver a prepared-statement handle by default', async () => {
    expect(await runPreparedQueryAsAnon(undefined)).toEqual([
      { params: ['ada'], hasHandle: true },
      { params: ['grace'], hasHandle: true },
    ]);
  });

  it('sends prepared statements without a handle when prepare is client', async () => {
    expect(await runPreparedQueryAsAnon('client')).toEqual([
      { params: ['ada'], hasHandle: false },
      { params: ['grace'], hasHandle: false },
    ]);
  });
});
