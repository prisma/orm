# @internal/extension-fuzzystrmatch

PostgreSQL `fuzzystrmatch` extension pack for Prisma 8. Published as the `/fuzzystrmatch` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`fuzzystrmatch` is a contrib module that ships with PostgreSQL. It finds texts that are spelled almost alike or sound alike: the Levenshtein distance counts the edits that turn one text into another, and Soundex, Metaphone and Double Metaphone turn a word into a code that similar-sounding words share, so `'Smyth'` finds `'Smith'`.

The pack adds no type. It adds query operations on every text field.

## Responsibilities

- **Operations**: seven query operations on every field whose codec has the `textual` trait, as field methods in the ORM and in `fns` in the ORM and the SQL query builder.
- **Indexes**: none of its own. An expression index on a code is an index of the Postgres target; see "Indexes".
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `fuzzystrmatch`.
- **No type, no codec and no capability.**

## Declare the extension

Your contract declares the extension:

```prisma
extension fuzzystrmatch {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before anything that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

fuzzystrmatch adds no type, so without the declaration no table fails to create. A query that uses an operation fails when it runs, with `function levenshtein(text, unknown) does not exist`, and an index on a code fails to create.

<!-- shared setup -->
On Azure Database for PostgreSQL, add `fuzzystrmatch` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension fuzzystrmatch {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension fuzzystrmatch {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase for the `postgres` role. Otherwise PostgreSQL does not find fuzzystrmatch's functions, and you get the error above although the extension is installed; declare the extension at the top level instead.
- `namespace unbound { extension fuzzystrmatch {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.
<!-- /shared setup -->

In a TypeScript contract, register the pack in `extensions` and list the declaration in `entities`. Without the pack in `extensions`, the operations are not typed:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import fuzzystrmatch from '@prisma/orm-postgres-contrib/fuzzystrmatch/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { fuzzystrmatch },
    entities: [extension('fuzzystrmatch')],
  },
  ({ field, model, type }) => ({
    // models
  }),
);
```

<!-- shared setup -->
To choose the schema, write `extension('fuzzystrmatch', { namespace: 'extensions' })`, or `extension('fuzzystrmatch', { namespace: unbound })` with `unbound` imported from the same module.
<!-- /shared setup -->

<!-- shared setup -->
## Configuration

Add the pack to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import fuzzystrmatch from '@prisma/orm-postgres-contrib/fuzzystrmatch/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [fuzzystrmatch],
  }),
});
```

At runtime, pass `@prisma/orm-postgres-contrib/fuzzystrmatch/runtime` in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import fuzzystrmatch from '@prisma/orm-postgres-contrib/fuzzystrmatch/runtime';

const db = postgres({ contract, url, extensions: [fuzzystrmatch] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` in a TypeScript contract. Only the generated `contract.d.ts` imports `operation-types`.
<!-- /shared setup -->

## Operations

Every operation applies to every text field: `String` fields, `varchar` and `char` columns, `citext` columns, and any other field whose codec has the `textual` trait. A text argument is a string or another text field; a number argument is a number.

| Operation | SQL | Returns |
| --- | --- | --- |
| `fuzzyLevenshtein(text)` | `levenshtein(field, text)` | the number of single-character insertions, deletions and substitutions that turn the field into `text` |
| `fuzzyLevenshteinLessEqual(text, maxDistance)` | `levenshtein_less_equal(field, text, maxDistance)` | the same distance when it is at most `maxDistance`, and otherwise some number above `maxDistance`; faster when only small distances matter |
| `fuzzySoundex()` | `soundex(field)` | the four-character Soundex code, such as `'S530'` for `'Smith'` |
| `fuzzyDifference(text)` | `difference(field, text)` | a similarity, not a distance: how many of the four Soundex characters match, from 0 to 4; 4 means the codes are equal |
| `fuzzyMetaphone(maxLength)` | `metaphone(field, maxLength)` | the Metaphone code, at most `maxLength` characters |
| `fuzzyDmetaphone()` | `dmetaphone(field)` | the primary Double Metaphone code |
| `fuzzyDmetaphoneAlt()` | `dmetaphone_alt(field)` | the alternative Double Metaphone code |

What PostgreSQL's functions do with your data:

- **They compare with regard to case.** `levenshtein('Smith', 'SMITH')` is 4, also on a `citext` field, which PostgreSQL casts to `text` for these functions.
- **`levenshtein` takes texts of at most 255 characters.** One longer value fails the whole query with `levenshtein argument exceeds maximum length of 255 characters`. A length condition beside it does not help, because PostgreSQL may evaluate the conditions of a `where` in any order. When a field can hold longer text, compare its first 255 characters:

  ```typescript
  db.orm.public.Person.where((p, { fns }) =>
    fns.lte(fns.fuzzyLevenshtein(fns.raw`left(${p.name}, 255)`.returns('pg/text@1'), 'Smith'), 1),
  );
  ```

- **Soundex, Metaphone and Double Metaphone do not work well with multibyte encodings such as UTF-8.** Use them on names in plain Latin letters, and `fuzzyLevenshtein` elsewhere.

In the ORM, each operation is a method of a text field and is also in `fns`. A number or a code a method returns has the comparison methods:

```typescript
const close = await db.orm.public.Person.where((p) => p.name.fuzzyLevenshtein('Smith').lte(1))
  .select('id')
  .all();

const nearest = await db.orm.public.Person.select('id')
  .orderBy([(p) => p.name.fuzzyLevenshtein('Smithson').asc(), (p) => p.id.asc()])
  .limit(2)
  .all();
```

To compare a field's code with the code of a value, put both through `fns`:

```typescript
const soundsLike = await db.orm.public.Person.where((p, { fns }) =>
  fns.eq(fns.fuzzyDmetaphone(p.name), fns.fuzzyDmetaphone('Smithe')),
)
  .select('id')
  .all();
```

### Choosing a phonetic code

Soundex is the oldest and coarsest: the first letter and three digits, built for English surnames. Metaphone follows English pronunciation more closely. Double Metaphone also handles names from other languages, and gives a word an alternative code when it has two likely pronunciations; for names it is usually the best choice. To match more spellings, compare the alternative codes too:

```typescript
db.orm.public.Person.where((p, { fns }) =>
  fns.or(
    fns.eq(fns.fuzzyDmetaphone(p.name), fns.fuzzyDmetaphone(term)),
    fns.eq(fns.fuzzyDmetaphone(p.name), fns.fuzzyDmetaphoneAlt(term)),
    fns.eq(fns.fuzzyDmetaphoneAlt(p.name), fns.fuzzyDmetaphone(term)),
  ),
);
```

With `term` set to `'Smith'`, this also finds `'Schmidt'`, whose primary code is the alternative code of `'Smith'`. An index for this form needs one index on `dmetaphone(...)` and one on `dmetaphone_alt(...)`.

### In the SQL query builder

The operations are in `fns`:

```typescript
const plan = db.sql.public.person
  .select('id')
  .select((f, fns) => ({
    levenshtein: fns.fuzzyLevenshtein(f.name, 'Smith'),
    levenshteinLessEqual: fns.fuzzyLevenshteinLessEqual(f.name, 'Smith', 2),
    soundex: fns.fuzzySoundex(f.name),
    metaphone: fns.fuzzyMetaphone(f.name, 4),
  }))
  .orderBy('id')
  .build();
const rows = await db.query(plan).toArray();
```

## Indexes

A query that filters or orders by a distance reads every row: no index serves `levenshtein`. On a large table, you can narrow the rows first with a condition an index serves, such as pg_trgm's `trgmSimilar` with a trigram index, which needs the pg_trgm pack composed as well. That drops true matches on short texts: `'Kat'` is one edit from `'Cat'`, but they share too few trigrams for `'Kat' % 'Cat'` at the default threshold. Use it only when the texts are long enough, or lower the threshold for the query.

The functions are immutable, so an expression index on a code serves an equality on that code, such as the `fuzzyDmetaphone` query above:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension fuzzystrmatch {}

model Person {
  id       Int     @id
  name     String
  nickname String?

  @@index(expression: sql`dmetaphone("name")`, name: "person_name_dmetaphone")
  @@map("person")
}
```

In a TypeScript contract, the same index is, with `sql` from `@prisma/orm-postgres/contract-builder`. Without `type:`, leave out `options` too; with `type:`, the builder requires `options` (`{}` for none):

```typescript
indexes: [
  constraints.index({
    expression: sql`dmetaphone("name")`,
    name: 'person_name_dmetaphone',
  }),
],
```

What to know about this form:

- **The query must compute the code the index holds**: `fns.eq(fns.fuzzyDmetaphone(p.name), ...)` uses an index on `dmetaphone("name")`, and not one on `soundex("name")`.
- **Building the index blocks writes.** On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.
- **The expression names the database column, quoted:** `"name"`, or the name in `@map` when the field has one.
- **Use `name:`, not `map:`.** The name gains a hash suffix, such as `person_name_dmetaphone_1a2b3c4d`, which changes when the index changes.
- **`db verify` does not compare the expression of an index.** It finds the index by its name, and compares only its type, options and uniqueness. A change to the expression in the contract changes the name, and the planner rebuilds the index. A change made by hand to the expression in the database is not detected.

## Prisma 7 projects

A Prisma 7 schema that lists the extension (`extensions = [fuzzystrmatch]`) reads as `namespace unbound { extension fuzzystrmatch {} }`: the extension is wherever the search path finds it, as Prisma 7 created it. With `extensions = [fuzzystrmatch(schema: "extensions")]` it reads as the extension in that schema. Compose the pack in `prisma.config.ts` as above to use the operations. Prisma 7 had no fuzzystrmatch operations, so queries that used them through raw SQL can move to the `fuzzy*` operations.

## What this package does not cover

- **`levenshtein` and `levenshtein_less_equal` with costs for insertion, deletion and substitution.** Use `fns.raw`.
- **`daitch_mokotoff`**, which needs PostgreSQL 16; Prisma supports PostgreSQL 15 and later.

## Capabilities

The pack declares no capabilities. Its operations are available wherever the client composes it.

## References

- [fuzzystrmatch in the PostgreSQL documentation](https://www.postgresql.org/docs/current/fuzzystrmatch.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
- [ADR 342 — A name we add never hides or breaks a name a user or an extension chose](../../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)
