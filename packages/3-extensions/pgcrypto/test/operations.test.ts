import postgres from '@internal/postgres/runtime';
import { ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [pgcrypto] });
const accounts = db.orm.public.Account;

const selected = (sql: string, params: readonly unknown[]) => ({
  sql: `SELECT "id" AS "id", ${sql} AS "result" FROM "public"."account"`,
  params,
});

const ordered = (sql: string, params: readonly unknown[]) => ({
  sql: `SELECT "account"."id" AS "id" FROM "public"."account" ORDER BY ${sql} ASC`,
  params,
});

const secret = new Uint8Array([1, 2, 3]);

// What a value missing at run time looks like to a project without type checks on it.
const missing = undefined as unknown as string;

// A bytea result compares for equality only, so the ORM uses it in `where`.
const filtered = (sql: string, params: readonly unknown[]) => ({
  sql: `SELECT "account"."id" AS "id" FROM "public"."account" WHERE ${sql}`,
  params,
});

describe('the SQL each pgcrypto operation renders', () => {
  it('pgcryptoDigest in the SQL query builder through fns, and in the ORM as a method and through fns', () => {
    const sql = 'digest("account"."email", $1)';
    const plan = db.sql.public.account
      .select('id')
      .select('result', (f, fns) => fns.pgcryptoDigest(f.email, 'sha256'))
      .build();
    const method = accounts.select('id').where((a) => a.email.pgcryptoDigest('sha256').eq(secret));
    const fn = accounts
      .select('id')
      .where((a, { fns }) => fns.eq(fns.pgcryptoDigest(a.email, 'sha256'), secret));

    expect(db.toSql(plan)).toEqual(selected(sql, ['sha256']));
    const compared = filtered(`(${sql}) = $2::bytea`, [...['sha256'], secret]);
    expect(db.toSql(method.prepared.all().plan)).toEqual(compared);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(compared);
  });

  it('pgcryptoHmac in the SQL query builder through fns, and in the ORM as a method and through fns', () => {
    const sql = 'hmac("account"."email", $1, $2)';
    const plan = db.sql.public.account
      .select('id')
      .select('result', (f, fns) => fns.pgcryptoHmac(f.email, 'key', 'sha256'))
      .build();
    const method = accounts
      .select('id')
      .where((a) => a.email.pgcryptoHmac('key', 'sha256').eq(secret));
    const fn = accounts
      .select('id')
      .where((a, { fns }) => fns.eq(fns.pgcryptoHmac(a.email, 'key', 'sha256'), secret));

    expect(db.toSql(plan)).toEqual(selected(sql, ['key', 'sha256']));
    const compared = filtered(`(${sql}) = $3::bytea`, [...['key', 'sha256'], secret]);
    expect(db.toSql(method.prepared.all().plan)).toEqual(compared);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(compared);
  });

  it('pgcryptoCrypt takes the password first and the salt or stored hash second', () => {
    const plan = db.sql.public.account
      .select('id')
      .where((f, fns) => fns.eq(f.passwordHash, fns.pgcryptoCrypt('secret', f.passwordHash)))
      .build();
    const orm = accounts
      .select('id')
      .where((a, { fns }) => fns.eq(a.passwordHash, fns.pgcryptoCrypt('secret', a.passwordHash)));
    const method = accounts.select('id').orderBy((a) => a.email.pgcryptoCrypt('salt').asc());

    expect({
      sql: db.toSql(plan),
      orm: db.toSql(orm.prepared.all().plan),
      method: db.toSql(method.prepared.all().plan),
    }).toEqual({
      sql: {
        sql: 'SELECT "id" AS "id" FROM "public"."account" WHERE "account"."passwordHash" = crypt($1, "account"."passwordHash")',
        params: ['secret'],
      },
      orm: {
        sql: 'SELECT "account"."id" AS "id" FROM "public"."account" WHERE "account"."passwordHash" = crypt($1, "account"."passwordHash")',
        params: ['secret'],
      },
      method: ordered('crypt("account"."email", $1)', ['salt']),
    });
  });

  it('pgcryptoGenSalt is in fns, with or without an iteration count', () => {
    const plan = db.sql.public.account
      .select('id')
      .select((_, fns) => ({
        plain: fns.pgcryptoGenSalt('md5'),
        counted: fns.pgcryptoGenSalt('bf', 12),
      }))
      .build();

    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "id" AS "id", gen_salt($1) AS "plain", gen_salt($2, $3) AS "counted" FROM "public"."account"',
      params: ['md5', 'bf', 12],
    });
  });

  it('pgcryptoPgpSymEncrypt in the SQL query builder through fns, and in the ORM as a method and through fns', () => {
    const sql = 'pgp_sym_encrypt("account"."email", $1)';
    const plan = db.sql.public.account
      .select('id')
      .select('result', (f, fns) => fns.pgcryptoPgpSymEncrypt(f.email, 'phrase'))
      .build();
    const method = accounts
      .select('id')
      .where((a) => a.email.pgcryptoPgpSymEncrypt('phrase').eq(secret));
    const fn = accounts
      .select('id')
      .where((a, { fns }) => fns.eq(fns.pgcryptoPgpSymEncrypt(a.email, 'phrase'), secret));
    const withOptions = db.sql.public.account
      .select('id')
      .select('result', (f, fns) =>
        fns.pgcryptoPgpSymEncrypt(f.email, 'phrase', 'cipher-algo=aes256'),
      )
      .build();

    expect(db.toSql(plan)).toEqual(selected(sql, ['phrase']));
    const compared = filtered(`(${sql}) = $2::bytea`, [...['phrase'], secret]);
    expect(db.toSql(method.prepared.all().plan)).toEqual(compared);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(compared);
    expect(db.toSql(withOptions)).toEqual(
      selected('pgp_sym_encrypt("account"."email", $1, $2)', ['phrase', 'cipher-algo=aes256']),
    );
  });

  it('pgcryptoPgpSymDecrypt is a method of a Bytes field and is in fns', () => {
    const sql = 'pgp_sym_decrypt("account"."secret", $1)';
    const plan = db.sql.public.account
      .select('id')
      .select('result', (f, fns) => fns.pgcryptoPgpSymDecrypt(f.secret, 'phrase'))
      .build();
    const method = accounts
      .select('id')
      .orderBy((a) => a.secret.pgcryptoPgpSymDecrypt('phrase').asc());
    const fn = accounts
      .select('id')
      .orderBy((a, { fns }) => fns.pgcryptoPgpSymDecrypt(a.secret, 'phrase').asc());
    const literal = db.sql.public.account
      .select('id')
      .select('result', (_, fns) => fns.pgcryptoPgpSymDecrypt(secret, 'phrase', 'convert-crlf=1'))
      .build();

    expect(db.toSql(plan)).toEqual(selected(sql, ['phrase']));
    expect(db.toSql(method.prepared.all().plan)).toEqual(ordered(sql, ['phrase']));
    expect(db.toSql(fn.prepared.all().plan)).toEqual(ordered(sql, ['phrase']));
    expect(db.toSql(literal)).toEqual(
      selected('pgp_sym_decrypt($1::bytea, $2, $3)', [secret, 'phrase', 'convert-crlf=1']),
    );
  });

  it('pgcryptoGenRandomBytes is in fns', () => {
    const plan = db.sql.public.account
      .select('id')
      .select('result', (_, fns) => fns.pgcryptoGenRandomBytes(16))
      .build();

    expect(db.toSql(plan)).toEqual(selected('gen_random_bytes($1)', [16]));
  });

  it.each([
    [
      'pgcryptoGenSalt',
      2,
      () => db.sql.public.account.select('h', (_, fns) => fns.pgcryptoGenSalt('bf', undefined)),
    ],
    [
      'pgcryptoCrypt',
      2,
      () => db.sql.public.account.select('h', (_, fns) => fns.pgcryptoCrypt('pw', missing)),
    ],
    [
      'pgcryptoPgpSymEncrypt',
      3,
      () => accounts.where((a) => a.email.pgcryptoPgpSymEncrypt('phrase', undefined).eq(secret)),
    ],
    [
      'pgcryptoPgpSymDecrypt',
      3,
      () => accounts.where((a) => a.secret.pgcryptoPgpSymDecrypt('phrase', undefined).eq('x')),
    ],
  ])('%s refuses undefined as argument %i', (method, argument, query) => {
    expect(query).toThrow(
      `${method} received undefined as argument ${argument}. Pass a value, or leave an optional argument out of the call.`,
    );
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    pgcryptoDigest: 2,
    pgcryptoHmac: 3,
    pgcryptoCrypt: 2,
    pgcryptoGenSalt: 2,
    pgcryptoPgpSymEncrypt: 3,
    pgcryptoPgpSymDecrypt: 3,
    pgcryptoGenRandomBytes: 1,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/text@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/text@1' } }),
  });

  it('covers every operation of the package', () => {
    expect(Object.keys(pgcrypto.queryOperations?.() ?? {}).sort()).toEqual(
      Object.keys(operandCounts).sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    const impl = pgcrypto.queryOperations?.()[name]?.impl;
    if (impl === undefined) return expect.unreachable(`${name} is not registered`);
    const resultNullable = (nullableIndex: number) =>
      Reflect.apply(
        impl,
        undefined,
        Array.from({ length: count }, (_, index) => operand(index === nullableIndex)),
      ).returnType.nullable;

    expect({
      noneNullable: resultNullable(-1),
      eachNullable: Array.from({ length: count }, (_, index) => resultNullable(index)),
    }).toEqual({ noneNullable: false, eachNullable: Array(count).fill(true) });
  });
});
