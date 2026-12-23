# @internal/extension-ltree

PostgreSQL `ltree` extension pack for Prisma 8. Published as the `/ltree` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`ltree` is a contrib module that ships with PostgreSQL. It stores a path in a tree, such as `Top.Science.Astronomy`, in one column, and asks about ancestors, descendants and patterns of a path. A GiST index makes those questions fast on a large table.

The pack adds the `ltree` column type and query operations on ltree fields. You declare its index in your contract.

## Responsibilities

- **Type**: the `ltree.Ltree` PSL type and the `ltree()` column type, read and written as a `string`.
- **Operations**: eight query operations on ltree fields, as field methods in the ORM and in `fns` in the ORM and the SQL query builder.
- **Indexes**: none of its own. A GiST index is the Postgres target's `gist` index type with ltree's default operator class.
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `ltree`.
- **No capability.**

## Declare the extension

Your contract declares the extension:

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

Make a path unique, as `@unique` and `.unique()` do in the contracts above. The path is what places a row in the tree: with two rows on one path, their branches mix, and nothing tells which row a child belongs to. The unique constraint and the GiST index sit on the same field.

A path is a string of labels separated by dots: `'Top.Science.Astronomy'`. A label holds letters, digits and underscores, and from PostgreSQL 16 also hyphens. The empty string is the empty path. You write and read a path as a `string`, and PostgreSQL refuses a value that is not a valid path when the query runs.

An ltree field has the comparison methods (`eq`, `lt`, `in` and the others). Paths order label by label, so a parent comes before its children.

A required, unique path cannot be added to a table that has rows, so add it as an optional field, set the paths, then make it required. Without `@unique` it can be added, and gives those rows the empty path, which is an ancestor of every path.

A column declared as ``Raw(sql`ltree`)`` can switch to `ltree.Ltree` once the pack is in the config: the database does not change, and the field's type goes from `unknown` to `string`.

## Operations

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

### Children, descendants and breadcrumbs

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

### Adding a node

```typescript
await db.orm.public.Category.create({
  id: 7,
  name: 'Arts & Crafts',
  path: `${parent}.arts_crafts`,
});
```

Make the label from an id or a slug, not from the display name: PostgreSQL refuses spaces and punctuation in a label. Use underscores, which work in every supported version.

### Moving a branch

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

### Patterns

An `lquery` must match the whole path. An `ltxtquery` looks for labels anywhere in it.

| Pattern | Matches |
| --- | --- |
| `matchesLquery('*.Astronomy.*')` | paths with the label `Astronomy` at any depth |
| `matchesLquery('*.Astro*.*')` | paths with a label that starts with `Astro` at any depth; `'Astro*'` alone matches only one-label paths |
| `matchesLtxtquery('Astronomy & !Cosmology')` | paths with the label `Astronomy` and without `Cosmology` |

A pattern that is not valid, such as `'*..*'` or an empty one, fails the query with a `SqlQueryError` whose `sqlState` is `42601`. Text a user types is read as pattern syntax: `*`, `|`, `!` and `.` change what matches. To look for typed text as one label, check first that it holds only letters, digits and underscores. The [ltree documentation](https://www.postgresql.org/docs/current/ltree.html) has the full syntax.

## Indexes

A GiST index with ltree's default operator class serves `isAncestorOf`, `isDescendantOf`, `matchesLquery` and `matchesLtxtquery`. The contracts above declare it: `@@index([path], type: "gist", name: "category_path")`. The name gains a hash suffix, which changes when the index changes. The table is locked against writes while the index builds, so plan for that on a large table.

## Prisma 7 projects

A Prisma 7 schema writes the column as `Unsupported("ltree")` and lists the extension (`extensions = [ltree]`). Read through `prisma7Schema(...)`, it declares the extension and keeps the column and its GiST index, but gives the model no field for the column, so queries cannot use it.

To use the column, move the contract to Prisma 8's own schema. Add `@prisma/orm-postgres-contrib/ltree/control` to `extensions` in `prisma.config.ts` and point `contract` at the new file, then follow the existing-database workflow from `contract infer` on: [Brownfield-DB](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/quickstart.md#workflow--brownfield-db-existing-database-no-contract). `contract infer` writes the column with its type and the index with its existing name:

```prisma
path ltree.Ltree

@@index([path], map: "Category_path_idx", type: "gist")
```

Without the pack, `contract infer` fails and names each ltree column. It reads only the database, so copy what only the Prisma 7 schema holds, such as `cuid()` defaults, by hand. Keep `map:` to adopt the index as it is: the next plan is empty. Or replace it with `name:` (`name: "category_path"`), and the next plan renames the index to that name with a hash suffix, without rebuilding it.

## What this package does not cover

- **`lquery` and `ltxtquery` columns.** They are argument types only. Declare such a column as ``Raw(sql`lquery`)``.
- **The `?` operators that match one of several patterns, `||` concatenation (except as under "Moving a branch"), `index`, `text2ltree` and `ltree2text`.** Use raw SQL.
- **`like`, `ilike`, `min` and `max`.** A path is not text: use `matchesLquery`. PostgreSQL has no `min` or `max` for ltree: order by the path and take the first row.
- **Operations on `ltree[]` lists.** The operations apply to a single path.
- **The GiST operator class's `siglen` parameter.**

## Capabilities

The pack declares no capabilities. Its type and operations are available wherever the config and the client compose it.

## References

- [ltree in the PostgreSQL documentation](https://www.postgresql.org/docs/current/ltree.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
