import type { PostgresDatabaseSchemaNode } from '@internal/target-postgres/types';
import { createDevDatabase } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  type PostgresControlDriver,
  testTimeout,
} from './fixtures/runner-fixtures';

/**
 * `pg_index.indkey` lists an index's `INCLUDE` columns after its key columns. Read as key columns,
 * `UNIQUE (email) INCLUDE (name)` becomes `UNIQUE (email, name)`, which accepts two rows with the
 * same email.
 */
describe('introspection of an index with INCLUDE columns', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createDevDatabase();
    driver = await createDriver(database.connectionString);

    await driver.query(`CREATE TABLE public.account (
      id int4 NOT NULL,
      email text NOT NULL,
      handle text NOT NULL,
      name text,
      CONSTRAINT account_pkey PRIMARY KEY (id),
      CONSTRAINT account_handle_key UNIQUE (handle) INCLUDE (name)
    )`);
    await driver.query(
      'CREATE UNIQUE INDEX account_email ON public.account (email) INCLUDE (name)',
    );
    await driver.query('CREATE INDEX account_name ON public.account (name) INCLUDE (email, id)');
  }, testTimeout);

  afterAll(async () => {
    if (driver) await driver.close();
    if (database) await database.close();
  }, testTimeout);

  it(
    'reads only the key columns',
    async () => {
      const result = (await controlAdapter.introspect(
        driver,
        undefined,
        'public',
      )) as PostgresDatabaseSchemaNode;
      const account = result.namespaces['public']?.tables['account'];

      expect(
        account?.indexes.map((index) => ({
          name: index.name,
          columns: index.columns,
          unique: index.unique,
        })),
      ).toEqual([
        { name: 'account_email', columns: ['email'], unique: true },
        { name: 'account_name', columns: ['name'], unique: false },
      ]);
      expect(account?.uniques.map((unique) => unique.columns)).toEqual([['handle']]);
    },
    testTimeout,
  );
});
