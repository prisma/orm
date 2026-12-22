/**
 * A contract that uses pg_trgm without declaring `extension pg_trgm {}`. pg_trgm has no type, so no `CREATE TABLE` fails: a trigram index fails when it is created, and an operation fails when its query runs.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pgTrgm from '../src/exports/runtime';
import { postContract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('pg_trgm used without declaring the extension', {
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

  it('fails to create a trigram index, and the apply rolls back', async () => {
    const init = await control.dbInit(postContract({ extension: false, indexes: true }));
    const tables = await withClient(database.connectionString, (client) =>
      client.query("SELECT 1 FROM pg_tables WHERE tablename = 'post'"),
    );

    if (init.ok) expect.unreachable('db init applied a trigram index without pg_trgm');

    expect({
      code: init.failure.code,
      why: init.failure.why,
      sqlState: init.failure.meta?.['sqlState'],
      databaseUnchanged: init.failure.meta?.['databaseUnchanged'],
      tables: tables.rows,
    }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: expect.stringContaining(
        'operator class "gin_trgm_ops" does not exist for access method "gin"',
      ),
      sqlState: '42704',
      databaseUnchanged: true,
      tables: [],
    });
  });

  it('fails when a query uses an operation', async () => {
    const contract = postContract({ extension: false, indexes: false });
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const db = postgres({ contract, url: database.connectionString, extensions: [pgTrgm] });
    try {
      const failure = (query: PromiseLike<unknown>) =>
        Promise.resolve(query).then(
          () => undefined,
          (error: unknown) => error,
        );

      expect({
        predicate: await failure(
          db.orm.public.Post.where((p) => p.title.trgmSimilar('postgres')).all(),
        ),
        measure: await failure(
          db.orm.public.Post.orderBy((p) => p.title.trgmSimilarity('postgres').desc()).all(),
        ),
      }).toEqual({
        predicate: expect.objectContaining({
          name: 'SqlQueryError',
          sqlState: '42883',
          message: 'operator does not exist: text % unknown',
        }),
        measure: expect.objectContaining({
          name: 'SqlQueryError',
          sqlState: '42883',
          message: 'function similarity(text, unknown) does not exist',
        }),
      });
    } finally {
      await db.close();
    }
  });
});
