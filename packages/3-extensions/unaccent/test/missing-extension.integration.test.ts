/**
 * A contract that uses unaccent without declaring `extension unaccent {}`. unaccent has no type and no index, so migrations succeed, and a query that uses the operation fails when it runs.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import unaccent from '../src/exports/runtime';
import { personContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('unaccent used without declaring the extension', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('fails when a query uses the operation', async () => {
    const contract = personContract({ extension: false });
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const db = postgres({ contract, url: database.connectionString, extensions: [unaccent] });
    try {
      const failure = await db.orm.public.Person.where((p, { fns }) =>
        fns.ilike(fns.unaccent(p.name), '%jose%'),
      )
        .all()
        .then(
          () => undefined,
          (error: unknown) => error,
        );

      expect(failure).toMatchObject({
        name: 'SqlQueryError',
        sqlState: '42883',
        message: 'function unaccent(text) does not exist',
      });
    } finally {
      await db.close();
    }
  });
});
