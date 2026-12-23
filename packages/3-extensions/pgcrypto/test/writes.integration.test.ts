/**
 * pgcrypto where a value is written. `update` in the SQL query builder and the ORM client takes an operation. `create`, `insert` and `upsert` take values only: compute the value with a query first, or write the row with a raw statement.
 */

import { createHash, randomBytes } from 'node:crypto';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

describe('pgcrypto where a value is written', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let db: ReturnType<typeof postgres<typeof contract>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  const postgresRows = (sql: string, params: readonly unknown[] = []) =>
    withClient(
      database.connectionString,
      async (client) => (await client.query(sql, [...params])).rows,
    );

  const hashes = (password: string) =>
    postgresRows(
      'SELECT id, "passwordHash" = crypt($1, "passwordHash") AS matches FROM account ORDER BY id',
      [password],
    );

  const setPassword = async (id: number, password: string) => {
    await db.orm.public.Account.where({ id }).updateAndCount((_, { fns }) => ({
      passwordHash: fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf', 12)),
    }));
  };

  const logIn = async (email: string, password: string) => {
    const account = await db.orm.public.Account.where({ email })
      .where((a, { fns }) => fns.eq(a.passwordHash, fns.pgcryptoCrypt(password, a.passwordHash)))
      .select('id')
      .first();
    return account;
  };

  const createAccount = async (id: number, email: string, password: string) => {
    const [row] = await db.query(
      db.raw.sql`SELECT crypt(${password}, gen_salt('bf', 12)) AS "passwordHash"`
        .returnsRow({ passwordHash: 'pg/text@1' })
        .build(),
    );
    if (!row?.passwordHash) throw new Error('no password hash');
    await db.orm.public.Account.select('id', 'email').create({
      id,
      email,
      passwordHash: row.passwordHash,
    });
  };

  const hashToken = (token: string) => createHash('sha256').update(token).digest();

  const createWithToken = async (id: number, email: string) => {
    const token = randomBytes(32).toString('base64url');
    await db.orm.public.Account.select('id').create({ id, email, tokenHash: hashToken(token) });
    return token;
  };

  const findByToken = async (presented: string) => {
    const account = await db.orm.public.Account.where({ tokenHash: hashToken(presented) })
      .select('id')
      .first();
    return account;
  };

  const insertAccount = async (id: number, email: string, password: string) => {
    await db.execute(
      db.raw.sql`INSERT INTO "public"."account" ("id", "email", "passwordHash")
        VALUES (${id}, ${email}, crypt(${password}, gen_salt('bf', 12)))`
        .affectedCount()
        .build(),
    );
  };

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    db = postgres({ contract, url: database.connectionString, extensions: [pgcrypto] });
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await postgresRows('DELETE FROM account');
    await db.orm.public.Account.createAndCount([
      { id: 1, email: 'ada@example.com' },
      { id: 2, email: 'bo@example.com' },
    ]);
  });

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('hashes a password in an update of the SQL query builder', async () => {
    const id = 1;
    const password = 'correct horse';
    const plan = db.sql.public.account
      .update((_, fns) => ({
        passwordHash: fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf', 12)),
      }))
      .where((f, fns) => fns.eq(f.id, id))
      .build();
    await db.execute(plan);

    expect(await hashes(password)).toEqual([
      { id: 1, matches: true },
      { id: 2, matches: null },
    ]);
  });

  it('hashes a password in updateFirst of the ORM client', async () => {
    const password = 'correct horse';
    await db.orm.public.Account.where({ id: 1 }).updateFirst((_, { fns }) => ({
      passwordHash: fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf')),
    }));

    expect(await hashes(password)).toEqual([
      { id: 1, matches: true },
      { id: 2, matches: null },
    ]);
  });

  it('hashes a password in updateAll of the ORM client', async () => {
    const password = 'correct horse';
    await db.orm.public.Account.where({ id: 1 }).updateAll((_, { fns }) => ({
      passwordHash: fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf')),
    }));

    expect(await hashes(password)).toEqual([
      { id: 1, matches: true },
      { id: 2, matches: null },
    ]);
  });

  it('hashes a password in updateAndCount of the ORM client', async () => {
    const password = 'correct horse';
    await db.orm.public.Account.where({ id: 1 }).updateAndCount((_, { fns }) => ({
      passwordHash: fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf')),
    }));

    expect(await hashes(password)).toEqual([
      { id: 1, matches: true },
      { id: 2, matches: null },
    ]);
  });

  it('hashes the plaintext passwords of existing rows, each with its own salt', async () => {
    await db.orm.public.Account.where((a) => a.id.gt(0)).updateAll({ note: 'correct horse' });
    await db.orm.public.Account.create({ id: 3, email: 'cy@example.com', note: '' });

    await db.orm.public.Account.where((a) => a.note.isNotNull())
      .where((a) => a.note.neq(''))
      .updateAndCount((a, { fns }) => ({
        passwordHash: fns.pgcryptoCrypt(a.note, fns.pgcryptoGenSalt('bf', 12)),
        note: null,
      }));
    const [first, second] = await db.orm.public.Account.select('passwordHash')
      .orderBy((a) => a.id.asc())
      .all();

    expect(await hashes('correct horse')).toEqual([
      { id: 1, matches: true },
      { id: 2, matches: true },
      { id: 3, matches: null },
    ]);
    expect(first?.passwordHash).not.toEqual(second?.passwordHash);
    expect(await logIn('cy@example.com', '')).toBeNull();
  });

  it('encrypts a column of each row in an update', async () => {
    const key = 'phrase';
    await db.orm.public.Account.where({ id: 1 }).updateAndCount({ note: 'meet at noon' });
    await db.orm.public.Account.where((a) => a.note.isNotNull()).updateAll((a, { fns }) => ({
      secret: fns.pgcryptoPgpSymEncrypt(a.note, key),
      note: null,
    }));

    const read = db.sql.public.account
      .select('id', 'note')
      .select((f, fns) => ({ read: fns.pgcryptoPgpSymDecrypt(f.secret, key) }))
      .where((f, fns) => fns.eq(f.id, 1))
      .build();

    expect(await db.query(read).toArray()).toEqual([{ id: 1, note: null, read: 'meet at noon' }]);
  });

  it('finds an encrypted value by its HMAC, stored beside it', async () => {
    const key = 'phrase';
    const hmacKey = 'another secret';
    await db.orm.public.Account.where({ id: 1 }).updateAndCount({ note: 'meet at noon' });
    await db.orm.public.Account.where({ id: 2 }).updateAndCount({ note: 'meet at one' });
    await db.orm.public.Account.where((a) => a.note.isNotNull()).updateAll((a, { fns }) => ({
      secret: fns.pgcryptoPgpSymEncrypt(a.note, key),
      noteHmac: fns.pgcryptoHmac(a.note, hmacKey, 'sha256'),
      note: null,
    }));

    const find = async (value: string) => {
      const found = await db.orm.public.Account.where((a, { fns }) =>
        fns.eq(a.noteHmac, fns.pgcryptoHmac(value, hmacKey, 'sha256')),
      )
        .select('id')
        .all();
      return found;
    };

    expect({ right: await find('meet at noon'), wrong: await find('meet at ten') }).toEqual({
      right: [{ id: 1 }],
      wrong: [],
    });
  });

  it('changes the passphrase of the encrypted rows in one update', async () => {
    const oldKey = 'phrase';
    const newKey = 'new phrase';
    await db.orm.public.Account.where({ id: 1 }).updateAndCount((_, { fns }) => ({
      secret: fns.pgcryptoPgpSymEncrypt('meet at noon', oldKey),
    }));

    await db.orm.public.Account.where((a) => a.secret.isNotNull()).updateAndCount((a, { fns }) => ({
      secret: fns.pgcryptoPgpSymEncrypt(fns.pgcryptoPgpSymDecrypt(a.secret, oldKey), newKey),
    }));

    expect(
      await postgresRows(
        'SELECT id, pgp_sym_decrypt(secret, $1) AS read FROM account ORDER BY id',
        [newKey],
      ),
    ).toEqual([
      { id: 1, read: 'meet at noon' },
      { id: 2, read: null },
    ]);
  });

  it('creates a row with a hash computed by a query first', async () => {
    await createAccount(3, 'cy@example.com', 'correct horse');

    expect(await logIn('cy@example.com', 'correct horse')).toEqual({ id: 3 });
  });

  it('creates no row when the password is missing', async () => {
    const missing = undefined as unknown as string;

    await expect(createAccount(3, 'cy@example.com', missing)).rejects.toThrow(
      'unsupported JS value type for raw-SQL interpolation',
    );
    expect(await db.orm.public.Account.where({ id: 3 }).select('id').first()).toBeNull();
  });

  it('finds a row by its token, of which it stores only the hash', async () => {
    const token = await createWithToken(3, 'cy@example.com');

    expect({
      right: await findByToken(token),
      wrong: await findByToken(`${token}x`),
    }).toEqual({ right: { id: 3 }, wrong: null });
  });

  it('hashes a token in the application to the bytes pgcryptoDigest gives', async () => {
    const token = randomBytes(32).toString('base64url');
    const plan = db.sql.public.account
      .select((_, fns) => ({ hash: fns.pgcryptoDigest(token, 'sha256') }))
      .limit(1)
      .build();

    expect(await db.query(plan).toArray()).toEqual([{ hash: new Uint8Array(hashToken(token)) }]);
  });

  it('inserts a row and hashes its password in one raw statement', async () => {
    await insertAccount(3, 'cy@example.com', 'correct horse');

    expect(await logIn('cy@example.com', 'correct horse')).toEqual({ id: 3 });
  });

  it('finds the row for a right password only', async () => {
    await setPassword(1, 'correct horse');

    expect({
      right: await logIn('ada@example.com', 'correct horse'),
      wrong: await logIn('ada@example.com', 'Correct horse'),
      empty: await logIn('ada@example.com', ''),
      noHash: await logIn('bo@example.com', 'correct horse'),
      unknown: await logIn('nobody@example.com', 'correct horse'),
    }).toEqual({ right: { id: 1 }, wrong: null, empty: null, noHash: null, unknown: null });
  });

  it('reads only the first 72 bytes of a password with bf', async () => {
    await setPassword(1, 'a'.repeat(72));

    expect(await logIn('ada@example.com', `${'a'.repeat(72)}and more`)).toEqual({ id: 1 });
  });

  it('gives different bytes each time it encrypts the same text', async () => {
    await db.orm.public.Account.where((a) => a.id.gt(0)).updateAll((_, { fns }) => ({
      secret: fns.pgcryptoPgpSymEncrypt('meet at noon', 'phrase'),
    }));
    const [first, second] = await db.orm.public.Account.select('secret').all();

    expect(first?.secret).not.toEqual(second?.secret);
  });

  // The types refuse these calls (see operations.types.test-d.ts). This pins what happens without them.
  it('stores the JSON of an operation that create, insert or upsert is given past the types', async () => {
    let operation: unknown;
    db.sql.public.account.select('hash', (_, fns) => {
      const hash = fns.pgcryptoCrypt('correct horse', fns.pgcryptoGenSalt('bf'));
      operation = hash;
      return hash;
    });
    const passwordHash = operation as string;

    await db.orm.public.Account.create({ id: 3, email: 'c', passwordHash });
    await db.execute(db.sql.public.account.insert([{ id: 4, email: 'd', passwordHash }]).build());
    await db.orm.public.Account.upsert({
      create: { id: 1, email: 'ada@example.com' },
      update: { passwordHash },
    });

    const json = '{"returnType":{"codecId":"pg/text@1","nullable":false}}';
    expect(await postgresRows('SELECT id, "passwordHash" FROM account ORDER BY id')).toEqual([
      { id: 1, passwordHash: json },
      { id: 2, passwordHash: null },
      { id: 3, passwordHash: json },
      { id: 4, passwordHash: json },
    ]);
  });
});
