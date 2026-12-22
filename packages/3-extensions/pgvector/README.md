# @internal/extension-pgvector

PostgreSQL pgvector extension pack for Prisma 8.

## Overview

This extension pack adds support for the `vector` data type and vector similarity operations (e.g., cosine distance) for PostgreSQL databases with the pgvector extension installed.

## Responsibilities

- **Vector Codec**: Provides codec for `pg/vector@1` mapping to `number[]` at runtime, and a `Vector<N>` type for dimensioned typing in `contract.d.ts`
- **Vector Operations**: Registers vector similarity operations (e.g., `cosineDistance`) for use in queries
- **Collection Methods**: Contributes `<field>_nearest(vector, maxDistance?)` to the ORM client for each vector field
- **Index Types**: Registers `hnsw` and `ivfflat`, written as expression indexes with an operator class (see [Indexes](#indexes))
- **CLI Integration**: Provides extension descriptor for `prisma.config.ts` configuration
- **Runtime Extension**: Registers codecs and operations at runtime for vector column operations
- **Pack Ref Export**: Ships a pure `/pack` entrypoint for TypeScript contract authoring without runtime filesystem access

## Installation

```bash
pnpm add @internal/extension-pgvector
```

## Database Setup

The package brings the `vector` type; it does not declare or create the `vector` PostgreSQL extension. Your contract declares it, for example `extension vector {}`.

`prisma db init`, `prisma db update` and `prisma db migrate` create the extension before the tables whose columns use its type, and `prisma db sign` and `prisma db verify` check it is installed where the contract says. Without the declaration, the first `CREATE TABLE` with a `vector` column fails with PostgreSQL's `type "vector" does not exist`, and the apply rolls back.

Choose where the extension goes:

- `extension vector {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension vector {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase for the `postgres` role. Otherwise a migration that creates a column of its type fails with `type "vector" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension vector {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

In a TypeScript contract, list the declaration in `entities`:

```typescript
import { extension, unbound } from '@prisma/orm-postgres/contract-builder';

// entities: [extension('vector')]                              schema public
// entities: [extension('vector', { namespace: 'extensions' })] schema extensions
// entities: [extension('vector', { namespace: unbound })]      wherever the search path finds it
```

## Configuration

Add the extension to your `prisma.config.ts`:

```typescript
import { defineConfig } from '@internal/postgres/config';
import pgvector from '@internal/extension-pgvector/control';

export default defineConfig({
  contract: './prisma/schema.prisma',
  extensions: [pgvector],
});
```

The schema lists the capabilities the contract requires in its `capabilities` block, after `// use prisma-8`, as `prisma orm init` writes it:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}
```

## Usage

### Contract Definition

Add vector columns to your contract and enable the namespace via pack refs:

```typescript
import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import sqlFamily from '@internal/family-sql/pack';
import { defineContract, field, model } from '@internal/sql-contract-ts/contract-builder';
import { vector } from '@internal/extension-pgvector/column-types';
import pgvector from '@internal/extension-pgvector/pack';
import postgres from '@internal/target-postgres/pack';

export const contract = defineContract({
  family: sqlFamily,
  target: postgres,
  extensions: { pgvector },
  models: {
    Post: model('Post', {
      fields: {
        id: field.column(int4Column).id(),
        title: field.column(textColumn),
        // Dimensioned vector — `field.embedding` resolves to `Vector<1536>`.
        embedding: field.column(vector(1536)).optional(),
      },
    }).sql({ table: 'post' }),
  },
});
```

The `vector(N?)` factory is registered through the unified `CodecDescriptor<{ length?: number }>` shape — `paramsSchema` validates the dimension at the contract boundary when specified, and the curried `factory` materializes the runtime codec at context construction. A `vector(N)` column's TypeScript type, `Vector<N>`, comes from the `ParameterizedOutputTypesForTypeParams` type function the `codec-types` entry exports; both `defineContract` and the emitted `contract.d.ts` apply it. See [ADR 208 — Higher-order codecs for parameterized types](../../../docs/architecture%20docs/adrs/ADR%20208%20-%20Higher-order%20codecs%20for%20parameterized%20types.md) for the descriptor model. A column declared with `vector()` (in PSL, `pgvector.Vector`) is the PostgreSQL type `vector`, which holds vectors of different lengths; it reads as `number[]`. The codec checks that a `vector(N)` value has exactly N finite numbers and a `vector()` value 1 to 16,000. PostgreSQL's distance operators require two vectors of equal length. [ADR 212 — AST-bound codec resolution](../../../docs/architecture%20docs/adrs/ADR%20212%20-%20AST-bound%20codec%20resolution.md#honest-descriptor-signatures) describes how both forms retain explicit codec identity.

### Runtime Setup

Register the extension when creating the client:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import pgvector from '@prisma/orm-extension-pgvector/runtime';

const db = postgres({ contract, url, extensions: [pgvector] });
```

### Query Usage

Use vector similarity operations in your queries:

```typescript
import { sql, tables } from '../prisma/query';
import { param } from '@internal/sql-query/param';
import type { ResultType } from '@internal/sql-query/types';

const queryVector = [0.1, 0.2, 0.3, /* ... */];

const plan = sql
  .from(tables.post)
  .select({
    id: tables.post.columns.id,
    title: tables.post.columns.title,
    distance: tables.post.columns.embedding.cosineDistance(param('queryVector')),
  })
  .orderBy(tables.post.columns.embedding.cosineDistance(param('queryVector')).asc())
  .limit(10)
  .build({ params: { queryVector } });

type Row = ResultType<typeof plan>;
```

### Nearest-neighbour search in the ORM

The runtime extension contributes a collection method for each vector field of a model, named `<field>_nearest` ([ADR 272](../../../docs/architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)). It orders the rows by cosine distance to the vector, nearest first:

```typescript
const db = postgres({ contract, extensions: [pgvector] });

await db.orm.public.Post.using.embedding_nearest(queryVector, 0.5).limit(10).all();
```

- With `maxDistance`, only the rows within that distance are returned. Without it the method only orders, so rows whose vector is null are returned too, last. A `maxDistance` passed as `undefined` throws `ORM.ARGUMENT_INVALID`, so a missing limit is not dropped silently: pass it only when there is one.
- The method declares no filter, because it filters only when `maxDistance` is given, so `updateAll` and `deleteAll` do not compile directly after it.
- The vector parameter is typed `Vector<N>` with the field's length. A `Vector<N>` of another length is a compile error; the length of a plain `number[]` is checked when the value is encoded.
- The query binds the vector once, for both the order and the filter.

## Indexes

The package registers two index types, `hnsw` and `ivfflat`, for pgvector's approximate nearest-neighbour indexes. Each needs an operator class, such as `vector_cosine_ops`, and an index over a list of fields cannot name one. So you write the index as an expression index: the expression is everything between the parentheses of `CREATE INDEX`, the column and its operator class.

In a Prisma schema:

```prisma
model Item {
  id        Int                @id
  embedding pgvector.Vector(3)

  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { m: "16" }, name: "item_embedding_cosine")
  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "ivfflat", options: { lists: "4" }, name: "item_ivfflat_cosine")
  @@map("item")
}
```

In a TypeScript contract:

```typescript
constraints.index({
  expression: sql`"embedding" vector_cosine_ops`,
  type: 'hnsw',
  options: { m: 16, ef_construction: 64 },
  name: 'item_embedding_cosine',
})
```

`db init` and `db update` create the index directly. With migrations, `prisma migration plan` writes a migration that creates it, and `db migrate` applies that migration. Once the index exists, planning the same contract again changes nothing.

### Options

| Type | Option | Allowed values |
| --- | --- | --- |
| `hnsw` | `m` | 2 to 100 |
| `hnsw` | `ef_construction` | 4 to 1000 |
| `ivfflat` | `lists` | 1 to 32768 |

Each option is a whole number. PSL writes every option as a string, `m: "16"`; TypeScript takes a number or a string. A value out of range, or an option the type does not have, is refused when the contract is built. Leave an option out to use pgvector's default. pgvector also requires `ef_construction` to be at least twice `m`; Postgres checks that when it creates the index.

### Pick the operator class of the distance you query

Postgres uses the index only for a query that orders by the distance of its operator class, ascending, with a `LIMIT`. This package's `<field>_nearest` and `cosineDistance` use cosine distance, so their index is `vector_cosine_ops`. To use the index, order by `cosineDistance` ascending, not by `cosineSimilarity` descending: `cosineSimilarity` is `1 - cosineDistance`, and Postgres reads the whole table to order by it.

| Operator class | Distance | Operator | `hnsw` | `ivfflat` |
| --- | --- | --- | --- | --- |
| `vector_cosine_ops` | cosine | `<=>` | yes | yes |
| `vector_l2_ops` | Euclidean | `<->` | yes | yes |
| `vector_ip_ops` | negative inner product | `<#>` | yes | yes |
| `vector_l1_ops` | taxicab | `<+>` | yes | no |

On a small table Postgres may still choose to read the whole table, because that is cheaper.

### What to know about this form

- **Use `name:`, not `map:`.** The stored name is the `name:` with a hash of the index definition added, such as `item_embedding_cosine_cf62a0a1`. With `map:`, the schema check after the migration fails and the migration rolls back: Postgres stores the operator class on a plain column, and Prisma reads the index back without it, so it never matches the expression.
- **The expression names the database column, quoted.** Write `"embedding"`, the column's name in the database (after `@map`), not the field's name. Renaming the column means editing the expression by hand. In TypeScript you can avoid that: an expression rendered from the field follows the column's name (see below).
- **`db verify` does not compare the expression of an index declared with `name:`.** The hash at the end of its name covers the expression, so a change in the contract, other than to the amount of whitespace, gives a new name and a rebuild. A change made by hand to the expression in the database is not detected. The index's type and options are still compared.
- **An index over the field list does not work.** `@@index([embedding], type: "hnsw")` passes the contract build, but the migration fails with `MIGRATION.EXECUTION_FAILED`, because pgvector has no default operator class for `hnsw`. For `ivfflat` the default is `vector_l2_ops`, which serves only Euclidean distance.
- **This is the current form.** A way to give an index column its own operator class is planned, and will come with upgrade instructions from this form.

In TypeScript, an expression can be rendered from the fields it covers, so it always names the right column, here `item_embedding` if the field is mapped to it:

```typescript
constraints.index({
  expression: {
    fields: [cols.embedding],
    render: ([column]) => `"${column?.name}" vector_l2_ops`,
  },
  type: 'ivfflat',
  options: { lists: 100 },
  name: 'item_embedding_l2',
})
```

For `lists`, pgvector suggests the number of rows divided by 1000, up to a million rows. The small values in these examples suit only a test table.

### Adopting an existing index

`prisma contract infer` writes an existing HNSW or IVFFlat index without its operator class:

```prisma
@@index([embedding], map: "item_embedding_cosine_cfc363e6", type: "hnsw", options: { m: "16" })
```

That contract matches the database it was read from, and migrations plan nothing for it. But it cannot rebuild the index on a new database: an `hnsw` index fails to create, and an `ivfflat` index is created with `vector_l2_ops`. Replace the line with the expression form, with the operator class the index uses. What happens next depends on who created the index:

- **Prisma created it.** Its name ends in an 8-character hash, `cfc363e6` above. Write the expression form with the name before the hash as `name:`, and the same type and options:

  ```prisma
  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { m: "16" }, name: "item_embedding_cosine")
  ```

  That gives the same name, so nothing is rebuilt and the next plan is empty.
- **It was created by hand**, with a name that has no such hash. The new index gets a new name. `db update` compares the contract with the database, so it drops the old index and creates the new one, once. `prisma migration plan` compares two contracts and does not read the database, so its migration drops the old index only if the contract it starts from records that index, as the inferred contract does. `db init` only adds. Where the old index is left in place, drop it yourself.

## Types

### Codec Types

The extension provides:

- `CodecTypes` mapping the `pg/vector@1` type ID to `number[]` (runtime representation)
- `Vector<N>` type for dimensioned vector typing in emitted `contract.d.ts` and schema result types when the contract includes dimension metadata

```typescript
import type { CodecTypes, Vector } from '@internal/extension-pgvector/codec-types';

// CodecTypes['pg/vector@1']['output'] = number[]
// Vector<1536> is a branded number[] type used for dimensioned typing
```

### Operation Types

The extension provides an `OperationTypes` export for vector operations:

```typescript
import type { OperationTypes } from '@internal/extension-pgvector/operation-types';

// OperationTypes['pg/vector@1']['cosineDistance'] = (rhs: number[] | vector) => number
// OperationTypes['pg/vector@1']['cosineSimilarity'] = (rhs: number[] | vector) => number
```

## Operations

### cosineDistance

Computes the cosine distance between two vectors.

**Signature**: `cosineDistance(rhs: number[] | vector): number`

**SQL**: Uses the pgvector `<=>` operator: `vector1 <=> vector2`

**Example**:
```typescript
const distance = tables.post.columns.embedding.cosineDistance(param('queryVector'));
```

### cosineSimilarity

Computes the cosine similarity between two vectors (1 minus cosine distance).

**Signature**: `cosineSimilarity(rhs: number[] | vector): number`

**SQL**: Uses the pgvector `<=>` operator: `1 - (vector1 <=> vector2)`

**Example**:
```typescript
const similarity = tables.post.columns.embedding.cosineSimilarity(param('queryVector'));
```

## Capabilities

The extension declares no capabilities. Its operations are available wherever the contract lists the extension. See [`docs/reference/capabilities.md`](../../../docs/reference/capabilities.md).

## References

- [pgvector documentation](https://github.com/pgvector/pgvector)
- [Prisma 8 Architecture Overview](../../../docs/Architecture%20Overview.md)
- [Extension Packs Guide](../../../docs/reference/Extension-Packs-Naming-and-Layout.md)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)

Pack refs (`@internal/extension-pgvector/pack`) are pure data objects generated from the hydrated manifest (`src/core/manifest.ts`), so TypeScript contract builders can enable the pgvector namespace in both emit and no-emit workflows without touching the filesystem.
