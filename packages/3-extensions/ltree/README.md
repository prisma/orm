# @internal/extension-ltree

PostgreSQL `ltree` extension pack for Prisma 8. Published as the `/ltree` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`ltree` is a contrib module that ships with PostgreSQL. It stores a path in a tree, such as `Top.Science.Astronomy`, in one column, and asks about ancestors, descendants and patterns of a path. A GiST index makes those questions fast on a large table.

The pack adds the `ltree` column type, query operations on ltree fields, and you declare its index in your contract.

## Responsibilities

- **Type**: the `ltree.Ltree` PSL type and the `ltree()` column type, read and written as a `string`.
- **Operations**: eight query operations on ltree fields, as field methods in the ORM and in `fns` in the ORM and the SQL query builder.
- **Indexes**: none of its own. A GiST index is the Postgres target's `gist` index type with ltree's default operator class.
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `ltree`.
- **No capability.**

## Declare the extension

The package does not create the `ltree` extension. Your contract declares it:

```prisma
extension ltree {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before the first table that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

Without the declaration, or when the extension's schema is not on the search path, `db init`, `db update` or `db migrate` fails at the first table with an ltree column, with PostgreSQL's `type "ltree" does not exist`, and the apply rolls back.

<!-- shared setup -->
On Azure Database for PostgreSQL, add `ltree` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension ltree {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension ltree {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise a migration that creates an ltree column fails with `type "ltree" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension ltree {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.
<!-- /shared setup -->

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

<!-- shared setup -->
To choose the schema, write `extension('ltree', { namespace: 'extensions' })`, or `extension('ltree', { namespace: unbound })` with `unbound` imported from the same module.
<!-- /shared setup -->

<!-- shared setup -->
## Configuration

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
<!-- /shared setup -->

## The ltree type

A path is a string of labels separated by dots: `'Top.Science.Astronomy'`. A label holds letters, digits and underscores, and from PostgreSQL 16 also hyphens. The empty string is the empty path. You write and read a path as a `string`, and PostgreSQL refuses a value that is not a valid path when the query runs.

An ltree field has the comparison methods (`eq`, `lt`, `in` and the others). Paths order label by label, so a parent comes before its children.

`lquery` and `ltxtquery` are the types of the patterns `matchesLquery` and `matchesLtxtquery` take. You pass them as strings; they are not column types.

## Operations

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

## Indexes

A GiST index with ltree's default operator class serves `isAncestorOf`, `isDescendantOf`, `matchesLquery` and `matchesLtxtquery`. Declare it on the column with `type: "gist"`:

```prisma
@@index([path], type: "gist", name: "category_path")
```

In a TypeScript contract, the same index is as follows. With `type:`, the builder also requires `options`; `{}` means none:

```typescript
constraints.index([cols.path], { name: 'category_path', type: 'gist', options: {} })
```

The migration creates `CREATE INDEX category_path_<hash> ON category USING gist (path)`. The name you give gains a hash suffix, which changes when the index changes. On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.

## Prisma 7 projects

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

## What this package does not cover

- **`lquery` and `ltxtquery` columns.** They are argument types only.
- **The `?` operators that match one of several patterns, `||` concatenation, `index`, `text2ltree` and `ltree2text`.** Use raw SQL.
- **Operations on `ltree[]` lists.** The operations apply to a single path.
- **The GiST operator class's `siglen` parameter.**

## Capabilities

The pack declares no capabilities. Its type and operations are available wherever the config and the client compose it.

## References

- [ltree in the PostgreSQL documentation](https://www.postgresql.org/docs/current/ltree.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
