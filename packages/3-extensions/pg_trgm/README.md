# @internal/extension-pg_trgm

PostgreSQL `pg_trgm` extension pack for Prisma 8. Published as the `/pg_trgm` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`pg_trgm` is a contrib module that ships with PostgreSQL. It measures how alike two texts are by the three-letter sequences (trigrams) they share, which makes fuzzy search work: `'Postgress'` finds `'PostgreSQL'`. Its GIN and GiST indexes also make `ILIKE '%term%'` fast.

The pack adds no type. It adds query operations on every text field, and you declare its indexes in your contract.

## Responsibilities

- **Operations**: nine query operations on every field whose codec has the `textual` trait, as field methods in the ORM and in `fns` in the ORM and the SQL query builder.
- **Indexes**: none of its own. GIN and GiST trigram indexes are expression indexes of the Postgres target's `gin` and `gist` index types.
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `pg_trgm`.
- **No type, no codec and no capability.**

## Declare the extension

Your contract declares the extension:

```prisma
extension pg_trgm {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before anything that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

pg_trgm adds no type, so without the declaration no table fails to create. Instead:

- `db init`, `db update` or `db migrate` fails at the first trigram index, with PostgreSQL's `operator class "gin_trgm_ops" does not exist for access method "gin"`, and the apply rolls back.
- A query that uses an operation fails when it runs, with `operator does not exist: text % unknown` or `function similarity(text, unknown) does not exist`.

<!-- shared setup -->
On Azure Database for PostgreSQL, add `pg_trgm` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension pg_trgm {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension pg_trgm {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase for the `postgres` role. Otherwise PostgreSQL does not find pg_trgm's functions, operators and operator classes, and you get the errors above although the extension is installed; declare the extension at the top level instead.
- `namespace unbound { extension pg_trgm {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.
<!-- /shared setup -->

In a TypeScript contract, register the pack in `extensions` and list the declaration in `entities`. Without the pack in `extensions`, the operations are not typed:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import pgTrgm from '@prisma/orm-postgres-contrib/pg_trgm/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pg_trgm: pgTrgm },
    entities: [extension('pg_trgm')],
  },
  ({ field, model, type }) => ({
    // models
  }),
);
```

<!-- shared setup -->
To choose the schema, write `extension('pg_trgm', { namespace: 'extensions' })`, or `extension('pg_trgm', { namespace: unbound })` with `unbound` imported from the same module.
<!-- /shared setup -->

<!-- shared setup -->
## Configuration

Add the pack to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import pgTrgm from '@prisma/orm-postgres-contrib/pg_trgm/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [pgTrgm],
  }),
});
```

At runtime, pass `@prisma/orm-postgres-contrib/pg_trgm/runtime` in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import pgTrgm from '@prisma/orm-postgres-contrib/pg_trgm/runtime';

const db = postgres({ contract, url, extensions: [pgTrgm] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` in a TypeScript contract. Only the generated `contract.d.ts` imports `operation-types`.
<!-- /shared setup -->

## Operations

Every operation applies to every text field: `String` fields, `varchar` and `char` columns, `citext` columns, and any other field whose codec has the `textual` trait. Each takes one more text: a string, or another text field.

| Operation | SQL | Returns |
| --- | --- | --- |
| `trgmSimilarity(text)` | `similarity(field, text)` | a number from 0 to 1 |
| `trgmWordSimilarity(text)` | `word_similarity(text, field)` | a number from 0 to 1 |
| `trgmStrictWordSimilarity(text)` | `strict_word_similarity(text, field)` | a number from 0 to 1 |
| `trgmSimilar(text)` | `field % text` | whether `trgmSimilarity` is above `pg_trgm.similarity_threshold` (0.3) |
| `trgmWordSimilar(text)` | `field %> text`, the same as `text <% field` | whether `trgmWordSimilarity` is above `pg_trgm.word_similarity_threshold` (0.6) |
| `trgmStrictWordSimilar(text)` | `field %>> text`, the same as `text <<% field` | whether `trgmStrictWordSimilarity` is above `pg_trgm.strict_word_similarity_threshold` (0.5) |
| `trgmDistance(text)` | `field <-> text` | 1 minus `trgmSimilarity` |
| `trgmWordDistance(text)` | `field <->> text`, the same as `text <<-> field` | 1 minus `trgmWordSimilarity` |
| `trgmStrictWordDistance(text)` | `field <->>> text`, the same as `text <<<-> field` | 1 minus `trgmStrictWordSimilarity` |

The word operations ask whether the text you pass appears in the field, as a whole word or as part of one: `title.trgmWordSimilar('postgress')` is true for `'A guide to Postgres extensions'`. PostgreSQL writes them with the searched text first (`'postgress' <% title`); Prisma writes the commuted operator with the field first (`title %> 'postgress'`), in the order of the method call. Both forms mean the same and both use a trigram index.

The names carry the `trgm` prefix because they apply to every text field: a plain `similarity` would take that name from every text field, and from any other package that wants it.

In the ORM, each operation is a method of a text field and is also in `fns`, in `where` and `orderBy`:

```typescript
const posts = await db.orm.public.Post.where((p) => p.title.trgmWordSimilar('postgress'))
  .select('id')
  .orderBy((p) => p.id.asc())
  .all();

const nearest = await db.orm.public.Post.select('id')
  .orderBy((p, { fns }) => fns.trgmDistance(p.title, 'Postgres extension guide').asc())
  .limit(2)
  .all();
```

A number a method returns has the comparison methods, such as `p.title.trgmSimilarity('word').gt(0.3)`. A number from `fns` is compared through `fns`: `fns.gte(fns.trgmWordSimilarity(p.title, 'word'), 0.5)`.

In the SQL query builder, the operations are in `fns`:

```typescript
const plan = db.sql.public.post
  .select('id')
  .select((f, fns) => ({
    similarity: fns.trgmSimilarity(f.title, 'postgres'),
    distance: fns.trgmDistance(f.title, 'postgres'),
  }))
  .orderBy('id')
  .build();
const rows = await db.query(plan).toArray();
```

The similarity functions are never served by an index. To use one, filter with a predicate (`trgmSimilar`, `trgmWordSimilar`, `trgmStrictWordSimilar`) and order by a distance.

### Thresholds

The predicates compare against `pg_trgm.similarity_threshold`, `pg_trgm.word_similarity_threshold` and `pg_trgm.strict_word_similarity_threshold`. The package does not set them. To change one for some queries, set it in a transaction with `set_config(..., true)`, which lasts until the transaction ends:

```typescript
const posts = await db.transaction(async (tx) => {
  await tx.execute(
    tx.raw.sql`SELECT set_config('pg_trgm.similarity_threshold', ${'0.1'}, true)`
      .affectedCount()
      .build(),
  );
  return tx.orm.public.Post.where((p) => p.title.trgmSimilar('Postgres guide')).select('id').all();
});
```

## Indexes

A trigram index names an operator class: `gin_trgm_ops` for GIN, `gist_trgm_ops` for GiST. An index column cannot carry an operator class, so the index is an expression index, whose expression is the column followed by the operator class:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension pg_trgm {}

model Post {
  id    Int     @id
  title String
  body  String?

  @@index(expression: sql`"title" gin_trgm_ops`, type: "gin", name: "post_title_trgm")
  @@index(expression: sql`"body" gist_trgm_ops`, type: "gist", name: "post_body_trgm")
  @@map("post")
}
```

In a TypeScript contract, the same indexes are, with `sql` from `@prisma/orm-postgres/contract-builder`:

```typescript
indexes: [
  constraints.index({
    expression: sql`"title" gin_trgm_ops`,
    type: 'gin',
    options: {},
    name: 'post_title_trgm',
  }),
  constraints.index({
    expression: sql`"body" gist_trgm_ops`,
    type: 'gist',
    options: {},
    name: 'post_body_trgm',
  }),
],
```

What to know about this form:

- **The operator class must match what the query uses.** `gin_trgm_ops` and `gist_trgm_ops` serve the predicates and `like`, `ilike` and regular-expression matches, so `title.ilike('%gres%')` uses the index. Only `gist_trgm_ops` serves ordering by a distance, as in `orderBy((p) => p.body.trgmDistance('fuzzy search').asc())`. A GIN or GiST index on a text column without one of these operator classes fails to create, or, with `btree_gin` or `btree_gist` installed, does not serve these queries. A B-tree index does not serve `ilike` with a leading `%`.
- **The expression names the database column, quoted:** `"title"`, or the name in `@map` when the field has one, not the field name.
- **PSL writes index options as strings.** Trigram indexes need none.
- **Use `name:`, not `map:`.** The name you give gains a hash suffix, such as `post_title_trgm_c034797f`, which changes when the index changes. The `map:` form does not match the database, because PostgreSQL keeps the operator class on a plain column and introspection drops it.
- **`db verify` checks an expression index by its name only.** A change to the expression in the contract changes the name, and the planner rebuilds the index. A change made by hand in the database is not detected.
- **Renaming the column means editing the expression by hand.**
- **This is the current form.** A per-column operator class is planned, and will ship with upgrade instructions from this form.

### Adopting an existing trigram index

`contract infer` writes an existing trigram index without its operator class. That line cannot create the index on a new database. Replace the line with the expression form above before you run `db sign`. If you sign first and have no migrations yet, the first `migration plan` also writes a baseline migration that creates the index as it was inferred, and that migration fails on a new database. If you already signed, change the line, run `contract emit` and `db update`, and only then `migration plan`.

What happens next depends on who created the index.

An index Prisma 8 created has a name ending in an 8-character hash:

```prisma
@@index([title], map: "post_title_trgm_c034797f", type: "gin")
```

Write the expression form with `name:` set to the name without the hash (`post_title_trgm`). The hash comes from the expression, type and options, so the names match, nothing is rebuilt and `db update` plans nothing. Run `contract emit` and `db sign`. With another `name:`, the plan renames the index and still does not rebuild it.

An index created another way, by Prisma 7 or a hand-written migration, has a name without that hash:

```prisma
@@index([title], map: "post_title_idx", type: "gin")
```

After you replace the line, the next `db update` drops `post_title_idx` and creates `post_title_trgm_<hash>` once; later plans are empty. `db init` only adds, so it creates the new index and leaves the old one in place; drop the old one yourself, or use `db update`. `db update` also signs the database, so with no migrations yet, the baseline that `migration plan` writes afterwards has the expression form. With migrations, `migration plan` drops the old index only if the contract it starts from records it; otherwise drop it yourself.

Building the index locks the table against writes. In production, or on a large table, do not use `db update`: run `CREATE INDEX CONCURRENTLY` yourself under the name that `db update --dry-run` shows on a copy of the database, then `DROP INDEX CONCURRENTLY "post_title_idx"`, then `db sign`.

## Prisma 7 projects

A Prisma 7 schema that lists the extension (`extensions = [pg_trgm]`) reads as `namespace unbound { extension pg_trgm {} }`: the extension is wherever the search path finds it, as Prisma 7 created it. With `extensions = [pg_trgm(schema: "extensions")]` it reads as the extension in that schema. Compose the pack in `prisma.config.ts` as above to use the operations.

Prisma 7 declared a trigram index with an operator class on the column:

```prisma
@@index([title(ops: raw("gin_trgm_ops"))], type: Gin)
```

The Prisma 7 contract source refuses `ops:`. Its message suggests removing `ops:`, but a GIN index on a text column without `gin_trgm_ops` fails to create. When you move the contract to Prisma 8's own schema, write the index as an expression index instead:

```prisma
@@index(expression: sql`"title" gin_trgm_ops`, type: "gin", name: "post_title_trgm")
```

It replaces the Prisma 7 index once under `db update`, as described under "Adopting an existing trigram index".

## What this package does not cover

- **Setting the thresholds.** Use `set_config` in a transaction, as above.
- **`show_trgm`, `show_limit` and `set_limit`.** Use raw SQL.
- **A per-column operator class on an ordinary index column**, and `contract infer` writing a trigram index with its operator class. Both are planned changes outside this package.
- **The commuted operators with the searched text on the left** (`<%`, `<<%`, `<<->`, `<<<->`). The field-first operators above mean the same.

## Capabilities

The pack declares no capabilities. Its operations are available wherever the client composes it.

## References

- [pg_trgm in the PostgreSQL documentation](https://www.postgresql.org/docs/current/pgtrgm.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
- [ADR 342 — A name we add never hides or breaks a name a user or an extension chose](../../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)
