/**
 * A contract that uses pgcrypto without declaring `extension pgcrypto {}`. pgcrypto has no type, so no table fails to create: an operation fails when its query runs.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/runtime';
import { accountContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const contract = accountContract({ extension: false });

describe('pgcrypto used without declaring the extension', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    db = postgres({ contract, url: database.connectionString, extensions: [pgcrypto] });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('fails when a query uses an operation', async () => {
    const plan = db.sql.public.account
      .select((_, fns) => ({ salt: fns.pgcryptoGenSalt('bf') }))
      .build();
    const failure = await db
      .query(plan)
      .toArray()
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toMatchObject({
      name: 'SqlQueryError',
      sqlState: '42883',
      message: 'function gen_salt(unknown) does not exist',
    });
  });
});
