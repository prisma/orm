/**
 * pgcrypto against a real database: `db init` creates the extension, a second plan is empty, each operation returns what PostgreSQL computes, also for a null field and an empty text, and the ORM filters with them.
 */

import { createHash } from 'node:crypto';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const accounts = [
  { id: 1, email: 'ada@example.com', note: 'hello' },
  { id: 2, email: '', note: '' },
  { id: 3, email: 'bo@example.com', note: null },
];

const failureOf = (running: PromiseLike<unknown>) =>
  running.then(
    () => undefined,
    (error: unknown) => error,
  );

describe('pgcrypto against a database', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let db: ReturnType<typeof postgres<typeof contract>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let init: Awaited<ReturnType<typeof control.dbInit>>;

  const postgresRows = (sql: string) =>
    withClient(database.connectionString, async (client) => (await client.query(sql)).rows);

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    init = await control.dbInit(contract);
    db = postgres({ contract, url: database.connectionString, extensions: [pgcrypto] });
    await db.orm.public.Account.createAndCount(accounts);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('creates the extension, verifies clean, and plans nothing more', async () => {
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const update = await control.planUpdate(contract);
    const verified = await control.verify(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({ secondPlan: [], issues: [] });
  });

  it('hashes a field, including an empty and a null one, as PostgreSQL does', async () => {
    const plan = db.sql.public.account
      .select('id')
      .select((f, fns) => ({
        digest: fns.pgcryptoDigest(f.note, 'sha256'),
        hmac: fns.pgcryptoHmac(f.note, 'key', 'sha256'),
      }))
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();
    const expected = await postgresRows(
      `SELECT id, digest(note, 'sha256') AS digest, hmac(note, 'key', 'sha256') AS hmac FROM account ORDER BY id`,
    );

    expect(rows).toEqual(
      expected.map((row) => ({
        ...row,
        digest: row.digest && new Uint8Array(row.digest),
        hmac: row.hmac && new Uint8Array(row.hmac),
      })),
    );
    expect(rows.map((row) => [row.digest?.length ?? null, row.hmac?.length ?? null])).toEqual([
      [32, 32],
      [32, 32],
      [null, null],
    ]);
  });

  // `\x61` is four bytes as text and one byte as bytea, so the two overloads give different hashes.
  it('calls the text overload when every argument is a value', async () => {
    const value = '\\x61';
    const plan = db.sql.public.account
      .select((_, fns) => ({
        digest: fns.pgcryptoDigest(value, 'sha256'),
        hmac: fns.pgcryptoHmac(value, value, 'sha256'),
        empty: fns.pgcryptoDigest('', 'sha256'),
      }))
      .limit(1)
      .build();
    const [row] = await db.query(plan).toArray();
    const [expected] = await postgresRows(
      String.raw`SELECT digest('\x61'::text, 'sha256') AS digest, hmac('\x61'::text, '\x61'::text, 'sha256') AS hmac, digest(''::text, 'sha256') AS empty, digest('\x61'::bytea, 'sha256') AS "ofBytes"`,
    );

    expect(row).toEqual({
      digest: new Uint8Array(expected.digest),
      hmac: new Uint8Array(expected.hmac),
      empty: new Uint8Array(expected.empty),
    });
    expect(row?.digest).not.toEqual(new Uint8Array(expected.ofBytes));
  });

  it('hashes a password with gen_salt, and crypt with the stored hash as the salt gives the hash again', async () => {
    for (const type of ['bf', 'md5', 'xdes', 'des']) {
      const plan = db.sql.public.account
        .select((_, fns) => ({
          hash: fns.pgcryptoCrypt('correct horse', fns.pgcryptoGenSalt(type)),
        }))
        .limit(1)
        .build();
      const [row] = await db.query(plan).toArray();
      const hash = row?.hash ?? '';
      const [checked] = await withClient(
        database.connectionString,
        async (client) =>
          (
            await client.query('SELECT crypt($1, $2) = $2 AS right, crypt($3, $2) = $2 AS wrong', [
              'correct horse',
              hash,
              'Wrong horse',
            ])
          ).rows,
      );

      expect({ type, checked }).toEqual({ type, checked: { right: true, wrong: false } });
    }
  });

  it('writes the iteration count into the salt', async () => {
    const plan = db.sql.public.account
      .select((_, fns) => ({
        standard: fns.pgcryptoGenSalt('bf'),
        slower: fns.pgcryptoGenSalt('bf', 8),
      }))
      .limit(1)
      .build();
    const [row] = await db.query(plan).toArray();

    expect(row).toEqual({
      standard: expect.stringMatching(/^\$2a\$06\$.{22}$/),
      slower: expect.stringMatching(/^\$2a\$08\$.{22}$/),
    });
  });

  it('gives null for a null password or salt, and hashes an empty password', async () => {
    const plan = db.sql.public.account
      .select('id')
      .select((f, fns) => ({
        nullPassword: fns.pgcryptoCrypt(f.note, '$2a$06$abcdefghijklmnopqrstuu'),
        nullSalt: fns.pgcryptoCrypt('pw', f.passwordHash),
      }))
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();

    expect(rows).toEqual([
      { id: 1, nullPassword: expect.stringMatching(/^\$2a\$06\$.{53}$/), nullSalt: null },
      { id: 2, nullPassword: expect.stringMatching(/^\$2a\$06\$.{53}$/), nullSalt: null },
      { id: 3, nullPassword: null, nullSalt: null },
    ]);
  });

  it('fails the query on an empty salt', async () => {
    const plan = db.sql.public.account
      .select((f, fns) => ({ hash: fns.pgcryptoCrypt('pw', f.email) }))
      .where((f, fns) => fns.eq(f.id, 2))
      .build();

    expect(await failureOf(db.query(plan).toArray())).toMatchObject({
      name: 'SqlQueryError',
      message: 'invalid salt',
    });
  });

  it('decrypts what it encrypted, for a text, an empty text and a null one', async () => {
    const encrypted = db.sql.public.account
      .update((f, fns) => ({ secret: fns.pgcryptoPgpSymEncrypt(f.note, 'phrase') }))
      .where((f, fns) => fns.gt(f.id, 0))
      .build();
    await db.execute(encrypted);

    const plan = db.sql.public.account
      .select('id', 'secret')
      .select((f, fns) => ({ note: fns.pgcryptoPgpSymDecrypt(f.secret, 'phrase') }))
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();

    expect(rows.map(({ id, note, secret }) => ({ id, note, encrypted: secret !== null }))).toEqual([
      { id: 1, note: 'hello', encrypted: true },
      { id: 2, note: '', encrypted: true },
      { id: 3, note: null, encrypted: false },
    ]);
    expect(
      await postgresRows(
        `SELECT id, pgp_sym_decrypt(secret, 'phrase') AS note FROM account ORDER BY id`,
      ),
    ).toEqual(rows.map(({ id, note }) => ({ id, note })));
    expect(
      await db.orm.public.Account.where((a) => a.secret.pgcryptoPgpSymDecrypt('phrase').eq('hello'))
        .select('id')
        .all(),
    ).toEqual([{ id: 1 }]);
  });

  it('decrypts a message the application sends as bytes', async () => {
    const encrypt = db.sql.public.account
      .select((_, fns) => ({ secret: fns.pgcryptoPgpSymEncrypt('hello', 'phrase') }))
      .limit(1)
      .build();
    const [row] = await db.query(encrypt).toArray();
    const message = row?.secret;
    if (!message) expect.unreachable('nothing was encrypted');
    const decrypt = db.sql.public.account
      .select((_, fns) => ({ note: fns.pgcryptoPgpSymDecrypt(message, 'phrase') }))
      .limit(1)
      .build();

    expect(await db.query(decrypt).toArray()).toEqual([{ note: 'hello' }]);
  });

  it('compares a hash with bytes the application sends', async () => {
    const hash = createHash('sha256').update('ada@example.com').digest();

    expect(
      await db.orm.public.Account.where((a) => a.email.pgcryptoDigest('sha256').eq(hash))
        .select('id')
        .all(),
    ).toEqual([{ id: 1 }]);
  });

  it('encrypts with the options it is given', async () => {
    const plan = db.sql.public.account
      .select((_, fns) => ({
        note: fns.pgcryptoPgpSymDecrypt(
          fns.pgcryptoPgpSymEncrypt('value', 'phrase', 'cipher-algo=aes256'),
          'phrase',
        ),
      }))
      .limit(1)
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ note: 'value' }]);
  });

  it('fails the query with the wrong passphrase', async () => {
    const plan = db.sql.public.account
      .select((_, fns) => ({
        note: fns.pgcryptoPgpSymDecrypt(fns.pgcryptoPgpSymEncrypt('value', 'phrase'), 'other'),
      }))
      .limit(1)
      .build();

    expect(await failureOf(db.query(plan).toArray())).toMatchObject({
      name: 'SqlQueryError',
      message: 'Wrong key or corrupt data',
    });
  });

  it('gives null for a null argument of each function', async () => {
    const plan = db.sql.public.account
      .select((f, fns) => ({
        digest: fns.pgcryptoDigest('abc', f.passwordHash),
        hmac: fns.pgcryptoHmac('abc', f.passwordHash, 'sha256'),
        salt: fns.pgcryptoGenSalt(f.passwordHash),
        encrypted: fns.pgcryptoPgpSymEncrypt('abc', f.passwordHash),
        decrypted: fns.pgcryptoPgpSymDecrypt(
          fns.pgcryptoPgpSymEncrypt('abc', 'phrase'),
          f.passwordHash,
        ),
      }))
      .where((f, fns) => fns.eq(f.id, 3))
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      { digest: null, hmac: null, salt: null, encrypted: null, decrypted: null },
    ]);
  });

  it.each([
    [
      'an empty algorithm name',
      `SELECT digest('abc'::text, '')`,
      'Cannot use "": No such hash algorithm',
    ],
    ['an empty salt type', `SELECT gen_salt('')`, 'gen_salt: Unknown salt algorithm'],
    [
      'an empty message',
      `SELECT pgp_sym_decrypt(''::bytea, 'phrase')`,
      'Wrong key or corrupt data',
    ],
    ['no random bytes', 'SELECT gen_random_bytes(0)', 'Length not in range'],
  ])('PostgreSQL refuses %s', async (_, statement, message) => {
    await expect(postgresRows(statement)).rejects.toThrow(message);
  });

  it('fails the query on an empty passphrase', async () => {
    const plan = db.sql.public.account
      .select((_, fns) => ({ secret: fns.pgcryptoPgpSymEncrypt('value', '') }))
      .limit(1)
      .build();

    expect(await failureOf(db.query(plan).toArray())).toMatchObject({
      name: 'SqlQueryError',
      message: 'Illegal argument to function',
    });
  });

  it('gives as many random bytes as asked, different each time', async () => {
    const plan = db.sql.public.account
      .select((_, fns) => ({ bytes: fns.pgcryptoGenRandomBytes(16) }))
      .build();
    const rows = await db.query(plan).toArray();

    expect(rows.map((row) => row.bytes.length)).toEqual([16, 16, 16]);
    expect(new Set(rows.map((row) => row.bytes.join())).size).toBe(3);
  });
});
