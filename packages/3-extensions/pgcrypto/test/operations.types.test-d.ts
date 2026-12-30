import citext from '@internal/extension-citext/runtime';
import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypesBase } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import pgcrypto from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract, extensions: [pgcrypto] });
const accounts = db.orm.public.Account;

describe('pgcrypto operation types', () => {
  test('the SQL query builder types hashes and encrypted values as bytes, and crypt as text', () => {
    const plan = db.sql.public.account
      .select((f, fns) => ({
        digest: fns.pgcryptoDigest(f.email, 'sha256'),
        hmac: fns.pgcryptoHmac(f.note, 'key', 'sha256'),
        crypt: fns.pgcryptoCrypt('password', f.passwordHash),
        salt: fns.pgcryptoGenSalt('bf', 12),
        encrypted: fns.pgcryptoPgpSymEncrypt(f.note, 'phrase', 'cipher-algo=aes256'),
        decrypted: fns.pgcryptoPgpSymDecrypt(f.secret, 'phrase'),
        random: fns.pgcryptoGenRandomBytes(16),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      digest: Uint8Array;
      hmac: Uint8Array | null;
      crypt: string | null;
      salt: string;
      encrypted: Uint8Array | null;
      decrypted: string | null;
      random: Uint8Array;
    }>();
  });

  test('a result is not null when no argument can be', () => {
    const plan = db.sql.public.account
      .select((f, fns) => ({
        digest: fns.pgcryptoDigest(f.email, 'sha256'),
        hmac: fns.pgcryptoHmac(f.email, 'key', 'sha256'),
        crypt: fns.pgcryptoCrypt('password', f.email),
        salt: fns.pgcryptoGenSalt(f.email),
        encrypted: fns.pgcryptoPgpSymEncrypt(f.email, 'phrase'),
        decrypted: fns.pgcryptoPgpSymDecrypt(new Uint8Array(), 'phrase'),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      digest: Uint8Array;
      hmac: Uint8Array;
      crypt: string;
      salt: string;
      encrypted: Uint8Array;
      decrypted: string;
    }>();
  });

  test('a result is nullable when any argument is, whichever it is', () => {
    const plan = db.sql.public.account
      .select((f, fns) => ({
        digest: fns.pgcryptoDigest('value', f.note),
        hmac: fns.pgcryptoHmac('value', 'key', f.note),
        crypt: fns.pgcryptoCrypt(f.note, 'salt'),
        salt: fns.pgcryptoGenSalt(f.note, 12),
        encrypted: fns.pgcryptoPgpSymEncrypt('value', 'phrase', f.note),
        decrypted: fns.pgcryptoPgpSymDecrypt(new Uint8Array(), f.note),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      digest: Uint8Array | null;
      hmac: Uint8Array | null;
      crypt: string | null;
      salt: string | null;
      encrypted: Uint8Array | null;
      decrypted: string | null;
    }>();
  });

  test('a method of a nullable field compares its result with null too', () => {
    accounts
      .where((a) => a.note.pgcryptoDigest('sha256').eq(null))
      .where((a) => a.note.pgcryptoHmac('key', 'sha256').eq(null))
      .where((a) => a.note.pgcryptoCrypt('salt').eq(null))
      .where((a) => a.note.pgcryptoPgpSymEncrypt('phrase').eq(null))
      .where((a) => a.secret.pgcryptoPgpSymDecrypt('phrase').eq(null));
  });

  test('a method of a field has a result that is nullable when the field or an argument can be, and only then', () => {
    accounts.where((a) => {
      expectTypeOf(a.email.pgcryptoCrypt('salt').returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(a.email.pgcryptoCrypt(a.email).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(a.email.pgcryptoCrypt(a.note).returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(a.note.pgcryptoCrypt('salt').returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(a.email.pgcryptoDigest('sha256').returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(
        a.email.pgcryptoHmac('key', 'sha256').returnType.nullable,
      ).toEqualTypeOf<false>();
      expectTypeOf(
        a.email.pgcryptoPgpSymEncrypt('phrase').returnType.nullable,
      ).toEqualTypeOf<false>();
      expectTypeOf(
        a.secret.pgcryptoPgpSymDecrypt('phrase').returnType.nullable,
      ).toEqualTypeOf<true>();
      return a.id.eq(1);
    });
  });

  test('decrypting a required Bytes field has a result that is not nullable', () => {
    const tags = postgres({ contract: varcharContract, extensions: [pgcrypto, citext] });
    tags.orm.public.Tag.where((t) => {
      expectTypeOf(
        t.sealed.pgcryptoPgpSymDecrypt('phrase').returnType.nullable,
      ).toEqualTypeOf<false>();
      return t.id.eq(1);
    });
  });

  test('the ORM offers the operations as methods of text fields and of Bytes fields, and in fns', () => {
    accounts
      .where((a) => a.email.pgcryptoDigest('sha256').eq(new Uint8Array()))
      .where((a) => a.note.pgcryptoHmac('key', 'sha256').eq(new Uint8Array()))
      .where((a, { fns }) => fns.eq(a.passwordHash, fns.pgcryptoCrypt('password', a.passwordHash)))
      .where((a) => a.note.pgcryptoPgpSymEncrypt('phrase').eq(new Uint8Array()))
      .where((a) => a.secret.pgcryptoPgpSymDecrypt('phrase').like('%noon'));
  });

  test('a method is on the fields of its argument type only, and the functions without a field are in fns only', () => {
    accounts.where((a) => {
      expectTypeOf(a.email).toHaveProperty('pgcryptoDigest');
      expectTypeOf(a.email).toHaveProperty('pgcryptoCrypt');
      expectTypeOf(a.email).not.toHaveProperty('pgcryptoPgpSymDecrypt');
      expectTypeOf(a.email).not.toHaveProperty('pgcryptoGenSalt');
      expectTypeOf(a.email).not.toHaveProperty('pgcryptoGenRandomBytes');
      expectTypeOf(a.secret).toHaveProperty('pgcryptoPgpSymDecrypt');
      expectTypeOf(a.secret).not.toHaveProperty('pgcryptoDigest');
      expectTypeOf(a.id).not.toHaveProperty('pgcryptoDigest');
      return a.id.eq(1);
    });
  });

  test('the arguments are typed: the bytea overloads are not offered', () => {
    db.sql.public.account.select((f, fns) => ({
      // @ts-expect-error digest of a bytea value is not covered
      digest: fns.pgcryptoDigest(f.secret, 'sha256'),
      // @ts-expect-error decryption takes bytes
      decrypted: fns.pgcryptoPgpSymDecrypt(f.email, 'phrase'),
      // @ts-expect-error the iteration count is a number
      salt: fns.pgcryptoGenSalt('bf', '12'),
      // @ts-expect-error the number of bytes is a number
      random: fns.pgcryptoGenRandomBytes('16'),
    }));
  });

  test('a hash or an encrypted value compares for equality only', () => {
    accounts.where((a) => {
      expectTypeOf(a.email.pgcryptoDigest('sha256')).toHaveProperty('eq');
      expectTypeOf(a.email.pgcryptoDigest('sha256')).not.toHaveProperty('lt');
      expectTypeOf(a.email.pgcryptoDigest('sha256')).not.toHaveProperty('like');
      return a.id.eq(1);
    });
  });

  test('update takes an operation in both query surfaces', () => {
    db.sql.public.account.update((f, fns) => ({
      passwordHash: fns.pgcryptoCrypt('password', fns.pgcryptoGenSalt('bf')),
      secret: fns.pgcryptoPgpSymEncrypt(f.note, 'phrase'),
    }));
    accounts.where({ id: 1 }).updateAll((_, { fns }) => ({
      passwordHash: fns.pgcryptoCrypt('password', fns.pgcryptoGenSalt('bf')),
      secret: fns.pgcryptoPgpSymEncrypt('note', 'phrase'),
    }));
  });

  test('create, insert and upsert take no operation', () => {
    db.sql.public.account.select((_, fns) => {
      const passwordHash = fns.pgcryptoCrypt('password', fns.pgcryptoGenSalt('bf'));
      // @ts-expect-error create takes values
      accounts.create({ id: 1, email: 'a', passwordHash });
      // @ts-expect-error createAll takes values
      accounts.createAll([{ id: 1, email: 'a', passwordHash }]);
      // @ts-expect-error insert takes values
      db.sql.public.account.insert([{ id: 1, email: 'a', passwordHash }]);
      // @ts-expect-error the create of an upsert takes values
      accounts.upsert({ create: { id: 1, email: 'a', passwordHash }, update: {} });
      // @ts-expect-error the update of an upsert takes values
      accounts.upsert({ create: { id: 1, email: 'a' }, update: { passwordHash } });
      return { passwordHash };
    });
  });

  test('varchar, char and citext fields have the pgcrypto methods, typed as on text', () => {
    const tags = postgres({ contract: varcharContract, extensions: [pgcrypto, citext] });
    tags.orm.public.Tag.where((t) => {
      expectTypeOf(t.name).toHaveProperty('pgcryptoDigest');
      expectTypeOf(t.code).toHaveProperty('pgcryptoDigest');
      expectTypeOf(t.label).toHaveProperty('pgcryptoDigest');
      return t.label.pgcryptoDigest('sha256').eq(new Uint8Array());
    });
    const plan = tags.sql.public.tag
      .select((f, fns) => ({
        digest: fns.pgcryptoDigest(f.label, f.name),
        hash: fns.pgcryptoCrypt(f.code, f.name),
      }))
      .build();
    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      digest: Uint8Array;
      hash: string;
    }>();
  });

  // crypt returns text, and an update of a varchar column takes an expression of the column's own codec.
  test('a varchar column takes the hash through fns.raw', () => {
    const tags = postgres({ contract: varcharContract, extensions: [pgcrypto, citext] });
    // @ts-expect-error a varchar column does not take a text expression
    tags.sql.public.tag.update((_, fns) => ({
      name: fns.pgcryptoCrypt('password', fns.pgcryptoGenSalt('bf')),
    }));
    tags.sql.public.tag.update((_, fns) => ({
      name: fns.raw`${fns.pgcryptoCrypt('password', fns.pgcryptoGenSalt('bf'))}`.returns(
        'sql/varchar@1',
      ),
    }));
  });

  test('each entry is a query operation, and the contract accepts the record of them', () => {
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<QueryOperationTypesBase>();
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<Record<string, unknown>>();
  });
});
