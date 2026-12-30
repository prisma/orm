# @internal/extension-hstore

PostgreSQL `hstore` extension pack for Prisma 8. Published as the `/hstore` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`hstore` is a contrib module that ships with PostgreSQL. It stores a set of keys and text values in one column, and a GIN or GiST index makes questions about those keys and values fast.

The pack adds the `hstore` column type and query operations on hstore fields, and you declare its index in your contract.

## Responsibilities

- **Type**: the `hstore.Hstore` PSL type and the `hstore()` column type, read and written as `Record<string, string | null>`.
- **Operations**: nine query operations on hstore fields, as field methods in the ORM and in `fns` in the ORM and the SQL query builder.
- **Indexes**: none of its own. GIN and GiST indexes are the Postgres target's `gin` and `gist` index types with hstore's default operator classes.
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `hstore`.
- **No capability.**

## hstore or Jsonb

Most new schemas use `Jsonb`, which nests and keeps numbers, booleans and arrays as what they are. An hstore is flat, and every value is a string or `null`. Use `hstore` for a column that is already `hstore`, or for a flat set of strings where you want that enforced by the database.

## Declare the extension

Your contract declares the extension:

```prisma
extension hstore {}
```

`prisma db init`, `prisma db update` and `prisma db migrate` create it before the first table that uses it, and `prisma db sign` and `prisma db verify` check it is installed where the contract says.

Without the declaration, or when the extension's schema is not on the search path, `db init`, `db update` or `db migrate` fails at the first table with an hstore column, with PostgreSQL's `type "hstore" does not exist`, and the apply rolls back.

<!-- shared setup -->
On Azure Database for PostgreSQL, add `hstore` to the server parameter `azure.extensions` first; Azure refuses `CREATE EXTENSION` for an extension that is not on that list.

Choose where the extension goes:

- `extension hstore {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension hstore {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase. Otherwise a migration that creates an hstore column fails with `type "hstore" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension hstore {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.
<!-- /shared setup -->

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

<!-- shared setup -->
To choose the schema, write `extension('hstore', { namespace: 'extensions' })`, or `extension('hstore', { namespace: unbound })` with `unbound` imported from the same module.
<!-- /shared setup -->

<!-- shared setup -->
## Configuration

Add the pack to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import hstore from '@prisma/orm-postgres-contrib/hstore/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [hstore],
  }),
});
```

At runtime, pass `@prisma/orm-postgres-contrib/hstore/runtime` in the client's `extensions`:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import hstore from '@prisma/orm-postgres-contrib/hstore/runtime';

const db = postgres({ contract, url, extensions: [hstore] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` and `column-types` in a TypeScript contract. Only the generated `contract.d.ts` imports `codec-types` and `operation-types`.
<!-- /shared setup -->

## The hstore type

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

## Operations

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

## Changing one key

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

## Indexes

A GIN or a GiST index with hstore's default operator class can serve `hstoreContains`, `hstoreHasKey`, `hstoreHasAllKeys` and `hstoreHasAnyKeys`. It does not serve `hstoreGet(key).eq(value)`: write that as `hstoreContains({ [key]: value })` to use the index. Declare the index on the column with `type: "gin"` or `type: "gist"`:

```prisma
@@index([attributes], type: "gin", name: "product_attributes")
```

The migration creates `CREATE INDEX product_attributes_<hash> ON product USING gin (attributes)`. The name you give gains a hash suffix, which changes when the index changes. On a large table, building the index takes time and the table is locked against writes while it builds; plan for that.

## Prisma 7 projects

A Prisma 7 schema writes the column as `Unsupported("hstore")` and lists the extension (`extensions = [hstore]`). Read through `prisma7Schema(...)`, it declares the extension and keeps the column and its index, but gives the model no field for the column, so queries cannot use it.

To use the column, move the contract to Prisma 8's own schema. Add `@prisma/orm-postgres-contrib/hstore/control` to `extensions` in `prisma.config.ts` and point `contract` at the new file, then follow the existing-database workflow from `contract infer` on: [Brownfield-DB](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/quickstart.md#workflow--brownfield-db-existing-database-no-contract). `contract infer` writes the column with its type and the index with its existing name:

```prisma
attributes hstore.Hstore

@@index([attributes], map: "Product_attributes_idx", type: "gin")
```

Without the pack, `contract infer` fails and names each hstore column. It reads only the database, so copy what only the Prisma 7 schema holds, such as `cuid()` defaults, by hand. Keep `map:` to adopt the index as it is: the next plan is empty. Or replace it with `name:` (`name: "product_attributes"`), and the next plan renames the index to that name with a hash suffix, without rebuilding it.

## What this package does not cover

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

## Capabilities

The pack declares no capabilities. Its type and operations are available wherever the config and the client compose it.

## References

- [hstore in the PostgreSQL documentation](https://www.postgresql.org/docs/current/hstore.html)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 313 — Postgres extension packs are published by tier](../../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
