/**
 * pg_trgm on a `citext` column, the one textual type another pack provides: PostgreSQL casts `citext` to `text` for the trigram operators.
 */

import citextControl from '@internal/extension-citext/control';
import citext from '@internal/extension-citext/runtime';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pgTrgm from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';
import { controlClient } from './helpers/control';

describe('pg_trgm on a citext column', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let db: ReturnType<typeof postgres<typeof varcharContract>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString, [citextControl]);
    const init = await control.dbInit(varcharContract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    await withClient(database.connectionString, (client) =>
      client.query(
        "INSERT INTO tag (id, name, code, label) VALUES (1, 'a', 'a', 'PostgreSQL Extensions'), (2, 'b', 'b', 'Tomato soup')",
      ),
    );
    db = postgres({
      contract: varcharContract,
      url: database.connectionString,
      extensions: [pgTrgm, citext],
    });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('finds the row whose citext value contains a similar word', async () => {
    const found = await db.orm.public.Tag.select('id')
      .where((p) => p.label.trgmWordSimilar('postgres'))
      .all();

    expect(found).toEqual([{ id: 1 }]);
  });
});
