/**
 * A contract that uses fuzzystrmatch without declaring `extension fuzzystrmatch {}`. fuzzystrmatch has no type, so no table fails to create: an index on a code fails when it is created, and an operation fails when its query runs.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fuzzystrmatch from '../src/exports/runtime';
import { personContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('fuzzystrmatch used without declaring the extension', {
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

  it('fails to create an index on a code, and the apply rolls back', async () => {
    const init = await control.dbInit(personContract({ extension: false, codeIndex: true }));
    const tables = await withClient(database.connectionString, (client) =>
      client.query("SELECT 1 FROM pg_tables WHERE tablename = 'person'"),
    );
    if (init.ok) expect.unreachable('db init created an index on dmetaphone without fuzzystrmatch');

    expect({
      why: init.failure.why,
      sqlState: init.failure.meta?.['sqlState'],
      databaseUnchanged: init.failure.meta?.['databaseUnchanged'],
      tables: tables.rows,
    }).toEqual({
      why: expect.stringContaining('function dmetaphone(text) does not exist'),
      sqlState: '42883',
      databaseUnchanged: true,
      tables: [],
    });
  });

  it('fails when a query uses an operation', async () => {
    const contract = personContract({ extension: false });
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const db = postgres({ contract, url: database.connectionString, extensions: [fuzzystrmatch] });
    try {
      const failure = await db.orm.public.Person.where((p) =>
        p.name.fuzzyLevenshtein('Smith').lte(1),
      )
        .all()
        .then(
          () => undefined,
          (error: unknown) => error,
        );

      expect(failure).toMatchObject({
        name: 'SqlQueryError',
        sqlState: '42883',
        message: 'function levenshtein(text, unknown) does not exist',
      });
    } finally {
      await db.close();
    }
  });
});
