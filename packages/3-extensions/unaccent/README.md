# @internal/extension-unaccent

PostgreSQL `unaccent` extension pack for Prisma 8. Published as the `/unaccent` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`unaccent` is a contrib module that ships with PostgreSQL. Its `unaccent` function removes accents from text: `unaccent('Chloé Dubois')` is `'Chloe Dubois'`. Combined with `ilike`, it makes a search match without regard to accents or case, so `'jose'` finds `'José Álvarez'`.

The pack adds no type. It adds one query operation on every text field.

## Responsibilities

- **Operations**: `unaccent` on every field whose codec has the `textual` trait, as a field method in the ORM and in `fns` in the ORM and the SQL query builder.
- **Indexes**: none of its own. PostgreSQL cannot index `unaccent(...)` directly; see "Indexes".
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `unaccent`.
- **No type, no codec and no capability.**

## Declare the extension

Your contract declares the extension:

```prisma
extension unaccent {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

unaccent adds no type, so without the declaration no table fails to create. A query that uses the operation fails when it runs, with `function unaccent(text) does not exist`, and the index under "Indexes" cannot be created.

<!-- shared setup -->
On Azure Database for PostgreSQL, add `unaccent` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension unaccent {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension unaccent {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase for the `postgres` role. Otherwise PostgreSQL does not find the `unaccent` function, and you get the error above although the extension is installed; declare the extension at the top level instead.
- `namespace unbound { extension unaccent {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.
<!-- /shared setup -->

In a TypeScript contract, register the pack in `extensions` and list the declaration in `entities`. Without the pack in `extensions`, the operation is not typed:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import unaccent from '@prisma/orm-postgres-contrib/unaccent/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { unaccent },
    entities: [extension('unaccent')],
  },
  ({ field, model, type }) => ({
    // models
  }),
);
```

<!-- shared setup -->
To choose the schema, write `extension('unaccent', { namespace: 'extensions' })`, or `extension('unaccent', { namespace: unbound })` with `unbound` imported from the same module.
<!-- /shared setup -->

<!-- shared setup -->
## Configuration

Add the pack to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import unaccent from '@prisma/orm-postgres-contrib/unaccent/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [unaccent],
  }),
});
```

At runtime, pass `@prisma/orm-postgres-contrib/unaccent/runtime` in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import unaccent from '@prisma/orm-postgres-contrib/unaccent/runtime';

const db = postgres({ contract, url, extensions: [unaccent] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` in a TypeScript contract. Only the generated `contract.d.ts` imports `operation-types`.
<!-- /shared setup -->

## Operations

| Operation | SQL | Returns |
| --- | --- | --- |
| `unaccent()` | `unaccent(field)` | the text without accents, as `text` |

It applies to every text field: `String` fields, `varchar` and `char` columns, `citext` columns, and any other field whose codec has the `textual` trait. Through `fns`, it also takes a string: `fns.unaccent('%José%')`.

To search without regard to accents or case, compare with `ilike` through `fns`:

```typescript
const people = await db.orm.public.Person.where((p, { fns }) =>
  fns.ilike(fns.unaccent(p.name), fns.unaccent(pattern)),
)
  .select('id')
  .orderBy((p) => p.id.asc())
  .all();
```

With `pattern` set to `'%jose%'` or `'%JOSÉ%'`, this finds both `'José Álvarez'` and `'Jose Smith'`. `fns.unaccent(pattern)` removes the accents from the pattern too; when the pattern never has any, pass it as it is: `fns.ilike(fns.unaccent(p.name), '%jose%')`.

`ilike` goes through `fns` because the text a method returns offers only the comparison methods, such as `eq`, `like` and `isNull`, which compare with regard to case:

```typescript
const people = await db.orm.public.Person.where((p) => p.name.unaccent().like('Jose %'))
  .select('id')
  .orderBy((p) => p.nickname.unaccent().asc())
  .all();
```

In the SQL query builder, the operation is in `fns`:

```typescript
const plan = db.sql.public.person
  .select('id')
  .where((f, fns) => fns.ilike(fns.unaccent(f.name), fns.unaccent('%chloé%')))
  .build();
const rows = await db.query(plan).toArray();
```

The result is `text`, also on a `citext` field: PostgreSQL casts `citext` to `text` for `unaccent`, so `p.label.unaccent().eq('cafe creme')` does not find `'Café Crème'`. Use `ilike`, as above.

## Indexes

PostgreSQL refuses `unaccent(...)` in an index, with `functions in index expression must be marked IMMUTABLE`. `unaccent` is only `STABLE`, because its result depends on the dictionary it finds through the search path and on that dictionary's rules file. So a query with `unaccent` reads every row of the table.

To index accent-insensitive search, wrap `unaccent` in a function you declare immutable, and index the wrapper with a trigram operator class from pg_trgm, which serves `ilike`. A contract cannot declare a function, so the wrapper is raw SQL:

```sql
CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  RETURN unaccent('unaccent'::regdictionary, $1)
```

PostgreSQL resolves `unaccent` and the dictionary when it creates a function written with `RETURN`, so the extension must exist first, with its schema on the search path. Before it exists, `CREATE FUNCTION` fails with `text search dictionary "unaccent" does not exist`.

Declare the index in the contract, on the wrapper, with pg_trgm declared too. The pg_trgm pack need not be in `extensions`: the index uses only pg_trgm's operator class, which the declaration installs.

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension unaccent {}
extension pg_trgm {}

model Person {
  id       Int     @id
  name     String
  nickname String?

  @@index(expression: sql`immutable_unaccent("name") gin_trgm_ops`, type: "gin", name: "person_name_unaccent")
  @@map("person")
}
```

In a TypeScript contract, the same index is, with `sql` from `@prisma/orm-postgres/contract-builder`. With `type:`, the builder also requires `options`; `{}` means none:

```typescript
indexes: [
  constraints.index({
    expression: sql`immutable_unaccent("name") gin_trgm_ops`,
    type: 'gin',
    options: {},
    name: 'person_name_unaccent',
  }),
],
```

The index serves a query that calls the wrapper, not `unaccent`, so call the wrapper through `fns.raw`. A query with `fns.unaccent(p.name)` still works, but reads every row:

```typescript
db.orm.public.Person.select('id').where((p, { fns }) =>
  fns.ilike(fns.raw`immutable_unaccent(${p.name})`.returns('pg/text@1'), fns.unaccent('%jose%')),
);
```

### Creating the wrapper on each database

Every database needs the wrapper before the index is created.

**With `migration plan` and `db migrate`**, the wrapper goes into a migration, so every database the migrations build gets it: a teammate's, CI's and a preview's. This is the way to do it unless the database is yours alone.

1. Add the index to the contract and run `prisma migration plan`.
2. In the new migration's `migration.ts`, define the `rawSql` operation below, and add `rawSql` to the file's import from `@prisma/orm-postgres/migration`.
3. Put `createImmutableUnaccent` in the `operations` list before the `this.createIndex(...)` call for `person_name_unaccent`. When the same migration also creates the `unaccent` extension, put it after that operation. Its precheck and postcheck test whether the function exists, so it does nothing on a database that already has it.
4. Run `node <migration dir>/migration.ts`, with the directory `migration plan` printed. This writes the step into the migration's `ops.json`, which `db migrate` reads. Without it, `db migrate` runs the operations from before your edit and fails at the index.
5. Run `prisma db migrate`.

```typescript
const createImmutableUnaccent = rawSql({
  id: 'function.immutable_unaccent',
  label: 'Create function "immutable_unaccent"',
  operationClass: 'additive',
  target: { id: 'postgres' },
  precheck: [
    {
      description: 'function "immutable_unaccent" does not exist',
      sql: "SELECT to_regprocedure('immutable_unaccent(text)') IS NULL",
    },
  ],
  execute: [
    {
      description: 'create function "immutable_unaccent"',
      sql: `CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  RETURN unaccent('unaccent'::regdictionary, $1)`,
    },
  ],
  postcheck: [
    {
      description: 'function "immutable_unaccent" exists',
      sql: "SELECT to_regprocedure('immutable_unaccent(text)') IS NOT NULL",
    },
  ],
});
```

**With `db init` or `db update`**, on a database only you use, create the extension and the wrapper by hand first, with `psql` or any SQL client, then run the command. Create the extension in the schema your contract declares it in: `CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public` for a top-level `extension unaccent {}`, or `CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA extensions` for `namespace extensions { ... }`, after `CREATE SCHEMA IF NOT EXISTS extensions`, because a new database does not have that schema. Then run the `CREATE FUNCTION` above. `db init` accepts the extension that is already installed. Nothing in the repository records these statements, so every other database built this way needs them too: put them in the script that sets up your local and CI databases.

### What to know about this form

- **The wrapper comes first.** Without it, `db init`, `db update` or `db migrate` fails at the index with `function immutable_unaccent(text) does not exist`, and the apply rolls back.
- **Declare the index in the contract.** An index you create by hand is not in the contract, so the next `db update` drops it.
- **Building the index blocks writes.** On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.
- **The expression names the database column, quoted:** `"name"`, or the name in `@map` when the field has one.
- **Use `name:`, not `map:`.** The name gains a hash suffix, such as `person_name_unaccent_1a2b3c4d`, which changes when the index changes.
- **`db verify` does not compare the expression of an index.** It finds the index by its name, and compares only its type, options and uniqueness. It does not check the wrapper function.
- **If you change the dictionary's rules file**, rebuild the index with `REINDEX`: it holds the text as the old rules unaccented it.

## Prisma 7 projects

A Prisma 7 schema that lists the extension (`extensions = [unaccent]`) reads as `namespace unbound { extension unaccent {} }`: the extension is wherever the search path finds it, as Prisma 7 created it. With `extensions = [unaccent(schema: "extensions")]` it reads as the extension in that schema. Compose the pack in `prisma.config.ts` as above to use the operation. Prisma 7 had no `unaccent` operation, so queries that used it through raw SQL can move to `fns.unaccent`.

## What this package does not cover

- **The two-argument form, `unaccent(dictionary, text)`.** Use `fns.raw`.
- **An index on `unaccent(...)` without a wrapper function**, which PostgreSQL refuses, and declaring the wrapper in the contract.
- **The `unaccent` text search dictionary in a text search configuration.** Use raw SQL.

## Capabilities

The pack declares no capabilities. Its operation is available wherever the client composes it.

## References

- [unaccent in the PostgreSQL documentation](https://www.postgresql.org/docs/current/unaccent.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
- [ADR 342 — A name we add never hides or breaks a name a user or an extension chose](../../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)
