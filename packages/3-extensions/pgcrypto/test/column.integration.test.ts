/**
 * What the planner writes into a required column for a password hash when the table already has rows, and what a password check then does with it.
 */

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pgcryptoPack from '../src/exports/pack';
import pgcrypto from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const withRequiredHash = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pgcrypto: pgcryptoPack },
    entities: [extension('pgcrypto')],
  },
  ({ field, model, type }) => ({
    models: {
      Account: model('Account', {
        fields: {
          id: field.column(type.Int()).id(),
          email: field.column(type.String()).unique(),
          passwordHash: field.column(type.String()),
          note: field.column(type.String()).optional(),
          secret: field.column(type.Bytes()).optional(),
          noteHmac: field.column(type.Bytes()).optional(),
          tokenHash: field.column(type.Bytes()).optional().unique(),
        },
      }).sql({ table: 'account' }),
    },
  }),
);

describe('a required password hash added to a table with rows', {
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

  it('is filled with an empty text, which makes a password check fail the query', async () => {
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    await withClient(database.connectionString, (client) =>
      client.query(
        `ALTER TABLE account DROP COLUMN "passwordHash"; INSERT INTO account (id, email) VALUES (1, 'ada@example.com')`,
      ),
    );
    const update = await control.applyUpdate(withRequiredHash);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    const db = postgres({
      contract: withRequiredHash,
      url: database.connectionString,
      extensions: [pgcrypto],
    });
    try {
      const rows = await db.orm.public.Account.select('passwordHash').all();
      const check = await db.orm.public.Account.where((a, { fns }) =>
        fns.eq(a.passwordHash, fns.pgcryptoCrypt('password', a.passwordHash)),
      )
        .all()
        .then(
          () => undefined,
          (error: unknown) => error,
        );

      expect({ rows, check }).toEqual({
        rows: [{ passwordHash: '' }],
        check: expect.objectContaining({ message: 'invalid salt' }),
      });
    } finally {
      await db.close();
    }
  });
});
