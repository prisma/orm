/**
 * unaccent on a `citext` column, the one textual type another pack provides. PostgreSQL casts `citext` to `text` for `unaccent`, so the result is `text` and compares with regard to case.
 */

import citextControl from '@internal/extension-citext/control';
import citext from '@internal/extension-citext/runtime';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import unaccent from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';
import { controlClient } from './helpers/control';

describe('unaccent on a citext column', {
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
        "INSERT INTO tag (id, name, code, label) VALUES (1, 'a', 'a', 'Café Crème'), (2, 'b', 'b', 'Tomato soup')",
      ),
    );
    db = postgres({
      contract: varcharContract,
      url: database.connectionString,
      extensions: [unaccent, citext],
    });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('compares the unaccented text with regard to case, and ilike without', async () => {
    const ids = (query: ReturnType<typeof db.orm.public.Tag.where>) => query.select('id').all();

    expect({
      eq: await ids(db.orm.public.Tag.where((p) => p.label.unaccent().eq('cafe creme'))),
      ilike: await ids(
        db.orm.public.Tag.where((p, { fns }) => fns.ilike(fns.unaccent(p.label), 'cafe creme')),
      ),
    }).toEqual({ eq: [], ilike: [{ id: 1 }] });
  });
});
