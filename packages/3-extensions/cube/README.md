# @internal/extension-cube

PostgreSQL `cube` extension pack for Prisma 8. Published as the `/cube` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`cube` is a contrib module that ships with PostgreSQL. It stores a point, or a box between two corners, in several dimensions in one column, and measures distance and containment. A GiST index makes "nearest first" and "inside this box" fast on a large table.

The pack adds the `cube` column type and query operations on cube fields. You declare its index in your contract.

Use it for vectors of a few dimensions, such as a color or a set of scores, and for numeric ranges. For places on a map, use PostGIS (`@prisma/orm-extension-postgis`): `cube` measures straight lines in flat space. For embeddings, use pgvector.

## Responsibilities

- **Type**: the `cube.Cube` PSL type and the `cube()` column type, read and written as numbers.
- **Operations**: seven query operations on cube fields, as field methods in the ORM and in `fns` in the ORM and the SQL query builder.
- **Indexes**: none of its own. A GiST index is the Postgres target's `gist` index type with cube's default operator class.
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `cube`.
- **No capability.**

## Declare the extension

Your contract declares the extension:

```prisma
extension cube {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before the first table that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

Without the declaration, or when the extension's schema is not on the search path, `db init`, `db update` or `db migrate` fails at the first table with a cube column, with PostgreSQL's `type "cube" does not exist`, and the apply rolls back.

<!-- shared setup -->
On Azure Database for PostgreSQL, add `cube` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension cube {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension cube {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise a migration that creates a cube column fails with `type "cube" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension cube {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.
<!-- /shared setup -->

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

<!-- shared setup -->
To choose the schema, write `extension('cube', { namespace: 'extensions' })`, or `extension('cube', { namespace: unbound })` with `unbound` imported from the same module.
<!-- /shared setup -->

<!-- shared setup -->
## Configuration

Add the pack to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import cube from '@prisma/orm-postgres-contrib/cube/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [cube],
  }),
});
```

At runtime, pass `@prisma/orm-postgres-contrib/cube/runtime` in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import cube from '@prisma/orm-postgres-contrib/cube/runtime';

const db = postgres({ contract, url, extensions: [cube] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` and `column-types` in a TypeScript contract.
<!-- /shared setup -->

## The cube type

A value is a point or a box:

| Value | Written and read as | Stored as |
| --- | --- | --- |
| a point | `[1, 2, 3]`, a `number[]` | `(1, 2, 3)` |
| a box | `{ from: [0, 0], to: [2, 2] }` | `(0, 0),(2, 2)` |
| a point with no dimensions | `[]` | `()` |

The type of a field is `Cube`, exported from `@prisma/orm-postgres-contrib/cube/codec-types`. A row can hold either, so tell them apart with `'from' in value`, which is true for a box.

PostgreSQL keeps a box's corners as you wrote them, and compares and measures the box by its lower and upper coordinates, so `from` need not be the lower corner. A box whose corners are equal is a point, and reads back as one. Both corners need the same number of dimensions, and a cube has at most 100. Numbers are double precision and, at PostgreSQL's default `extra_float_digits`, read back exactly, including `-0`, `NaN` and `Infinity`. Avoid `NaN`: PostgreSQL treats it as equal to any number when it compares cubes.

A cube field has `eq`, `neq`, `in`, `notIn`, `lt`, `gt` and the other comparisons. They compare lower coordinates and then upper ones, so `eq` is true for a box written with its corners the other way round. That order is rarely what you want to sort by; sort by `cubeDistance` instead. There is no `like`, and PostgreSQL has no `min` or `max` for cube. A cube cannot back an enum.

A required cube column with no `@default` cannot be added to a table that has rows, because no cube is a safe value for them: `db update` and `db migrate` fail the precheck and change nothing. A required `cube.Cube[]` list can be added: its rows get an empty list. For a single cube, add the field as optional, set the values, then make it required; or, with migrations, plan with `--backfill Place.position` and write the two slots of the data transform, for example `check: () => db.sql.public.place.select('id').where((f, fns) => fns.eq(f.position, null)).limit(1).build()`, which finds a row still to fill, and `run: () => db.sql.public.place.update({ position: [0, 0] }).where((f, fns) => fns.eq(f.position, null)).build()`, which fills them. The client that `migration.ts` builds queries with needs `extensions: [cube]`, from `/cube/runtime`.

A column declared as ``Raw(sql`cube`)`` can switch to `cube.Cube` once the pack is in the config: the database does not change, and the field's type goes from `unknown` to `Cube`.

## Operations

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

## Indexes

A GiST index with cube's default operator class serves `cubeContains`, `cubeContainedIn`, `cubeOverlaps`, equality and ordering by `cubeDistance` ascending with a limit. The contracts above declare it: `@@index([position], type: "gist", name: "place_position")`. The name gains a hash suffix, which changes when the index changes. The table is locked against writes while the index builds, so plan for that on a large table.

## Prisma 7 projects

A Prisma 7 schema writes the column as `Unsupported("cube")` and lists the extension (`extensions = [cube]`). Read through `prisma7Schema(...)`, it declares the extension and keeps the column and its GiST index, but gives the model no field for the column, so queries cannot use it.

To use the column, move the contract to Prisma 8's own schema. Add the pack to `extensions` in `prisma.config.ts` and point `contract` at the new file, then follow the existing-database workflow from `contract infer` on: [Brownfield-DB](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/quickstart.md#workflow--brownfield-db-existing-database-no-contract). `contract infer` writes the column with its type and the index with its existing name:

```prisma
position cube.Cube()

@@index([position], map: "Place_position_idx", type: "gist")
```

Without the pack, `contract infer` fails and names each cube column. It reads only the database, so copy what only the Prisma 7 schema holds, such as `cuid()` defaults, by hand. Keep `map:` to adopt the index as it is: the next plan is empty. Or replace it with `name:`, and the next plan renames the index to that name with a hash suffix, without rebuilding it.

## What this package does not cover

- **The taxicab and Chebyshev distances (`<#>`, `<=>`), ordering by one coordinate (`~>`), `->`, `cube_union`, `cube_inter`, `cube_enlarge`, `cube_subset`, `cube_is_point`, `cube_size` and building a cube from columns (`cube(...)`).** Use raw SQL.
- **A `<field>_nearest` method, as pgvector and PostGIS have.** There is none yet: order by `cubeDistance` with `orderBy` and `limit`, as under Operations.
- **Operations on `cube[]` lists.** The operations apply to a single cube.
- **`seg`, the line-segment type.** It is a separate module.

## Capabilities

The pack declares no capabilities. Its type and operations are available wherever the config and the client compose it.

## References

- [cube in the PostgreSQL documentation](https://www.postgresql.org/docs/current/cube.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
