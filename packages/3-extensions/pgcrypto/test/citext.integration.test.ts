/**
 * pgcrypto on a `citext` column, the one textual type another pack provides: PostgreSQL casts `citext` to `text` for the pgcrypto functions, so two values that differ in case hash differently.
 */

import citextControl from '@internal/extension-citext/control';
import citext from '@internal/extension-citext/runtime';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';
import { controlClient } from './helpers/control';

describe('pgcrypto on a citext column', {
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
        "INSERT INTO tag (id, name, code, label, sealed) VALUES (1, 'a', 'a', 'Smith', '')",
      ),
    );
    db = postgres({
      contract: varcharContract,
      url: database.connectionString,
      extensions: [pgcrypto, citext],
    });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('hashes the text as written, with regard to case', async () => {
    const digests = await db
      .query(
        db.sql.public.tag
          .select((f, fns) => ({
            stored: fns.pgcryptoDigest(f.label, 'sha256'),
            written: fns.pgcryptoDigest('Smith', 'sha256'),
            lowered: fns.pgcryptoDigest('smith', 'sha256'),
          }))
          .build(),
      )
      .toArray();

    expect(digests[0]?.stored).toEqual(digests[0]?.written);
    expect(digests[0]?.stored).not.toEqual(digests[0]?.lowered);
  });
});
