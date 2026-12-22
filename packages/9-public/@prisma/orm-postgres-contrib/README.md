# @prisma/orm-postgres-contrib

Prisma 8 packs for the PostgreSQL contrib modules that PostgreSQL marks trusted, the ones any database owner can install.

> **Maturity level: Generally Available.** From release 8.0, no later 8.x release breaks code that uses this package. Until release 8.0 it is published as `8.0.0-rc.N`, like every Prisma 8 package, and any of those versions may contain breaking changes. See the [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels).

```bash
pnpm add @prisma/orm-postgres-contrib
```

Every trusted contrib module gets its pack here, as one group of entrypoints named after the module. Third-party extensions such as pgvector and PostGIS keep a package each (`@prisma/orm-extension-<name>`); see [ADR 313](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md).

## Modules

| Module | Entrypoints | What it adds |
| --- | --- | --- |
| `citext` | `/citext/control`, `/citext/runtime`, `/citext/pack`, `/citext/column-types`, `/citext/codec-types` | Text that PostgreSQL compares, orders and matches without regard to case: the `citext.Citext` PSL type, the `citext()` column type, and the `pg/citext@1` codec (a `string`) |
| `pg_trgm` | `/pg_trgm/control`, `/pg_trgm/runtime`, `/pg_trgm/pack`, `/pg_trgm/operation-types` | Trigram similarity on every text field: `trgmSimilarity`, `trgmSimilar`, `trgmDistance` and their word forms, and GIN and GiST trigram indexes, which also make `ilike` fast |
| `unaccent` | `/unaccent/control`, `/unaccent/runtime`, `/unaccent/pack`, `/unaccent/operation-types` | `unaccent` on every text field, which removes accents, for search without regard to accents with `ilike` |
| `fuzzystrmatch` | `/fuzzystrmatch/control`, `/fuzzystrmatch/runtime`, `/fuzzystrmatch/pack`, `/fuzzystrmatch/operation-types` | Fuzzy matching on every text field: the Levenshtein distance (`fuzzyLevenshtein`), and Soundex, Metaphone and Double Metaphone codes (`fuzzySoundex`, `fuzzyMetaphone`, `fuzzyDmetaphone`) |
| `ltree` | `/ltree/control`, `/ltree/runtime`, `/ltree/pack`, `/ltree/column-types`, `/ltree/codec-types`, `/ltree/operation-types` | Paths in a tree, such as `Top.Science.Astronomy`: the `ltree.Ltree` PSL type, the `ltree()` column type and the `pg/ltree@1` codec (a `string`); `isAncestorOf`, `isDescendantOf`, `matchesLquery`, `matchesLtxtquery`, `nlevel`, `subpath`, `subltree` and `lca`; and a GiST index |

For each module, `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` (with `column-types` for a module with a type) in a TypeScript contract. The generated `contract.d.ts` imports `operation-types` and `codec-types`; your code does not.

## Using citext

`citext` adds a text type that PostgreSQL compares, orders and matches without regard to case, so `WHERE email = 'A@x.com'` finds `a@x.com`. The value keeps the case it was written in. Your contract declares the extension, so `db sign` adopts a database that already has it, and `db init`, `db update` and `db migrate` create it before the first table that uses it.

### Configuration

```typescript
import { definePrismaConfig } from 'prisma/config';
import citext from '@prisma/orm-postgres-contrib/citext/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [citext],
  }),
});
```

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension citext {}

model User {
  id    Int           @id
  email citext.Citext @unique
}
```

Choose where the extension goes:

- `extension citext {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension citext {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise a migration that creates a column of its type fails with `type "citext" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension citext {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

In a TypeScript contract, register the pack in `extensions`, list the declaration in `entities`, and declare the column with `citext()`. Without the pack in `extensions`, the contract fails to build with `No codec "pg/citext@1" is registered`:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import { citext } from '@prisma/orm-postgres-contrib/citext/column-types';
import citextPack from '@prisma/orm-postgres-contrib/citext/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { citext: citextPack },
    entities: [extension('citext')],
  },
  ({ field, model, type }) => ({
    models: {
      User: model('User', {
        fields: {
          id: field.column(type.Int()).id(),
          email: field.column(citext()),
        },
      }),
    },
  }),
);
```

To choose the schema, write `extension('citext', { namespace: 'extensions' })`, or `extension('citext', { namespace: unbound })` with `unbound` imported from the same module.

At runtime, pass `@prisma/orm-postgres-contrib/citext/runtime` in `extensions`.

## Using pg_trgm

`pg_trgm` measures how alike two texts are by the three-letter sequences (trigrams) they share, which makes fuzzy search work: `'Postgress'` finds `'PostgreSQL'`. Its GIN and GiST indexes also make `ILIKE '%term%'` fast. The pack adds no type: it adds query operations on every text field, and you declare its indexes in your contract. See also [pg_trgm in the PostgreSQL documentation](https://www.postgresql.org/docs/current/pgtrgm.html).

### Declare the extension

The package does not create the `pg_trgm` extension. Your contract declares it:

```prisma
extension pg_trgm {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before anything that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

pg_trgm adds no type, so without the declaration no table fails to create. Instead:

- `db init`, `db update` or `db migrate` fails at the first trigram index, with PostgreSQL's `operator class "gin_trgm_ops" does not exist for access method "gin"`, and the apply rolls back.
- A query that uses an operation fails when it runs, with `operator does not exist: text % unknown` or `function similarity(text, unknown) does not exist`.

On Azure Database for PostgreSQL, add `pg_trgm` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension pg_trgm {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension pg_trgm {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise PostgreSQL does not find pg_trgm's functions, operators and operator classes, and you get the errors above although the extension is installed; declare the extension at the top level instead.
- `namespace unbound { extension pg_trgm {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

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

To choose the schema, write `extension('pg_trgm', { namespace: 'extensions' })`, or `extension('pg_trgm', { namespace: unbound })` with `unbound` imported from the same module.

### Configuration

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

### Operations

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

#### Thresholds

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

### Indexes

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

#### Adopting an existing trigram index

`contract infer` writes an existing trigram index without its operator class. That line cannot create the index on a new database. Replace the line with the expression form above. What happens next depends on who created the index.

An index Prisma 8 created has a name ending in an 8-character hash:

```prisma
@@index([title], map: "post_title_trgm_c034797f", type: "gin")
```

Write the expression form with `name:` set to the name without the hash (`post_title_trgm`). The hash comes from the expression, type and options, so the names match and nothing is rebuilt; the next plan is empty. With another `name:`, the plan renames the index and still does not rebuild it.

An index created another way, by Prisma 7 or a hand-written migration, has a name without that hash:

```prisma
@@index([title], map: "post_title_idx", type: "gin")
```

After you replace the line, the next `db update` drops `post_title_idx` and creates `post_title_trgm_<hash>` once; later plans are empty. `db init` only adds, so it creates the new index and leaves the old one in place; drop the old one yourself, or use `db update`. On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.

### Prisma 7 projects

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

### What the pg_trgm pack does not cover

- **Setting the thresholds.** Use `set_config` in a transaction, as above.
- **`show_trgm`, `show_limit` and `set_limit`.** Use raw SQL.
- **A per-column operator class on an ordinary index column**, and `contract infer` writing a trigram index with its operator class. Both are planned changes outside this package.
- **The commuted operators with the searched text on the left** (`<%`, `<<%`, `<<->`, `<<<->`). The field-first operators above mean the same.

## Using unaccent

`unaccent` removes accents from text: `unaccent('Chloé Dubois')` is `'Chloe Dubois'`. Compared with `ilike`, it makes a search match without regard to accents or case, so `'jose'` finds `'José Álvarez'`. The pack adds no type: it adds one query operation on every text field. See also [unaccent in the PostgreSQL documentation](https://www.postgresql.org/docs/current/unaccent.html).

### Declare the extension

The package does not create the `unaccent` extension. Your contract declares it:

```prisma
extension unaccent {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

unaccent adds no type and no index, so without the declaration every migration succeeds. A query that uses the operation then fails when it runs, with `function unaccent(text) does not exist`.

On Azure Database for PostgreSQL, add `unaccent` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension unaccent {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension unaccent {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise PostgreSQL does not find the `unaccent` function, and you get the error above although the extension is installed; declare the extension at the top level instead.
- `namespace unbound { extension unaccent {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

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

To choose the schema, write `extension('unaccent', { namespace: 'extensions' })`, or `extension('unaccent', { namespace: unbound })` with `unbound` imported from the same module.

### Configuration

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

### Operations

| Operation | SQL | Returns |
| --- | --- | --- |
| `unaccent()` | `unaccent(field)` | the text without accents, as `text` |

It applies to every text field: `String` fields, `varchar` and `char` columns, `citext` columns, and any other field whose codec has the `textual` trait. Through `fns`, it also takes a string: `fns.unaccent('%José%')`.

The operation's name is the module's name, which serves as its prefix: a package that applies an operation to every text field names it after the module.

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

### Indexes

PostgreSQL refuses `unaccent(...)` in an index, with `functions in index expression must be marked IMMUTABLE`. `unaccent` is only `STABLE`, because its result depends on the dictionary it finds through the search path and on that dictionary's rules file. So a query with `unaccent` reads every row of the table.

To index accent-insensitive search, wrap `unaccent` in a function you declare immutable, and index the wrapper with a trigram operator class from pg_trgm, which serves `ilike`. A contract cannot declare a function, so create the wrapper with raw SQL:

```sql
CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  RETURN unaccent('unaccent'::regdictionary, $1)
```

PostgreSQL resolves `unaccent` and the dictionary when it creates a function written with `RETURN`, so the extension must exist first, with its schema on the search path. Before it exists, `CREATE FUNCTION` fails with `text search dictionary "unaccent" does not exist`. Every database needs the function before the index, so create it in the step that suits how the database gets its schema:

- **`db init` on a new database:** run `CREATE EXTENSION IF NOT EXISTS unaccent` and then the `CREATE FUNCTION` above by hand, then run `db init`. It accepts the extension that is already installed.
- **`db update` on a database that already has the extension:** create the function by hand, then run `db update`.
- **`migration plan` and `db migrate`:** the planned migration creates the extensions, the table and the index in one go. In its `migration.ts`, define this `rawSql` operation and put `createImmutableUnaccent` in the `operations` list, after the operation that creates the `unaccent` extension and before the one that creates the index. Its precheck and postcheck test whether the function exists. `rawSql` comes from `@prisma/orm-postgres/migration`, on the import line the migration already has.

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

Declare the index in the contract, on the wrapper, with pg_trgm declared too:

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

In a TypeScript contract, the same index is, with `sql` from `@prisma/orm-postgres/contract-builder`:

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

The index serves a query that calls the wrapper, not `unaccent`. Call it through `fns.raw`:

```typescript
db.orm.public.Person.select('id').where((p, { fns }) =>
  fns.ilike(fns.raw`immutable_unaccent(${p.name})`.returns('pg/text@1'), fns.unaccent('%jose%')),
);
```

What to know about this form:

- **Create the wrapper first.** Without it, `db init`, `db update` or `db migrate` fails at the index with `function immutable_unaccent(text) does not exist`, and the apply rolls back.
- **Declare the index in the contract.** An index you create by hand is not in the contract, so the next `db update` drops it.
- **The expression names the database column, quoted:** `"name"`, or the name in `@map` when the field has one.
- **Use `name:`, not `map:`.** The name gains a hash suffix, such as `person_name_unaccent_1a2b3c4d`, which changes when the index changes.
- **`db verify` checks an expression index by its name only.** It does not check the wrapper function.
- **If you change the dictionary's rules file**, rebuild the index with `REINDEX`: it holds the text as the old rules unaccented it.

### Prisma 7 projects

A Prisma 7 schema that lists the extension (`extensions = [unaccent]`) reads as `namespace unbound { extension unaccent {} }`: the extension is wherever the search path finds it, as Prisma 7 created it. With `extensions = [unaccent(schema: "extensions")]` it reads as the extension in that schema. Compose the pack in `prisma.config.ts` as above to use the operation. Prisma 7 had no `unaccent` operation, so queries that used it through raw SQL can move to `fns.unaccent`.

### What the unaccent pack does not cover

- **The two-argument form, `unaccent(dictionary, text)`.** Use `fns.raw`.
- **An index on `unaccent(...)` without a wrapper function**, which PostgreSQL refuses, and declaring the wrapper in the contract.
- **The `unaccent` text search dictionary in a text search configuration.** Use raw SQL.

## Using fuzzystrmatch

`fuzzystrmatch` finds texts that are spelled almost alike or sound alike: the Levenshtein distance counts the edits that turn one text into another, and Soundex, Metaphone and Double Metaphone turn a word into a code that similar-sounding words share, so `'Smyth'` finds `'Smith'`. The pack adds no type: it adds query operations on every text field. See also [fuzzystrmatch in the PostgreSQL documentation](https://www.postgresql.org/docs/current/fuzzystrmatch.html).

### Declare the extension

The package does not create the `fuzzystrmatch` extension. Your contract declares it:

```prisma
extension fuzzystrmatch {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before anything that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

fuzzystrmatch adds no type, so without the declaration no table fails to create. A query that uses an operation fails when it runs, with `function levenshtein(text, unknown) does not exist`, and an index on a code fails to create.

On Azure Database for PostgreSQL, add `fuzzystrmatch` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension fuzzystrmatch {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension fuzzystrmatch {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise PostgreSQL does not find fuzzystrmatch's functions, and you get the error above although the extension is installed; declare the extension at the top level instead.
- `namespace unbound { extension fuzzystrmatch {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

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

To choose the schema, write `extension('fuzzystrmatch', { namespace: 'extensions' })`, or `extension('fuzzystrmatch', { namespace: unbound })` with `unbound` imported from the same module.

### Configuration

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

### Operations

Every operation applies to every text field: `String` fields, `varchar` and `char` columns, `citext` columns, and any other field whose codec has the `textual` trait. A text argument is a string or another text field; a number argument is a number.

| Operation | SQL | Returns |
| --- | --- | --- |
| `fuzzyLevenshtein(text)` | `levenshtein(field, text)` | the number of single-character insertions, deletions and substitutions that turn the field into `text` |
| `fuzzyLevenshteinLessEqual(text, maxDistance)` | `levenshtein_less_equal(field, text, maxDistance)` | the same distance when it is at most `maxDistance`, and otherwise some number above `maxDistance`; faster when only small distances matter |
| `fuzzySoundex()` | `soundex(field)` | the four-character Soundex code, such as `'S530'` for `'Smith'` |
| `fuzzyDifference(text)` | `difference(field, text)` | how many of the four Soundex characters match, from 0 to 4 |
| `fuzzyMetaphone(maxLength)` | `metaphone(field, maxLength)` | the Metaphone code, at most `maxLength` characters |
| `fuzzyDmetaphone()` | `dmetaphone(field)` | the primary Double Metaphone code |
| `fuzzyDmetaphoneAlt()` | `dmetaphone_alt(field)` | the alternative Double Metaphone code |

The names carry the `fuzzy` prefix because they apply to every text field: a plain `soundex` would take that name from every text field, and from any other package that wants it.

What PostgreSQL's functions do with your data:

- **They compare with regard to case.** `levenshtein('Smith', 'SMITH')` is 4, also on a `citext` field, which PostgreSQL casts to `text` for these functions.
- **`levenshtein` takes texts of at most 255 characters**, and fails on a longer one with `levenshtein argument exceeds maximum length of 255 characters`.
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

In the SQL query builder, the operations are in `fns`:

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

### Indexes

A query that filters or orders by a distance reads every row: no index serves `levenshtein`. On a large table, narrow the rows first with a condition an index serves, such as a pg_trgm predicate.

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

In a TypeScript contract, the same index is, with `sql` from `@prisma/orm-postgres/contract-builder`:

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
- **The expression names the database column, quoted:** `"name"`, or the name in `@map` when the field has one.
- **Use `name:`, not `map:`.** The name gains a hash suffix, such as `person_name_dmetaphone_1a2b3c4d`, which changes when the index changes.
- **`db verify` checks an expression index by its name only.** A change to the expression in the contract changes the name, and the planner rebuilds the index. A change made by hand in the database is not detected.

### Prisma 7 projects

A Prisma 7 schema that lists the extension (`extensions = [fuzzystrmatch]`) reads as `namespace unbound { extension fuzzystrmatch {} }`: the extension is wherever the search path finds it, as Prisma 7 created it. With `extensions = [fuzzystrmatch(schema: "extensions")]` it reads as the extension in that schema. Compose the pack in `prisma.config.ts` as above to use the operations. Prisma 7 had no fuzzystrmatch operations, so queries that used them through raw SQL can move to the `fuzzy*` operations.

### What the fuzzystrmatch pack does not cover

- **`levenshtein` and `levenshtein_less_equal` with costs for insertion, deletion and substitution.** Use `fns.raw`.
- **`daitch_mokotoff`**, which needs PostgreSQL 16; Prisma supports PostgreSQL 15 and later.

## Using ltree

`ltree` stores a path in a tree, such as `Top.Science.Astronomy`, in one column, and asks about ancestors, descendants and patterns of a path, which a GiST index makes fast. The pack adds the `ltree.Ltree` type (a `string`) and query operations on ltree fields. See also [ltree in the PostgreSQL documentation](https://www.postgresql.org/docs/current/ltree.html).

### Declare the extension

The package does not create the `ltree` extension. Your contract declares it:

```prisma
extension ltree {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before the first table that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

Without the declaration, `db init`, `db update` or `db migrate` fails at the first table with an ltree column, with PostgreSQL's `type "ltree" does not exist`, and the apply rolls back.

On Azure Database for PostgreSQL, add `ltree` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension ltree {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension ltree {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise a migration that creates an ltree column fails with `type "ltree" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension ltree {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

A model with an ltree column and its GiST index:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension ltree {}

model Category {
  id        Int          @id
  name      String
  path      ltree.Ltree
  movedFrom ltree.Ltree?

  @@index([path], type: "gist", name: "category_path")
  @@map("category")
}
```

In a TypeScript contract, register the pack in `extensions`, list the declaration in `entities`, and declare the column with `ltree()`. Without the pack in `extensions`, the contract fails to build with `No codec "pg/ltree@1" is registered`, and the operations are not typed:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import { ltree } from '@prisma/orm-postgres-contrib/ltree/column-types';
import ltreePack from '@prisma/orm-postgres-contrib/ltree/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { ltree: ltreePack },
    entities: [extension('ltree')],
  },
  ({ field, model, type }) => ({
    models: {
      Category: model('Category', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.String()),
          path: field.column(ltree()),
          movedFrom: field.column(ltree()).optional(),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'category',
        indexes: [
          constraints.index([cols.path], { name: 'category_path', type: 'gist', options: {} }),
        ],
      })),
    },
  }),
);
```

To choose the schema, write `extension('ltree', { namespace: 'extensions' })`, or `extension('ltree', { namespace: unbound })` with `unbound` imported from the same module.

### Configuration

Add the pack to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import ltree from '@prisma/orm-postgres-contrib/ltree/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [ltree],
  }),
});
```

At runtime, pass `@prisma/orm-postgres-contrib/ltree/runtime` in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import ltree from '@prisma/orm-postgres-contrib/ltree/runtime';

const db = postgres({ contract, url, extensions: [ltree] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` and `column-types` in a TypeScript contract. Only the generated `contract.d.ts` imports `codec-types` and `operation-types`.

### The ltree type

A path is a string of labels separated by dots: `'Top.Science.Astronomy'`. A label holds letters, digits and underscores, and from PostgreSQL 16 also hyphens. The empty string is the empty path. You write and read a path as a `string`, and PostgreSQL refuses a value that is not a valid path when the query runs.

An ltree field has the comparison methods (`eq`, `lt`, `in` and the others). Paths order label by label, so a parent comes before its children.

`lquery` and `ltxtquery` are the types of the patterns `matchesLquery` and `matchesLtxtquery` take. You pass them as strings; they are not column types.

### Operations

Every operation applies to ltree fields. A path argument is a string or another ltree field.

| Operation | SQL | Returns |
| --- | --- | --- |
| `isAncestorOf(path)` | `field @> path` | whether the field is an ancestor of `path`, or equal to it |
| `isDescendantOf(path)` | `field <@ path` | whether the field is a descendant of `path`, or equal to it |
| `matchesLquery(pattern)` | `field ~ pattern` | whether the field matches an `lquery` pattern, such as `'*.Astronomy.*'` |
| `matchesLtxtquery(query)` | `field @ query` | whether the field's labels match an `ltxtquery`, such as `'Astronomy & !Cosmology'` |
| `nlevel()` | `nlevel(field)` | the number of labels |
| `subpath(offset, length?)` | `subpath(field, offset, length)` | the labels from `offset` (from 0; a negative offset counts from the end), `length` of them or all the rest |
| `subltree(start, end)` | `subltree(field, start, end)` | the labels from `start` up to but not including `end` |
| `lca(path, ...paths)` | `lca(ARRAY[field, path, ...])` | the longest common ancestor of all the paths; a path is not its own ancestor here, so `lca` of `Top.Science` and `Top.Science.Astronomy` is `Top` |

The [ltree documentation](https://www.postgresql.org/docs/current/ltree.html) describes the `lquery` and `ltxtquery` syntax.

In the ORM, each operation is a method of an ltree field and is also in `fns`, in `where` and `orderBy`:

```typescript
const science = await db.orm.public.Category.where((c) => c.path.isDescendantOf('Top.Science'))
  .select('id')
  .orderBy((c) => c.id.asc())
  .all();

const astronomy = await db.orm.public.Category.where((c) =>
  c.path.matchesLquery('*.Astronomy.*'),
)
  .select('id')
  .all();

const deepestFirst = await db.orm.public.Category.select('id')
  .orderBy([(c) => c.path.nlevel().desc(), (c) => c.id.asc()])
  .limit(3)
  .all();
```

A number a method returns has the comparison methods, such as `c.path.nlevel().gt(1)`. A number from `fns` is compared through `fns`: `fns.lte(fns.nlevel(c.path), 2)`.

In the SQL query builder, the operations are in `fns`:

```typescript
const plan = db.sql.public.category
  .select('id')
  .select((f, fns) => ({
    level: fns.nlevel(f.path),
    tail: fns.subpath(f.path, 1),
    head: fns.subpath(f.path, 0, 2),
    middle: fns.subltree(f.path, 1, 2),
    common: fns.lca(f.path, 'Top.Science.Physics'),
  }))
  .orderBy('id')
  .build();
const rows = await db.query(plan).toArray();
```

### Indexes

A GiST index with ltree's default operator class serves `isAncestorOf`, `isDescendantOf`, `matchesLquery` and `matchesLtxtquery`. Declare it on the column with `type: "gist"`:

```prisma
@@index([path], type: "gist", name: "category_path")
```

In a TypeScript contract:

```typescript
constraints.index([cols.path], { name: 'category_path', type: 'gist', options: {} })
```

The migration creates `CREATE INDEX category_path_<hash> ON category USING gist (path)`. The name you give gains a hash suffix, which changes when the index changes. On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.

### Prisma 7 projects

Prisma 7 had no ltree type, so a Prisma 7 schema writes the column as `Unsupported("ltree")` and lists the extension:

```prisma
datasource db {
  provider   = "postgresql"
  extensions = [ltree]
}

model Category {
  id   Int                  @id
  name String
  path Unsupported("ltree")

  @@index([path], type: Gist)
}
```

Read through the Prisma 7 contract source, this declares the extension, keeps the column and its GiST index, and gives the model no field for the column, so queries cannot use it. This is the same with or without the pack composed.

To use the column, move the contract to Prisma 8's own schema. `contract infer` on the database writes the column with its type and the index with its existing name:

```prisma
path ltree.Ltree

@@index([path], map: "Category_path_idx", type: "gist")
```

Add the pack to `prisma.config.ts` before you run `contract infer`; without it, `contract infer` fails and names each ltree column. Keep `map:` to adopt the index as it is: the next plan is empty. Or replace it with `name:` (`name: "category_path"`), and the next plan renames the index to that name with a hash suffix, without rebuilding it.

### What the ltree pack does not cover

- **`lquery` and `ltxtquery` columns.** They are argument types only.
- **The `?` operators that match one of several patterns, `||` concatenation, `index`, `text2ltree` and `ltree2text`.** Use raw SQL.
- **Operations on `ltree[]` lists.** The operations apply to a single path.
- **The GiST operator class's `siglen` parameter.**
