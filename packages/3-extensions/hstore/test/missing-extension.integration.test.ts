/**
 * A contract that uses the hstore type without declaring `extension hstore {}`: the first `CREATE TABLE` with an hstore column fails, inside the apply's transaction, which rolls back.
 */

import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { productContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('hstore used without declaring the extension', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('fails to create the table, and the apply rolls back', async () => {
    const init = await control.dbInit(productContract({ extension: false, index: true }));
    const tables = await withClient(database.connectionString, (client) =>
      client.query("SELECT 1 FROM pg_tables WHERE tablename = 'product'"),
    );

    if (init.ok) expect.unreachable('db init created an hstore column without the extension');

    expect({
      code: init.failure.code,
      why: init.failure.why,
      sqlState: init.failure.meta?.['sqlState'],
      databaseUnchanged: init.failure.meta?.['databaseUnchanged'],
      tables: tables.rows,
    }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: expect.stringContaining('type "hstore" does not exist'),
      sqlState: '42704',
      databaseUnchanged: true,
      tables: [],
    });
  });
});
