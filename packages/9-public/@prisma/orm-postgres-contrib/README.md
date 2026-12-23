# @prisma/orm-postgres-contrib

Prisma 8 packs for the PostgreSQL contrib modules that PostgreSQL marks trusted, the ones any database owner can install.

> **Maturity level: Generally Available.** No later 8.x release breaks code that uses this package. See the [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels).

```bash
pnpm add @prisma/orm-postgres-contrib
```

Every trusted contrib module that adds types or functions gets its pack here, as one group of entrypoints named after the module; `btree_gin` and `btree_gist` add only index support and [need no pack](#btree_gin-and-btree_gist). Third-party extensions such as pgvector and PostGIS keep a package each (`@prisma/orm-extension-<name>`); see [ADR 313](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md).

## Modules

| Module | Entrypoints | What it adds |
| --- | --- | --- |
| `citext` | `/citext/control`, `/citext/runtime`, `/citext/pack`, `/citext/column-types`, `/citext/codec-types` | Text that PostgreSQL compares, orders and matches without regard to case: the `citext.Citext` PSL type, the `citext()` column type, and the `pg/citext@1` codec (a `string`) |
| `pg_trgm` | `/pg_trgm/control`, `/pg_trgm/runtime`, `/pg_trgm/pack`, `/pg_trgm/operation-types` | Trigram similarity on every text field: `trgmSimilarity`, `trgmSimilar`, `trgmDistance` and their word forms, and GIN and GiST trigram indexes, which also make `ilike` fast |
| `unaccent` | `/unaccent/control`, `/unaccent/runtime`, `/unaccent/pack`, `/unaccent/operation-types` | `unaccent` on every text field, which removes accents, for search without regard to accents with `ilike` |
| `fuzzystrmatch` | `/fuzzystrmatch/control`, `/fuzzystrmatch/runtime`, `/fuzzystrmatch/pack`, `/fuzzystrmatch/operation-types` | Fuzzy matching on every text field: the Levenshtein distance (`fuzzyLevenshtein`), and Soundex, Metaphone and Double Metaphone codes (`fuzzySoundex`, `fuzzyMetaphone`, `fuzzyDmetaphone`) |
| `ltree` | `/ltree/control`, `/ltree/runtime`, `/ltree/pack`, `/ltree/column-types`, `/ltree/codec-types`, `/ltree/operation-types` | Paths in a tree, such as `Top.Science.Astronomy`: the `ltree.Ltree` PSL type, the `ltree()` column type and the `pg/ltree@1` codec (a `string`); `isAncestorOf`, `isDescendantOf`, `matchesLquery`, `matchesLtxtquery`, `nlevel`, `subpath`, `subltree` and `lca`; and a GiST index |
| `hstore` | `/hstore/control`, `/hstore/runtime`, `/hstore/pack`, `/hstore/column-types`, `/hstore/codec-types`, `/hstore/operation-types` | A set of keys and text values in one column: the `hstore.Hstore` PSL type, the `hstore()` column type and the `pg/hstore@1` codec (a `Record<string, string \| null>`); `hstoreGet`, `hstoreHasKey`, `hstoreHasAllKeys`, `hstoreHasAnyKeys`, `hstoreContains`, `hstoreContainedIn`, `hstoreKeys`, `hstoreValues` and `hstoreToJsonb`; and GIN and GiST indexes |
| `cube` | `/cube/control`, `/cube/runtime`, `/cube/pack`, `/cube/column-types`, `/cube/codec-types`, `/cube/operation-types` | Points and boxes in several dimensions: the `cube.Cube` PSL type, the `cube()` column type and the `pg/cube@1` codec (a `number[]` or `{ from, to }`); `cubeDistance`, `cubeContains`, `cubeContainedIn`, `cubeOverlaps`, `cubeDim`, `cubeLlCoord` and `cubeUrCoord`; and a GiST index |

There is no pack for `intarray`: once it is installed, a plain GIN index on an integer array column no longer serves `@>` and `&&`, and the ORM's types cannot take its operations. Leave it uninstalled and use PostgreSQL's built-in array operators, such as `@>` and `&&` through raw SQL, with a plain GIN index. If your database already has `intarray`, those names mean its operators on integer arrays; write `OPERATOR(pg_catalog.@>)` or `OPERATOR(pg_catalog.&&)` to get the built-in ones.

## Setting up a module

Every module is set up the same way. The examples use `pg_trgm`; write the module's name in its place.

Add the module's `control` entrypoint to `extensions` in `prisma.config.ts`:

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

Pass its `runtime` entrypoint in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import pgTrgm from '@prisma/orm-postgres-contrib/pg_trgm/runtime';

const db = postgres({ contract, url, extensions: [pgTrgm] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` in a TypeScript contract, as each module's section shows. The generated `contract.d.ts` imports `operation-types` and `codec-types`; your code does not.

Your contract declares the PostgreSQL extension (`extension pg_trgm {}`); no package creates it. On Azure Database for PostgreSQL, add the extension to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension pg_trgm {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension pg_trgm {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase for the `postgres` role. Otherwise PostgreSQL does not find the extension's types, functions and operators, and you get the errors each module's section lists for a missing extension, although it is installed; declare the extension at the top level instead.
- `namespace unbound { extension pg_trgm {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

In a TypeScript contract, write `extension('pg_trgm')` for the first, `extension('pg_trgm', { namespace: 'extensions' })` for the second, or `extension('pg_trgm', { namespace: unbound })` with `unbound` imported from `@prisma/orm-postgres/contract-builder`.

## Using citext

`citext` adds a text type that PostgreSQL compares, orders and matches without regard to case, so `WHERE email = 'A@x.com'` finds `a@x.com`. The value keeps the case it was written in. Your contract declares the extension, so `db sign` adopts a database that already has it, and `db init`, `db update` and `db migrate` create it before the first table that uses it.

Install the package and add the module to the config and the client first: see [Setting up a module](#setting-up-a-module).

### Configuration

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

Without the declaration, or when the extension's schema is not on the search path, a migration that creates a `citext` column fails with `type "citext" does not exist`.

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

## Using pg_trgm

`pg_trgm` measures how alike two texts are by the three-letter sequences (trigrams) they share, which makes fuzzy search work: `'Postgress'` finds `'PostgreSQL'`. Its GIN and GiST indexes also make `ILIKE '%term%'` fast. The pack adds no type: it adds query operations on every text field, and you declare its indexes in your contract. See also [pg_trgm in the PostgreSQL documentation](https://www.postgresql.org/docs/current/pgtrgm.html).

Install the package and add the module to the config and the client first: see [Setting up a module](#setting-up-a-module).

### Declare the extension

Your contract declares the extension:

```prisma
extension pg_trgm {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before anything that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

pg_trgm adds no type, so without the declaration no table fails to create. Instead:

- `db init`, `db update` or `db migrate` fails at the first trigram index, with PostgreSQL's `operator class "gin_trgm_ops" does not exist for access method "gin"`, and the apply rolls back.
- A query that uses an operation fails when it runs, with `operator does not exist: text % unknown` or `function similarity(text, unknown) does not exist`.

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

`unaccent` removes accents from text: `unaccent('Chloé Dubois')` is `'Chloe Dubois'`. Combined with `ilike`, it makes a search match without regard to accents or case, so `'jose'` finds `'José Álvarez'`. The pack adds no type: it adds one query operation on every text field. See also [unaccent in the PostgreSQL documentation](https://www.postgresql.org/docs/current/unaccent.html).

Install the package and add the module to the config and the client first: see [Setting up a module](#setting-up-a-module).

### Declare the extension

Your contract declares the extension:

```prisma
extension unaccent {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

unaccent adds no type, so without the declaration no table fails to create. A query that uses the operation fails when it runs, with `function unaccent(text) does not exist`, and the index under "Indexes" cannot be created.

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

### Operations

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

### Indexes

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

#### Creating the wrapper on each database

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

#### What to know about this form

- **The wrapper comes first.** Without it, `db init`, `db update` or `db migrate` fails at the index with `function immutable_unaccent(text) does not exist`, and the apply rolls back.
- **Declare the index in the contract.** An index you create by hand is not in the contract, so the next `db update` drops it.
- **Building the index blocks writes.** On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.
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

Install the package and add the module to the config and the client first: see [Setting up a module](#setting-up-a-module).

### Declare the extension

Your contract declares the extension:

```prisma
extension fuzzystrmatch {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before anything that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

fuzzystrmatch adds no type, so without the declaration no table fails to create. A query that uses an operation fails when it runs, with `function levenshtein(text, unknown) does not exist`, and an index on a code fails to create.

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

### Operations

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

#### Choosing a phonetic code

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

#### In the SQL query builder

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

### Indexes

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
- **`db verify` checks an expression index by its name only.** A change to the expression in the contract changes the name, and the planner rebuilds the index. A change made by hand in the database is not detected.

### Prisma 7 projects

A Prisma 7 schema that lists the extension (`extensions = [fuzzystrmatch]`) reads as `namespace unbound { extension fuzzystrmatch {} }`: the extension is wherever the search path finds it, as Prisma 7 created it. With `extensions = [fuzzystrmatch(schema: "extensions")]` it reads as the extension in that schema. Compose the pack in `prisma.config.ts` as above to use the operations. Prisma 7 had no fuzzystrmatch operations, so queries that used them through raw SQL can move to the `fuzzy*` operations.

### What the fuzzystrmatch pack does not cover

- **`levenshtein` and `levenshtein_less_equal` with costs for insertion, deletion and substitution.** Use `fns.raw`.
- **`daitch_mokotoff`**, which needs PostgreSQL 16; Prisma supports PostgreSQL 15 and later.

## Using ltree

`ltree` stores a path in a tree, such as `Top.Science.Astronomy`, in one column, and asks about ancestors, descendants and patterns of a path, which a GiST index makes fast. The pack adds the `ltree.Ltree` type (a `string`) and query operations on ltree fields. See also [ltree in the PostgreSQL documentation](https://www.postgresql.org/docs/current/ltree.html).

Install the package and add the module to the config and the client first: see [Setting up a module](#setting-up-a-module).

### Declare the extension

Your contract declares the extension:

```prisma
extension ltree {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before the first table that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

Without the declaration, or when the extension's schema is not on the search path, `db init`, `db update` or `db migrate` fails at the first table with an ltree column, with PostgreSQL's `type "ltree" does not exist`, and the apply rolls back.

A model with an ltree column and its GiST index:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension ltree {}

model Category {
  id   Int         @id
  name String
  path ltree.Ltree @unique

  @@index([path], type: "gist", name: "category_path")
  @@map("category")
}
```

In a TypeScript contract, register the pack in `extensions`, list the declaration in `entities`, and declare the column with `ltree()`. Without the pack in `extensions`, the contract fails to build with `No codec "pg/ltree@1" is registered`, and the operations are not typed. An index with `type:` also requires `options`; `{}` means none:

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
          path: field.column(ltree()).unique(),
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

### The ltree type

Make a path unique, as `@unique` and `.unique()` do in the contracts above. The path is what places a row in the tree: with two rows on one path, their branches mix, and nothing tells which row a child belongs to. The unique constraint and the GiST index sit on the same field.

A path is a string of labels separated by dots: `'Top.Science.Astronomy'`. A label holds letters, digits and underscores, and from PostgreSQL 16 also hyphens. The empty string is the empty path. You write and read a path as a `string`, and PostgreSQL refuses a value that is not a valid path when the query runs.

An ltree field has the comparison methods (`eq`, `lt`, `in` and the others). Paths order label by label, so a parent comes before its children.

A required, unique path cannot be added to a table that has rows, so add it as an optional field, set the paths, then make it required. Without `@unique` it can be added, and gives those rows the empty path, which is an ancestor of every path.

A column declared as ``Raw(sql`ltree`)`` can switch to `ltree.Ltree` once the pack is in the config: the database does not change, and the field's type goes from `unknown` to `string`.

### Operations

Every operation applies to ltree fields. A path argument is a string or another ltree field.

| Operation | SQL | Returns |
| --- | --- | --- |
| `isAncestorOf(path)` | `field @> path` | whether the field is an ancestor of `path`, or equal to it |
| `isDescendantOf(path)` | `field <@ path` | whether the field is a descendant of `path`, or equal to it |
| `matchesLquery(pattern)` | `field ~ pattern` | whether the field matches an `lquery` pattern, see "Patterns" |
| `matchesLtxtquery(query)` | `field @ query` | whether the field's labels match an `ltxtquery`, see "Patterns" |
| `nlevel()` | `nlevel(field)` | the number of labels |
| `subpath(offset, length?)` | `subpath(field, offset, length)` | the labels from `offset` (from 0; a negative offset counts from the end), `length` of them or all the rest. A negative length drops labels from the end: `subpath(0, -1)` is the parent. PostgreSQL fails the query with `invalid positions` when `offset` is outside the path, as `subpath(1)` is for a one-label path, and for any offset into the empty path |
| `subltree(start, end)` | `subltree(field, start, end)` | the labels from `start` up to but not including `end`. Fails like `subpath` when `start` is past the last label or after `end`, or the path is empty |
| `lca(path, path2?, … path7?)` | `lca(field, path, ...)` | the longest common ancestor of the field and the paths: the empty path when they share none, `null` when any is empty or null. A path is not its own ancestor here, so `lca` of `Top.Science` and `Top.Science.Astronomy` is `Top`. A list of any length needs raw SQL with `lca(ARRAY[...])`, which refuses nulls |

In the ORM, each operation is a method of an ltree field and is also in `fns`, in `where` and `orderBy`. A number a method returns has the comparison methods, such as `c.path.nlevel().gt(1)`; a number from `fns` is compared through `fns`: `fns.lte(fns.nlevel(c.path), 2)`.

In the SQL query builder, the operations are in `fns`. The `where` keeps out the paths too short for `subpath` and `subltree`:

```typescript
const plan = db.sql.public.category
  .select('id')
  .select((f, fns) => ({
    level: fns.nlevel(f.path),
    tail: fns.subpath(f.path, 1),
    middle: fns.subltree(f.path, 1, 2),
    common: fns.lca(f.path, 'Top.Science.Physics'),
  }))
  .where((f, fns) => fns.gte(fns.nlevel(f.path), 3))
  .orderBy('id')
  .build();
const rows = await db.query(plan).toArray();
```

#### Children, descendants and breadcrumbs

`isDescendantOf('Top.Science')` includes `Top.Science` itself. For the rows below it only, match a pattern; `parent` and `path` are paths:

```typescript
const children = await db.orm.public.Category.where((c) => c.path.matchesLquery(`${parent}.*{1}`))
  .orderBy((c) => c.path.asc())
  .all();

const below = await db.orm.public.Category.where((c) => c.path.matchesLquery(`${parent}.*{1,}`))
  .orderBy((c) => c.path.asc())
  .all();

const breadcrumb = await db.orm.public.Category.where((c) => c.path.isAncestorOf(path))
  .orderBy((c) => c.path.nlevel().asc())
  .all();
```

The breadcrumb runs from the root down and ends with the row at `path` itself, so for a root it is that one row. To find the roots, use `c.path.nlevel().eq(1)`: the patterns above fail with an empty `parent`.

#### Adding a node

```typescript
await db.orm.public.Category.create({
  id: 7,
  name: 'Arts & Crafts',
  path: `${parent}.arts_crafts`,
});
```

Make the label from an id or a slug, not from the display name: PostgreSQL refuses spaces and punctuation in a label. Use underscores, which work in every supported version.

#### Moving a branch

One update moves a node, with its own label, and everything below it:

```typescript
async function moveBranch(branch: string, newParent: string) {
  if (newParent === branch || newParent.startsWith(`${branch}.`)) {
    throw new Error(`${branch} cannot move under itself`);
  }
  const labelsAbove = branch.split('.').length - 1;
  await db.orm.public.Category.where((c) => c.path.isDescendantOf(branch)).updateAll(
    (c, { fns }) => ({
      path: fns.raw`${newParent}::ltree || ${fns.subpath(c.path, labelsAbove)}`.returns(
        'pg/ltree@1',
      ),
    }),
  );
}
```

`moveBranch('Top.Science', 'Top.Hobbies')` turns `Top.Science.Astronomy` into `Top.Hobbies.Science.Astronomy`. Pass `''` as the new parent to make the node a root. When the new parent already has a child with that label, the unique path makes the update fail with a `SqlQueryError` whose `sqlState` is `23505`, and nothing changes; without `@unique`, the two branches would merge. PostgreSQL does not refuse a move under itself, so keep the check.

#### Patterns

An `lquery` must match the whole path. An `ltxtquery` looks for labels anywhere in it.

| Pattern | Matches |
| --- | --- |
| `matchesLquery('*.Astronomy.*')` | paths with the label `Astronomy` at any depth |
| `matchesLquery('*.Astro*.*')` | paths with a label that starts with `Astro` at any depth; `'Astro*'` alone matches only one-label paths |
| `matchesLtxtquery('Astronomy & !Cosmology')` | paths with the label `Astronomy` and without `Cosmology` |

A pattern that is not valid, such as `'*..*'` or an empty one, fails the query with a `SqlQueryError` whose `sqlState` is `42601`. Text a user types is read as pattern syntax: `*`, `|`, `!` and `.` change what matches. To look for typed text as one label, check first that it holds only letters, digits and underscores. The [ltree documentation](https://www.postgresql.org/docs/current/ltree.html) has the full syntax.

### Indexes

A GiST index with ltree's default operator class serves `isAncestorOf`, `isDescendantOf`, `matchesLquery` and `matchesLtxtquery`. The contracts above declare it: `@@index([path], type: "gist", name: "category_path")`. The name gains a hash suffix, which changes when the index changes. The table is locked against writes while the index builds, so plan for that on a large table.

### Prisma 7 projects

A Prisma 7 schema writes the column as `Unsupported("ltree")` and lists the extension (`extensions = [ltree]`). Read through `prisma7Schema(...)`, it declares the extension and keeps the column and its GiST index, but gives the model no field for the column, so queries cannot use it.

To use the column, move the contract to Prisma 8's own schema. Add `@prisma/orm-postgres-contrib/ltree/control` to `extensions` in `prisma.config.ts` and point `contract` at the new file, then follow the existing-database workflow from `contract infer` on: [Brownfield-DB](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/quickstart.md#workflow--brownfield-db-existing-database-no-contract). `contract infer` writes the column with its type and the index with its existing name:

```prisma
path ltree.Ltree

@@index([path], map: "Category_path_idx", type: "gist")
```

Without the pack, `contract infer` fails and names each ltree column. It reads only the database, so copy what only the Prisma 7 schema holds, such as `cuid()` defaults, by hand. Keep `map:` to adopt the index as it is: the next plan is empty. Or replace it with `name:` (`name: "category_path"`), and the next plan renames the index to that name with a hash suffix, without rebuilding it.

### What the ltree pack does not cover

- **`lquery` and `ltxtquery` columns.** They are argument types only. Declare such a column as ``Raw(sql`lquery`)``.
- **The `?` operators that match one of several patterns, `||` concatenation (except as under "Moving a branch"), `index`, `text2ltree` and `ltree2text`.** Use raw SQL.
- **`like`, `ilike`, `min` and `max`.** A path is not text: use `matchesLquery`. PostgreSQL has no `min` or `max` for ltree: order by the path and take the first row.
- **Operations on `ltree[]` lists.** The operations apply to a single path.
- **The GiST operator class's `siglen` parameter.**

## Using hstore

`hstore` stores a set of keys and text values in one column, which a GIN or GiST index makes fast to search. The pack adds the `hstore.Hstore` type (a `Record<string, string | null>`) and query operations on hstore fields. See also [hstore in the PostgreSQL documentation](https://www.postgresql.org/docs/current/hstore.html).

Install the package and add the module to the config and the client first: see [Setting up a module](#setting-up-a-module).

### hstore or Jsonb

Most new schemas use `Jsonb`, which nests and keeps numbers, booleans and arrays as what they are. An hstore is flat, and every value is a string or `null`. Use `hstore` for a column that is already `hstore`, or for a flat set of strings where you want that enforced by the database.

### Declare the extension

Your contract declares the extension:

```prisma
extension hstore {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before the first table that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

Without the declaration, or when the extension's schema is not on the search path, `db init`, `db update` or `db migrate` fails at the first table with an hstore column, with PostgreSQL's `type "hstore" does not exist`, and the apply rolls back.

A model with two hstore columns, one with a GIN and one with a GiST index:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension hstore {}

model Product {
  id         Int            @id
  name       String
  attributes hstore.Hstore
  overrides  hstore.Hstore?

  @@index([attributes], type: "gin", name: "product_attributes")
  @@index([overrides], type: "gist", name: "product_overrides")
  @@map("product")
}
```

In a TypeScript contract, register the pack in `extensions`, list the declaration in `entities`, and declare the column with `hstore()`. Without the pack in `extensions`, the contract fails to build with `No codec "pg/hstore@1" is registered`, and the operations are not typed. An index with `type:` also requires `options`; `{}` means none:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import { hstore } from '@prisma/orm-postgres-contrib/hstore/column-types';
import hstorePack from '@prisma/orm-postgres-contrib/hstore/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { hstore: hstorePack },
    entities: [extension('hstore')],
  },
  ({ field, model, type }) => ({
    models: {
      Product: model('Product', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.String()),
          attributes: field.column(hstore()),
          overrides: field.column(hstore()).optional(),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'product',
        indexes: [
          constraints.index([cols.attributes], {
            name: 'product_attributes',
            type: 'gin',
            options: {},
          }),
          constraints.index([cols.overrides], {
            name: 'product_overrides',
            type: 'gist',
            options: {},
          }),
        ],
      })),
    },
  }),
);
```

### The hstore type

An hstore field is a `Record<string, string | null>`:

```typescript
await db.orm.public.Product.create({
  id: 1,
  name: 'shirt',
  attributes: { colour: 'red', size: 'XL' },
});
```

Keys and values may hold any text, including the empty string. A `null` value is not the text `'NULL'`. A number or a nested object is refused when the query runs. PostgreSQL stores the keys in its own order, so do not rely on the order you wrote them in.

A field has `eq`, `neq`, `in`, `notIn`, `isNull` and `isNotNull`. Two values are equal when they have the same keys and values, in any order. There is no `lt`, `like`, `min`, `max` or ordering by the field: order by one value, with `hstoreGet`.

In PSL, write a default as a JSON document:

```prisma
empty   hstore.Hstore   @default(json`{}`)
```

A required hstore column that you add to a table with rows gives those rows an empty hstore. It has no keys, so `hstoreHasKey` is false for it, while `hstoreContainedIn` matches it whatever you pass.

A column declared as ``Raw(sql`hstore`)`` can switch to `hstore.Hstore` once the pack is in the config: the database does not change, and the field's type goes from `unknown` to `Record<string, string | null>`.

### Operations

Every operation applies to hstore fields. An hstore argument is an object or another hstore field. A key is a string.

| Operation | SQL | Returns |
| --- | --- | --- |
| `hstoreGet(key)` | `field -> key` | the value of `key`; `null` when the field has no such key, its value is `null`, or the field is `null` |
| `hstoreHasKey(key)` | `field ? key` | whether the field has the key, also with a `null` value |
| `hstoreHasAllKeys(keys)` | `field ?& keys` | whether the field has every key; true for an empty list |
| `hstoreHasAnyKeys(keys)` | `field ?\| keys` | whether the field has at least one of the keys; false for an empty list |
| `hstoreContains(other)` | `field @> other` | whether every pair of `other` is in the field; true when `other` is empty |
| `hstoreContainedIn(other)` | `field <@ other` | whether every pair of the field is in `other` |
| `hstoreKeys()` | `akeys(field)` | the keys, as a `string[]` |
| `hstoreValues()` | `avals(field)` | the values, as a `(string \| null)[]`, in the same order as `hstoreKeys()` |
| `hstoreToJsonb()` | `hstore_to_jsonb(field)` | a `jsonb` object; every value is a JSON string or `null` |

Every operation gives `null` when the field or the argument is `null`. A `null` inside a list of keys is ignored. In types, the result of `hstoreGet` can always be `null`, and the others can when the field or the argument can.

In the ORM, each operation is a method of an hstore field and is also in `fns`, in `where` and `orderBy`:

```typescript
const red = await db.orm.public.Product.where((p) => p.attributes.hstoreGet('colour').eq('red')).all();
const byColour = await db.orm.public.Product.orderBy((p) =>
  p.attributes.hstoreGet('colour').asc(),
).all();
const sized = await db.orm.public.Product.where((p) => p.attributes.hstoreHasKey('size')).all();
const both = await db.orm.public.Product.where((p) =>
  p.attributes.hstoreHasAllKeys(['colour', 'size']),
).all();
const either = await db.orm.public.Product.where((p) =>
  p.attributes.hstoreHasAnyKeys(['size', 'material']),
).all();
const large = await db.orm.public.Product.where((p) =>
  p.attributes.hstoreContains({ size: 'XL' }),
).all();
const plain = await db.orm.public.Product.where((p) =>
  p.attributes.hstoreContainedIn({ colour: 'blue', size: 'S' }),
).all();
const onlyColour = await db.orm.public.Product.where((p, { fns }) =>
  fns.eq(fns.hstoreKeys(p.attributes), ['colour']),
).all();
const allBlue = await db.orm.public.Product.where((p, { fns }) =>
  fns.eq(fns.hstoreValues(p.attributes), ['blue']),
).all();
const exact = await db.orm.public.Product.where((p) =>
  p.attributes.hstoreToJsonb().eq({ colour: 'blue' }),
).all();
```

`fns.eq` compares lists in order, and PostgreSQL stores the keys in its own order, so compare `hstoreKeys` or `hstoreValues` this way only for one key. To match an exact set of several keys, require them all and count the keys:

```typescript
const exactly = await db.orm.public.Product.where((p) =>
  p.attributes.hstoreHasAllKeys(['colour', 'size']),
)
  .where((p, { fns }) => fns.raw`cardinality(akeys(${p.attributes})) = ${2}`.returns('pg/bool@1'))
  .all();
```

Compare the lists from `hstoreKeys` and `hstoreValues` through `fns`. The methods `p.attributes.hstoreKeys()` and `p.attributes.hstoreValues()` offer the comparisons and operations of a single string. Except for `isNull`, `isNotNull`, `asc` and `desc`, they compile and then fail in PostgreSQL, often with `malformed array literal`.

Values are text, so `'10'` sorts before `'9'`. To compare numbers, cast with raw SQL. The query fails if any row's value is not a number:

```typescript
const heavy = await db.orm.public.Product.where((p, { fns }) =>
  fns.raw`(${fns.hstoreGet(p.attributes, 'weight')})::int > ${9}`.returns('pg/bool@1'),
).all();
```

To order by the number, cast in `orderBy`:

```typescript
const byWeight = await db.orm.public.Product.orderBy((p, { fns }) =>
  fns.raw`(${fns.hstoreGet(p.attributes, 'weight')})::numeric`.returns('pg/numeric@1').asc(),
).all();
```

In ascending order, a row with no `weight`, or with a `null` field, sorts last.

The ORM's `select` takes field names only, so read a value such as `hstoreGet` in the SQL query builder. There the operations are in `fns`:

```typescript
const plan = db.sql.public.product
  .select('id')
  .select((f, fns) => ({
    colour: fns.hstoreGet(f.attributes, 'colour'),
    keys: fns.hstoreKeys(f.attributes),
    values: fns.hstoreValues(f.attributes),
    json: fns.hstoreToJsonb(f.attributes),
  }))
  .where((f, fns) => fns.hstoreContains(f.attributes, { colour: 'red' }))
  .orderBy('id')
  .build();
const rows = await db.query(plan).toArray();
```

### Changing one key

Writing `attributes` in an update replaces the whole hstore. To set or remove one key without reading the row first, use raw SQL in `updateAll`:

```typescript
await db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
  attributes: fns.raw`${p.attributes} || hstore(${'size'}, ${'M'})`.returns('pg/hstore@1'),
}));
```

`||` adds the key, and replaces its value if the key is already there. A `null` field stays `null`. To set a key to `null`, write `NULL` in the SQL, because `${null}` is refused:

```typescript
await db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
  attributes: fns.raw`${p.attributes} || hstore(${'size'}, NULL)`.returns('pg/hstore@1'),
}));
```

To remove a key:

```typescript
await db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
  attributes: fns.raw`delete(${p.attributes}, ${'size'}::text)`.returns('pg/hstore@1'),
}));
```

### Indexes

A GIN or a GiST index with hstore's default operator class can serve `hstoreContains`, `hstoreHasKey`, `hstoreHasAllKeys` and `hstoreHasAnyKeys`. It does not serve `hstoreGet(key).eq(value)`: write that as `hstoreContains({ [key]: value })` to use the index. Declare the index on the column with `type: "gin"` or `type: "gist"`:

```prisma
@@index([attributes], type: "gin", name: "product_attributes")
```

The migration creates `CREATE INDEX product_attributes_<hash> ON product USING gin (attributes)`. The name you give gains a hash suffix, which changes when the index changes. On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.

### Prisma 7 projects

A Prisma 7 schema writes the column as `Unsupported("hstore")` and lists the extension (`extensions = [hstore]`). Read through `prisma7Schema(...)`, it declares the extension and keeps the column and its index, but gives the model no field for the column, so queries cannot use it.

To use the column, move the contract to Prisma 8's own schema. Add `@prisma/orm-postgres-contrib/hstore/control` to `extensions` in `prisma.config.ts` and point `contract` at the new file, then follow the existing-database workflow from `contract infer` on: [Brownfield-DB](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/quickstart.md#workflow--brownfield-db-existing-database-no-contract). `contract infer` writes the column with its type and the index with its existing name:

```prisma
attributes hstore.Hstore

@@index([attributes], map: "Product_attributes_idx", type: "gin")
```

Without the pack, `contract infer` fails and names each hstore column. It reads only the database, so copy what only the Prisma 7 schema holds, such as `cuid()` defaults, by hand. Keep `map:` to adopt the index as it is: the next plan is empty. Or replace it with `name:` (`name: "product_attributes"`), and the next plan renames the index to that name with a hash suffix, without rebuilding it.

### What the hstore pack does not cover

- **The other hstore functions and operators**, such as `||`, `delete`, `each`, `skeys`, `slice` and subscripting. Use raw SQL. For example, every distinct key in use, with the table's database name:

  ```typescript
  const keys = await db
    .query(
      db.raw.sql`SELECT DISTINCT skeys(attributes) AS key FROM product ORDER BY key`
        .returnsRow({ key: 'pg/text@1' })
        .build(),
    )
    .toArray();
  ```

- **Operations on `hstore[]` lists.** The operations apply to a single hstore.
- **Enums of hstore values.** Use a text enum.
- **The GiST operator class's `siglen` parameter.**

## Using cube

`cube` stores a point, or a box between two corners, in several dimensions in one column, and measures distance and containment, which a GiST index makes fast. The pack adds the `cube.Cube` type and query operations on cube fields. Use it for vectors of a few dimensions and for numeric ranges; for places on a map use PostGIS (`@prisma/orm-extension-postgis`), and for embeddings pgvector. See also [cube in the PostgreSQL documentation](https://www.postgresql.org/docs/current/cube.html).

Install the package and add the module to the config and the client first: see [Setting up a module](#setting-up-a-module).

### Declare the extension

Your contract declares the extension:

```prisma
extension cube {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before the first table that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

Without the declaration, or when the extension's schema is not on the search path, `db init`, `db update` or `db migrate` fails at the first table with a cube column, with PostgreSQL's `type "cube" does not exist`, and the apply rolls back.

A model with cube columns and a GiST index:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension cube {}

model Place {
  id       Int        @id
  position cube.Cube
  area     cube.Cube?

  @@index([position], type: "gist", name: "place_position")
  @@map("place")
}
```

In a TypeScript contract, register the pack in `extensions`, list the declaration in `entities`, and declare the column with `cube()`. An index with `type:` also requires `options`; `{}` means none:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import { cube } from '@prisma/orm-postgres-contrib/cube/column-types';
import cubePack from '@prisma/orm-postgres-contrib/cube/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { cube: cubePack },
    entities: [extension('cube')],
  },
  ({ field, model, type }) => ({
    models: {
      Place: model('Place', {
        fields: {
          id: field.column(type.Int()).id(),
          position: field.column(cube()),
          area: field.column(cube()).optional(),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'place',
        indexes: [
          constraints.index([cols.position], { name: 'place_position', type: 'gist', options: {} }),
        ],
      })),
    },
  }),
);
```

### The cube type

A value is a point or a box:

| Value | Written and read as | Stored as |
| --- | --- | --- |
| a point | `[1, 2, 3]`, a `number[]` | `(1, 2, 3)` |
| a box | `{ from: [0, 0], to: [2, 2] }` | `(0, 0),(2, 2)` |
| a point with no dimensions | `[]` | `()` |

The type of a field is `Cube`, exported from `@prisma/orm-postgres-contrib/cube/codec-types`. A row can hold either, so tell them apart with `'from' in value`, which is true for a box.

PostgreSQL keeps a box's corners as you wrote them, and compares and measures the box by its lower and upper coordinates, so `from` need not be the lower corner. A box whose corners are equal is a point, and reads back as one. Both corners need the same number of dimensions, and a cube has at most 100. Numbers are double precision and, at PostgreSQL's default `extra_float_digits`, read back exactly, including `-0`, `NaN` and `Infinity`. Avoid `NaN`: PostgreSQL treats it as equal to any number when it compares cubes.

A cube field has `eq`, `neq`, `in`, `notIn`, `lt`, `gt` and the other comparisons. They compare lower coordinates and then upper ones, so `eq` is true for a box written with its corners the other way round. That order is rarely what you want to sort by; sort by `cubeDistance` instead. There is no `like`, and PostgreSQL has no `min` or `max` for cube. A cube cannot back an enum.

A required cube column with no `@default` cannot be added to a table that has rows, because no cube is a safe value for them: `db update` and `db migrate` fail the precheck and change nothing. Add the field as optional, set the values, then make it required; or, with migrations, plan with `--backfill Place.position` and write the two slots of the data transform, for example `check: () => db.sql.public.place.select('id').where((f, fns) => fns.eq(f.position, null)).limit(1).build()`, which finds a row still to fill, and `run: () => db.sql.public.place.update({ position: [0, 0] }).where((f, fns) => fns.eq(f.position, null)).build()`, which fills them. The client that `migration.ts` builds queries with needs `extensions: [cube]`, from `/cube/runtime`.

A column declared as ``Raw(sql`cube`)`` can switch to `cube.Cube` once the pack is in the config: the database does not change, and the field's type goes from `unknown` to `Cube`.

### Operations

Every operation applies to cube fields. An `other` argument is a cube value or another cube field.

| Operation | SQL | Returns |
| --- | --- | --- |
| `cubeDistance(other)` | `field <-> other` | the straight-line distance. A coordinate one side lacks counts as 0 |
| `cubeContains(other)` | `field @> other` | whether the field contains `other` |
| `cubeContainedIn(other)` | `field <@ other` | whether `other` contains the field |
| `cubeOverlaps(other)` | `field && other` | whether the two share any point |
| `cubeDim()` | `cube_dim(field)` | the number of dimensions |
| `cubeLlCoord(n)` | `cube_ll_coord(field, n)` | coordinate `n`, from 1, of the lower corner; 0 when the cube has no such coordinate |
| `cubeUrCoord(n)` | `cube_ur_coord(field, n)` | coordinate `n` of the upper corner, likewise |

An operation on a `null` column, or with a `null` argument, gives `null`; a filter then drops the row. The result's type includes `null` only when the field or an argument can be null. Ordered by `cubeDistance` ascending, rows whose field is `null` come last; leave them out with `.where((p) => p.area.isNotNull())` in the ORM, or `.where((f, fns) => fns.ne(f.area, null))` in the SQL query builder.

Give every value in a column the same number of dimensions. When the two sides of `cubeContains` or `cubeContainedIn` differ, the inner value's missing dimensions are not checked: `[1]` is inside every box whose first dimension includes 1. Its extra coordinates must all be 0: `[1, 5]` is not inside `{ from: [0], to: [2] }`. `cubeOverlaps` instead counts a missing dimension as 0 on either side, so `[]` overlaps only cubes that include the origin. `cubeContainedIn` also treats a value with fewer dimensions than the box differently with and without the index, which can skip it.

In the ORM, each operation is a method of a cube field and is also in `fns`, in `where` and `orderBy`:

```typescript
const nearest = await db.orm.public.Place.orderBy((p) => p.position.cubeDistance([4, 4]).asc())
  .limit(2)
  .select('id')
  .all();

const inBox = await db.orm.public.Place.where((p) =>
  p.position.cubeContainedIn({ from: [0.5, 0.5], to: [6, 6] }),
)
  .select('id')
  .orderBy((p) => p.id.asc())
  .all();
```

In the SQL query builder, the operations are in `fns`:

```typescript
const plan = db.sql.public.place
  .select('id')
  .select((f, fns) => ({
    distance: fns.cubeDistance(f.position, [1, 1]),
    dimensions: fns.cubeDim(f.position),
    x: fns.cubeLlCoord(f.position, 1),
  }))
  .where((f, fns) => fns.eq(f.id, 3))
  .build();
const rows = await db.query(plan).toArray();
```

The ORM orders by an operation but cannot select its result. To read the distance of the nearest rows, use the SQL query builder:

```typescript
const nearestPlan = db.sql.public.place
  .select('id')
  .select('distance', (f, fns) => fns.cubeDistance(f.position, [4, 4]))
  .orderBy((f, fns) => fns.cubeDistance(f.position, [4, 4]), { direction: 'asc' })
  .limit(10)
  .build();
```

### Indexes

A GiST index with cube's default operator class serves `cubeContains`, `cubeContainedIn`, `cubeOverlaps`, equality and ordering by `cubeDistance` ascending with a limit. The contracts above declare it: `@@index([position], type: "gist", name: "place_position")`. The name gains a hash suffix, which changes when the index changes. The table is locked against writes while the index builds, so plan for that on a large table.

### Prisma 7 projects

A Prisma 7 schema writes the column as `Unsupported("cube")` and lists the extension (`extensions = [cube]`). Read through `prisma7Schema(...)`, it declares the extension and keeps the column and its GiST index, but gives the model no field for the column, so queries cannot use it.

To use the column, move the contract to Prisma 8's own schema. Add the pack to `extensions` in `prisma.config.ts` and point `contract` at the new file, then follow the existing-database workflow from `contract infer` on: [Brownfield-DB](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/quickstart.md#workflow--brownfield-db-existing-database-no-contract). `contract infer` writes the column with its type and the index with its existing name:

```prisma
position cube.Cube()

@@index([position], map: "Place_position_idx", type: "gist")
```

Without the pack, `contract infer` fails and names each cube column. It reads only the database, so copy what only the Prisma 7 schema holds, such as `cuid()` defaults, by hand. Keep `map:` to adopt the index as it is: the next plan is empty. Or replace it with `name:`, and the next plan renames the index to that name with a hash suffix, without rebuilding it.

### What the cube pack does not cover

- **The taxicab and Chebyshev distances (`<#>`, `<=>`), ordering by one coordinate (`~>`), `->`, `cube_union`, `cube_inter`, `cube_enlarge`, `cube_subset`, `cube_is_point`, `cube_size` and building a cube from columns (`cube(...)`).** Use raw SQL.
- **A `<field>_nearest` method, as pgvector and PostGIS have.** There is none yet: order by `cubeDistance` with `orderBy` and `limit`, as under Operations.
- **Operations on `cube[]` lists.** The operations apply to a single cube.
- **`seg`, the line-segment type.** It is a separate module.

## btree_gin and btree_gist

These two modules let a GIN or a GiST index cover ordinary columns, such as integers, text and timestamps, so that one index can serve a filter on such a column and on a column that needs GIN or GiST. They add no type and no function, so there is no pack: nothing to import, and nothing to add to the config or the client.

Declare the module in your contract, and name both columns in an index:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension btree_gin {}

model Document {
  id       Int      @id
  tenantId Int
  tags     String[]

  @@index([tenantId, tags], type: "gin", name: "document_tenant")
  @@map("document")
}
```

This index serves a filter on both columns. A list field has no method for `@>`, so write that part with `fns.raw`:

```typescript
const documents = await db.orm.public.Document.where((d) => d.tenantId.eq(1))
  .where((d, { fns }) => fns.raw`${d.tags} @> ARRAY[${'a'}]`.returns('pg/bool@1'))
  .all();
```

For a GiST index, declare `extension btree_gist {}` and use `type: "gist"`; its other column needs a type GiST covers, such as `hstore` or `ltree`, whose own extension you declare too. With an `hstore` column named `attributes`, the index serves `d.attributes.hstoreContains({ colour: 'red' })` beside the filter on `tenantId`. PostgreSQL has no default GiST operator class for a list column.

With `btree_gin`, a GIN index can also pair an ordinary column with an `hstore` column: `@@index([name, attributes], type: "gin")`.

Without the declaration, creating the index fails with `data type integer has no default operator class for access method "gin"`, or `"gist"`, and the apply rolls back. On Azure Database for PostgreSQL, add the module to the server parameter `azure.extensions` first, and see [Setting up a module](#setting-up-a-module) for the schema to put it in.

