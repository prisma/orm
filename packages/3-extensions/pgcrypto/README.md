# @internal/extension-pgcrypto

PostgreSQL `pgcrypto` extension pack for Prisma 8. Published as the `/pgcrypto` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`pgcrypto` is a contrib module that ships with PostgreSQL. It hashes and encrypts inside the database: `crypt` with `gen_salt` hashes passwords, `digest` and `hmac` compute checksums, and `pgp_sym_encrypt` with `pgp_sym_decrypt` encrypts a value with a passphrase.

The pack adds no type and no index. It adds query operations.

## Responsibilities

- **Operations**: seven query operations. Four take a text field, one takes a `Bytes` field, and two take no field and are only in `fns`.
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `pgcrypto`.
- **No type, no codec, no index and no capability.**

## Security

Read this before you use the operations.

- **The database server sees your plain text.** Passwords, keys and data travel between your application and pgcrypto in clear text. Connect locally or over SSL, and trust the database's system and database administrators. If you cannot, hash or encrypt in your application instead. See [pgcrypto's security limitations](https://www.postgresql.org/docs/current/pgcrypto.html#PGCRYPTO-NOTES-SEC-LIMITS).
- **Passwords and keys can end up in logs.** Prisma sends them as query parameters. PostgreSQL writes parameter values to its log when it logs statements (`log_statement`, `log_min_duration_statement`), in full unless [`log_parameter_max_length`](https://www.postgresql.org/docs/current/runtime-config-logging.html#GUC-LOG-PARAMETER-MAX-LENGTH) says otherwise. A slow password hash is the kind of statement `log_min_duration_statement` catches. Set `log_parameter_max_length = 0` to keep values out of those logs, and `log_parameter_max_length_on_error` at its default, `0`. Middleware that logs parameters and monitoring tools that capture them keep them too.
- **`digest` and `hmac` are not for passwords.** They are fast, so a stolen hash can be guessed fast. Use `crypt` with `gen_salt`, which are slow on purpose and salted.

## Declare the extension

Your contract declares the extension:

```prisma
extension pgcrypto {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

pgcrypto adds no type, so without the declaration no table fails to create. A query that uses an operation fails when it runs, with an error such as `function gen_salt(unknown) does not exist`.

### Column defaults

A column default may call pgcrypto, and `db init` creates the extension before the table. Write a text argument with the cast PostgreSQL adds to it, `'hex'::text`, or `db init` fails its schema check:

```prisma
token String @default(sql`encode(gen_random_bytes(16), 'hex'::text)`)
```

In a Prisma 7 schema that is `@default(dbgenerated("encode(gen_random_bytes(16), 'hex'::text)"))`.

<!-- shared setup -->
On Azure Database for PostgreSQL, add `pgcrypto` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension pgcrypto {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension pgcrypto {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise PostgreSQL does not find pgcrypto's functions, and you get the error above although the extension is installed; declare the extension at the top level instead.
- `namespace unbound { extension pgcrypto {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.
<!-- /shared setup -->

The examples below use this model:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension pgcrypto {}

model Account {
  id           Int     @id
  email        String  @unique
  passwordHash String?
  note         String?
  secret       Bytes?
  noteHmac     Bytes?
  tokenHash    Bytes?  @unique

  @@map("account")
}
```

`passwordHash` is optional on purpose. A required text column added to a table with rows is filled with `''`, and a password check on such a row fails the whole query with `invalid salt`.

In a TypeScript contract, register the pack in `extensions` and list the declaration in `entities`. Without the pack in `extensions`, the operations are not typed:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import pgcrypto from '@prisma/orm-postgres-contrib/pgcrypto/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pgcrypto },
    entities: [extension('pgcrypto')],
  },
  ({ field, model, type }) => ({
    // models
  }),
);
```

<!-- shared setup -->
To choose the schema, write `extension('pgcrypto', { namespace: 'extensions' })`, or `extension('pgcrypto', { namespace: unbound })` with `unbound` imported from the same module.
<!-- /shared setup -->

<!-- shared setup -->
## Configuration

Add the pack to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import pgcrypto from '@prisma/orm-postgres-contrib/pgcrypto/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [pgcrypto],
  }),
});
```

At runtime, pass `@prisma/orm-postgres-contrib/pgcrypto/runtime` in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import pgcrypto from '@prisma/orm-postgres-contrib/pgcrypto/runtime';

const db = postgres({ contract, url, extensions: [pgcrypto] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` in a TypeScript contract. Only the generated `contract.d.ts` imports `operation-types`.
<!-- /shared setup -->

## Operations

| Operation | SQL | Returns |
| --- | --- | --- |
| `pgcryptoCrypt(password, salt)` | `crypt(password, salt)` | the password hash, a `string` |
| `pgcryptoGenSalt(type, iterationCount?)` | `gen_salt(type, iterationCount)` | a new random salt for `pgcryptoCrypt`, a `string`; only in `fns` |
| `pgcryptoDigest(data, algorithm)` | `digest(data, algorithm)` | a hash of the text, a `Uint8Array`; `algorithm` is a name such as `'sha256'` or `'sha512'` |
| `pgcryptoHmac(data, key, algorithm)` | `hmac(data, key, algorithm)` | a keyed hash of the text, a `Uint8Array` |
| `pgcryptoPgpSymEncrypt(data, passphrase, options?)` | `pgp_sym_encrypt(data, passphrase, options)` | the text as an encrypted PGP message, a `Uint8Array` |
| `pgcryptoPgpSymDecrypt(message, passphrase, options?)` | `pgp_sym_decrypt(message, passphrase, options)` | the text of a PGP message, a `string` |
| `pgcryptoGenRandomBytes(count)` | `gen_random_bytes(count)` | from 1 to 1024 random bytes, a `Uint8Array`; only in `fns` |

`pgcryptoCrypt`, `pgcryptoDigest`, `pgcryptoHmac` and `pgcryptoPgpSymEncrypt` are also methods of every text field (`String`, `varchar`, `char`, `citext` and any other field whose codec has the `textual` trait), and `pgcryptoPgpSymDecrypt` is a method of every `Bytes` field. A method takes the field as the first argument. So `a.passwordHash.pgcryptoCrypt(x)` hashes the stored hash with `x` as the salt, which is not a password check: use `fns.pgcryptoCrypt(password, a.passwordHash)`.

- An argument that is `undefined` throws before the query runs.
- A result is `null` when an argument is, and its type says so: `pgcryptoPgpSymDecrypt` of an optional field is `string | null`, and of a required one `string`. No operation returns null otherwise. `pgcryptoGenRandomBytes` is never null.
- A `Uint8Array` result of a field method has `eq` and the other equality methods, and no ordering or `like`. Compare a result from `fns` with `fns.eq`.
- A value PostgreSQL refuses fails the whole query: an unknown algorithm, a salt that is empty, an empty passphrase (`Illegal argument to function`), a wrong passphrase or a damaged message (`Wrong key or corrupt data`).

In the ORM client, the operations are in `where`, `orderBy` and the values of `update`. To select a computed value, such as a decrypted text, use the SQL query builder.

## Passwords

### Storing a password

`update` takes an operation, in the ORM client:

```typescript
await db.orm.public.Account.where({ id }).updateAndCount((_, { fns }) => ({
  passwordHash: fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf', 12)),
}));
```

and in the SQL query builder:

```typescript
const plan = db.sql.public.account
  .update((_, fns) => ({
    passwordHash: fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf', 12)),
  }))
  .where((f, fns) => fns.eq(f.id, id))
  .build();
await db.execute(plan);
```

`create`, `createAll`, `insert` and `upsert` take values only, not operations. TypeScript refuses an operation there. **Do not silence that error**: the query would succeed and store a description of the operation instead of a hash.

To create a row with a hash, compute the hash with a query first, which keeps everything `create` does, such as defaults and relations:

```typescript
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
```

or insert the row in one raw statement, which fills only the columns it names and the database's own defaults:

```typescript
await db.execute(
  db.raw.sql`INSERT INTO "public"."account" ("id", "email", "passwordHash")
    VALUES (${id}, ${email}, crypt(${password}, gen_salt('bf', 12)))`
    .affectedCount()
    .build(),
);
```

A write returns the whole row, the hash with it, so name the fields you want back with `select` before you send a row to a client.

A `varchar` column does not take the `text` result of `pgcryptoCrypt` as it is. Wrap it: ``fns.raw`${fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf', 12))}`.returns('sql/varchar@1')``. A `bf` hash is 60 characters.

### Checking a password

Hash the given password with the stored hash as the salt, and compare the result with the stored hash:

```typescript
const account = await db.orm.public.Account.where({ email })
  .where((a, { fns }) => fns.eq(a.passwordHash, fns.pgcryptoCrypt(password, a.passwordHash)))
  .select('id')
  .first();
```

`account` is `null` for a wrong password, an unknown email and a row without a hash. An unknown email answers faster, because nothing is hashed, so response times can show which emails have an account.

### Hashing passwords you stored as plain text

Add the hash as an optional field beside the old column, then hash every row in one update. Here `note` stands for the old column:

```typescript
await db.orm.public.Account.where((a) => a.note.isNotNull())
  .where((a) => a.note.neq(''))
  .updateAndCount((a, { fns }) => ({
    passwordHash: fns.pgcryptoCrypt(a.note, fns.pgcryptoGenSalt('bf', 12)),
    note: null,
  }));
```

Leave out rows with an empty password: an empty text there usually means no password, and pgcrypto hashes it like any other, so the empty password would then log in. For the same reason, have your application refuse an empty password. Each row gets its own salt. The update is one transaction that takes the time of one slow hash for every row, and holds its row locks until it ends, so on a large table update a range of rows at a time. Remove the old column afterwards. Do not tell the migration planner that the old column was renamed to the hash: a rename keeps the plain text. Backups and replicas taken before still hold it.

### Choosing an algorithm for `gen_salt`

Use `'bf'` (Blowfish). It is slow on purpose, its salt has 128 bits, and you can raise its iteration count as computers get faster. It reads only the first 72 bytes of a password, so refuse a longer one where a password is set. Do not refuse it at login: a longer password that is already hashed, for example by the update above, still logs in.

The count of `'bf'` goes from 4 to 31 and is 6 when you leave it out. Each step up roughly doubles the time of a hash, on your database server, for every password you store or check. Time it there and pick a count: pgcrypto's documentation calls more than 100 hashes a second probably too fast, and fewer than 4 a second too slow to use. The `12` in the examples is a starting point.

The others: `'des'` and `'md5'` cannot be made slower, `'des'` and `'xdes'` read only the first 8 characters, and `'sha256crypt'` and `'sha512crypt'`, from PostgreSQL 18, take a password of any length but have a default count that is too low. See [pgcrypto's password hashing functions](https://www.postgresql.org/docs/current/pgcrypto.html#PGCRYPTO-PASSWORD-HASHING-FUNCS).

## Encrypting a value

Encrypt in an update:

```typescript
await db.orm.public.Account.where((a) => a.note.isNotNull()).updateAll((a, { fns }) => ({
  secret: fns.pgcryptoPgpSymEncrypt(a.note, key),
  note: null,
}));
```

and decrypt in a query of the SQL query builder:

```typescript
const read = db.sql.public.account
  .select('id', 'note')
  .select((f, fns) => ({ read: fns.pgcryptoPgpSymDecrypt(f.secret, key) }))
  .where((f, fns) => fns.eq(f.id, 1))
  .build();
```

`key` is a passphrase your application keeps outside the database, such as in an environment variable.

- Encrypting the same text twice gives different bytes, so you cannot search an encrypted column by encrypting the value again. A filter that decrypts it reads every row.
- If the passphrase is lost, the data cannot be recovered.
- One row encrypted with another passphrase fails the whole query.
- The default cipher is AES-128. Pass `'cipher-algo=aes256'` as `options` for AES-256. See [the PGP options](https://www.postgresql.org/docs/current/pgcrypto.html#PGCRYPTO-PGP-ENC-FUNCS).
- Encrypting a column you already have does not remove its plain text everywhere: backups and replicas taken before still hold it.
- pgcrypto does not resist [side-channel attacks](https://en.wikipedia.org/wiki/Side-channel_attack). For example, the time to decrypt varies between messages of one size.

### Searching an encrypted value

Store an HMAC of the value, made with a second key, in its own `Bytes` field, and set both in one update:

```typescript
await db.orm.public.Account.where((a) => a.note.isNotNull()).updateAll((a, { fns }) => ({
  secret: fns.pgcryptoPgpSymEncrypt(a.note, key),
  noteHmac: fns.pgcryptoHmac(a.note, hmacKey, 'sha256'),
  note: null,
}));
```

```typescript
const found = await db.orm.public.Account.where((a, { fns }) =>
  fns.eq(a.noteHmac, fns.pgcryptoHmac(value, hmacKey, 'sha256')),
)
  .select('id')
  .all();
```

The HMAC shows which rows hold the same value. Keep `hmacKey` as carefully as the passphrase.

### Changing the passphrase

Encrypt again in one update, with the same `options` as before:

```typescript
await db.orm.public.Account.where((a) => a.secret.isNotNull()).updateAndCount((a, { fns }) => ({
  secret: fns.pgcryptoPgpSymEncrypt(fns.pgcryptoPgpSymDecrypt(a.secret, oldKey), newKey),
}));
```

One update is one transaction. If you change a large table in ranges, record which passphrase each row uses, because decrypting a row with the wrong one fails the whole query.

## Tokens

A session or API token made of many random bytes cannot be guessed, so it needs no slow hash. To check a token without storing it, store its SHA-256 hash and look the row up by that hash. Encrypt a token only when you must read it back.

`create` takes values only, so make the token and its hash in your application, where the token also never reaches the database server. The hash is the same bytes as `pgcryptoDigest(token, 'sha256')` gives. `pgcryptoGenRandomBytes` makes random bytes in the database, in a query or an update; a token is better made in your application.

```typescript
import { createHash, randomBytes } from 'node:crypto';

const hashToken = (token: string) => createHash('sha256').update(token).digest();
```

```typescript
const token = randomBytes(32).toString('base64url');
await db.orm.public.Account.select('id').create({ id, email, tokenHash: hashToken(token) });
```

```typescript
const account = await db.orm.public.Account.where({ tokenHash: hashToken(presented) })
  .select('id')
  .first();
```

## Prisma 7 projects

A Prisma 7 schema that lists the extension (`extensions = [pgcrypto]`) reads as `namespace unbound { extension pgcrypto {} }`: the extension is wherever the search path finds it, as Prisma 7 created it. With `extensions = [pgcrypto(schema: "extensions")]` it reads as the extension in that schema. Compose the pack in `prisma.config.ts` as above to use the operations. Prisma 7 had no pgcrypto operations, so queries that used them through raw SQL can move to the `pgcrypto*` operations.

A column default that calls pgcrypto needs the cast that [Column defaults](#column-defaults) describes.

## What this package does not cover

- **The `bytea` forms of `digest`, `hmac` and PGP encryption** (`pgp_sym_encrypt_bytea`, `pgp_sym_decrypt_bytea`). The operations take text.
- **Public-key PGP** (`pgp_pub_encrypt`, `pgp_pub_decrypt`, `pgp_key_id`), raw encryption (`encrypt`, `decrypt` and their `_iv` forms), `armor` and `dearmor`. Use raw SQL.
- **`gen_random_uuid`**, which PostgreSQL has without pgcrypto.

## Capabilities

The pack declares no capabilities. Its operations are available wherever the client composes it.

## References

- [pgcrypto in the PostgreSQL documentation](https://www.postgresql.org/docs/current/pgcrypto.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
