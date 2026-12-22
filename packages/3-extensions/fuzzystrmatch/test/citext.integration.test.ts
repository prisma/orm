/**
 * fuzzystrmatch on a `citext` column, the one textual type another pack provides: PostgreSQL casts `citext` to `text` for the fuzzystrmatch functions, so `levenshtein` counts a change of case as an edit.
 */

import citextControl from '@internal/extension-citext/control';
import citext from '@internal/extension-citext/runtime';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fuzzystrmatch from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';
import { controlClient } from './helpers/control';

describe('fuzzystrmatch on a citext column', {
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
      client.query("INSERT INTO tag (id, name, code, label) VALUES (1, 'a', 'a', 'Smith')"),
    );
    db = postgres({
      contract: varcharContract,
      url: database.connectionString,
      extensions: [fuzzystrmatch, citext],
    });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('computes on the text as written, with regard to case', async () => {
    const plan = db.sql.public.tag
      .select((f, fns) => ({
        distance: fns.fuzzyLevenshtein(f.label, 'SMITH'),
        soundex: fns.fuzzySoundex(f.label),
      }))
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ distance: 4, soundex: 'S530' }]);
  });
});
