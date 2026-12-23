# @internal/extension-pgvector

PostgreSQL pgvector extension pack for Prisma 8, published as `@prisma/orm-extension-pgvector`. The sections from Installation to Operations are repeated in the published package's README (`packages/9-public/@prisma/orm-extension-pgvector/README.md`), and a test keeps the two equal: change both.

## Overview

This extension pack adds support for the `vector` data type, pgvector's distances and functions, and nearest-neighbour search, for PostgreSQL databases with the pgvector extension installed.

## Responsibilities

- **Vector Codec**: Provides codec for `pg/vector@1` mapping to `number[]` at runtime, and a `Vector<N>` type for dimensioned typing in `contract.d.ts`
- **Vector Operations**: Registers pgvector's distances and functions on `vector` fields, and `avg` and `sum` over them (see [Operations](#operations))
- **Collection Methods**: Contributes `<field>_nearest(vector, maxDistanceOrOptions?)` to the ORM client for each vector field
- **Index Types**: Registers `hnsw` and `ivfflat`, written as expression indexes with an operator class (see [Indexes](#indexes))
- **CLI Integration**: Provides extension descriptor for `prisma.config.ts` configuration
- **Runtime Extension**: Registers codecs and operations at runtime for vector column operations
- **Pack Ref Export**: Ships a pure `/pack` entrypoint for TypeScript contract authoring without runtime filesystem access
## Installation

```bash
pnpm add @prisma/orm-extension-pgvector
```

## Database Setup

The package brings the `vector` type; it does not declare or create the `vector` PostgreSQL extension. Your contract declares it, for example `extension vector {}`.

The database needs pgvector 0.7.0 or later: `l1Distance` (`<+>`), half precision (`halfvec`) and `binaryQuantize` arrived in 0.7.0.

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

Add the control descriptor to `extensions` in `prisma.config.ts`:

```typescript
import { definePrismaConfig } from 'prisma/config';
import pgvector from '@prisma/orm-extension-pgvector/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [pgvector],
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

Register the runtime extension when you create the client. Without it the client has no `<field>_nearest` methods and no vector operations:

```typescript
import postgres from '@prisma/orm-postgres/runtime';
import pgvector from '@prisma/orm-extension-pgvector/runtime';

const db = postgres({ contract, url, extensions: [pgvector] });
```

So `control` goes in `prisma.config.ts`, `runtime` in the client, and `pack` in a TypeScript contract. Only the generated `contract.d.ts` imports `codec-types` and `operation-types`.

## Usage

### Contract Definition

In a Prisma schema, a vector field is `pgvector.Vector(n)`, with `n` its dimension:

```prisma
extension vector {}

model Item {
  id        Int                @id
  embedding pgvector.Vector(3)
  @@map("item")
}
```

`pgvector.Vector(length: 3)` is the same. `pgvector.Vector` with no dimension is the PostgreSQL type `vector`, which holds vectors of different lengths.

In a TypeScript contract, register the pack in `extensions`:

```typescript
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';
import pgvector from '@prisma/orm-extension-pgvector/pack';

export const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pgvector },
  },
  ({ field, model, type }) => ({
    entities: [extension('vector')],
    models: {
      Item: model('Item', {
        fields: {
          id: field.column(type.Int()).id(),
          embedding: field.column(type.pgvector.Vector(3)),
        },
      }).sql({ table: 'item' }),
    },
  }),
);
```

A `vector(n)` field reads as `Vector<n>`, a `number[]` typed with its length; a `vector()` field reads as `number[]`. The codec checks that a `vector(n)` value has exactly n finite numbers and a `vector()` value 1 to 16,000. PostgreSQL's distance operators require two vectors of equal length.

### Query Usage

Each operation is a method of a vector field in the ORM client, and a function of `fns`. In the query builder `fns` is the second argument of a callback, `(f, fns) => …`; in an ORM `where` or `orderBy` callback it is a property of the second argument, `(p, { fns }) => …`. [Operations](#operations) lists them.

In the query builder:

```typescript
const plan = db.sql.public.item
  .select('id')
  .select('distance', (f, fns) => fns.l2Distance(f.embedding, queryVector))
  .orderBy((f, fns) => fns.l2Distance(f.embedding, queryVector), { direction: 'asc' })
  .limit(10)
  .build();
const rows = await db.query(plan);
```

In the ORM client:

```typescript
await db.orm.public.Item.orderBy((p) => p.embedding.l2Distance(queryVector).asc()).select('id').all();
await db.orm.public.Item.where((p) => p.embedding.vectorNorm().gt(1)).select('id').all();
```

In the ORM client the result of a field method offers only comparisons and ordering (`lt`, `gt`, `asc`, `desc` and the rest). To pass one operation's result to another, use the `fns` the callback receives, and compare with `fns.lt` and the other comparisons of `fns`:

```typescript
await db.orm.public.Item.where((p, { fns }) => fns.lt(fns.l2Distance(fns.l2Normalize(p.embedding), queryVector), 1)).select('id').all();
```

To select an operation's value, use the query builder.

### Nearest-neighbour search in the ORM

The runtime extension contributes a collection method for each vector field of a model, named `<field>_nearest`. It orders the rows by distance to the vector, nearest first. The distance is cosine distance unless the options name another:

```typescript
const db = postgres({ contract, extensions: [pgvector] });

await db.orm.public.Item.using.embedding_nearest(queryVector, 0.5).limit(10).all();
await db.orm.public.Item.using.embedding_nearest(queryVector, { distance: 'l2', maxDistance: 2 }).all();
await db.orm.public.Item.using.embedding_nearest(queryVector, { distance: 'l1', precision: 'half' }).all();
```

The second argument is a maximum distance, or an object with these options:

| Option | Values | Meaning |
| --- | --- | --- |
| `distance` | `'cosine'` (the default), `'l2'`, `'innerProduct'`, `'l1'` | The distance to order by. `'innerProduct'` orders by pgvector's negative inner product (`<#>`), so the largest inner product comes first. |
| `maxDistance` | a number | Return only the rows whose distance is less than this. For `'innerProduct'` the distance is the negative inner product, so `maxDistance: -0.8` keeps the rows whose inner product is greater than 0.8. |
| `precision` | `'half'` | Compare at half precision, which lets Postgres use a matching `halfvec` index when there is one (see [Half precision](#half-precision)). |

- With `maxDistance`, only the rows within that distance are returned. Without it the method only orders. Rows whose vector is null come back last, but only when Postgres does not use a vector index: pgvector does not index null vectors, so a search through the index leaves those rows out. To get the same rows either way, filter them out: `where((p) => p.embedding.isNotNull())`. A `maxDistance` passed as `undefined`, as the second argument or in the options, throws `ORM.ARGUMENT_INVALID` with `problem: 'undefined-argument'`, so a missing limit is not dropped silently: pass it only when there is one. A `distance` or `precision` the method does not know, or a `maxDistance` that is `NaN`, not a number, or negative for any distance but `'innerProduct'`, throws the same code with `problem: 'option-invalid'`.
- The method declares no filter, because it filters only when `maxDistance` is given, so `updateAll` and `deleteAll` do not compile directly after it.
- The vector parameter is typed `Vector<N>` with the field's length. A `Vector<N>` of another length is a compile error; the length of a plain `number[]` is checked when the value is encoded.
- The query binds the vector once, for both the order and the filter.

#### Nearest within a filter

A `where` on another column, such as a tenant, can leave you with fewer rows than the `limit`, or none. When PostgreSQL uses an HNSW index, the index returns the nearest rows of the whole table, 40 by default (`hnsw.ef_search`), and the `where` is applied to those. pgvector 0.8.0 added the setting `hnsw.iterative_scan`, which makes the index search further until the limit is filled. Set it in the same transaction as the search, with `SET LOCAL` so it ends with the transaction. Here `Item` also has a `tenantId` field:

```typescript
const items = await db.transaction(async (tx) => {
  await tx.execute(tx.raw.sql`SET LOCAL hnsw.iterative_scan = strict_order`.affectedCount().build());
  return tx.orm.public.Item.where((p) => p.tenantId.eq(tenantId))
    .using.embedding_nearest(queryVector)
    .select('id')
    .limit(5)
    .all();
});
```

`strict_order` keeps the rows in exact order of distance; `relaxed_order` is faster and can return them slightly out of order. The search stops after `hnsw.max_scan_tuples` rows, 20,000 by default, so a small tenant in a large table can still get too few. Then raise `hnsw.max_scan_tuples` in the same transaction, or add an ordinary index on the filter column (`@@index([tenantId])`): PostgreSQL can then read only that tenant's rows and sort them by exact distance, which suits a small tenant. An IVFFlat index has `ivfflat.iterative_scan`, with `relaxed_order` only. `SELECT extversion FROM pg_extension WHERE extname = 'vector'` shows the version your database has. Before 0.8.0 the setting does not exist: PostgreSQL ignores it with a warning, or fails the transaction with `invalid configuration parameter name`, depending on whether the connection has already used pgvector.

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

Postgres uses the index only for a query that orders by the distance of its operator class, ascending, with a `LIMIT`. Each distance of this package, and each `distance` of `<field>_nearest`, has its operator class:

| Operation | `_nearest` distance | Operator | Operator class | Half-precision operator class | `hnsw` | `ivfflat` |
| --- | --- | --- | --- | --- | --- | --- |
| `cosineDistance`, `cosineSimilarity` | `'cosine'` | `<=>` | `vector_cosine_ops` | `halfvec_cosine_ops` | yes | yes |
| `l2Distance` | `'l2'` | `<->` | `vector_l2_ops` | `halfvec_l2_ops` | yes | yes |
| `negativeInnerProduct`, `innerProduct` | `'innerProduct'` | `<#>` | `vector_ip_ops` | `halfvec_ip_ops` | yes | yes |
| `l1Distance` | `'l1'` | `<+>` | `vector_l1_ops` | `halfvec_l1_ops` | yes | no |

An index serves an ascending order of the operator's value. `cosineSimilarity` and `innerProduct` order the other way, so order by `cosineDistance` ascending or `negativeInnerProduct` ascending when you want the index; `<field>_nearest` does that for you.

On a small table Postgres may still choose to read the whole table, because that is cheaper.

### Half precision

A `halfvec` index stores each dimension in 2 bytes instead of 4, so it is half the size, and it can index up to 4,000 dimensions where a `vector` index stops at 2,000. Declare it on the column cast to `halfvec` with the column's dimension:

```prisma
@@index(expression: sql`("embedding"::halfvec(3)) halfvec_cosine_ops`, type: "hnsw", name: "item_half_cosine")
```

Then query with `{ precision: 'half' }`, on a distance or on `<field>_nearest`. It casts both vectors to `halfvec(n)`, with `n` the column's dimension, which is the expression the index covers:

```typescript
fns.cosineDistance(f.embedding, queryVector, { precision: 'half' })
// (("item"."embedding")::halfvec(3) <=> ($1::vector)::halfvec(3))
```

The column keeps full precision; only the comparison is rounded. The dimension comes from the first vector, and `l2Normalize` keeps its vector's dimension. The cast has no dimension, and so no index of this form covers it, when the first vector is a column declared as `vector()`, the result of `subvector`, whose length depends on the data, or a plain array. So write the column first: `fns.cosineDistance(f.embedding, queryVector, { precision: 'half' })`.

### What to know about this form

- **Use `name:`, not `map:`.** The stored name is the `name:` with a hash of the index definition added, such as `item_embedding_cosine_cf62a0a1`. With `map:`, the schema check after the migration fails and the migration rolls back: Postgres stores the operator class on a plain column, and Prisma reads the index back without it, so it never matches the expression.
- **The expression names the database column, quoted.** Write `"embedding"`, the column's name in the database (after `@map`), not the field's name. Renaming the column means editing the expression by hand. In TypeScript you can avoid that: an expression rendered from the field follows the column's name (see below).
- **`db verify` does not compare the expression of an index declared with `name:`.** The hash at the end of its name covers the expression, so a change in the contract, other than to the amount of whitespace, gives a new name and a rebuild. A change made by hand to the expression in the database is not detected. The index's type and options are still compared.
- **An index over the field list does not work.** `@@index([embedding], type: "hnsw")` passes the contract build, but the migration fails with `MIGRATION.EXECUTION_FAILED`, because pgvector has no default operator class for `hnsw`. For `ivfflat` the default is `vector_l2_ops`, which serves only Euclidean distance.
- **This is the current form.** A way to give an index column its own operator class is planned, and will come with upgrade instructions from this form. The index gets a new name in that form, so moving to it rebuilds the index once more.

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

That contract matches the database it was read from, and migrations plan nothing for it. But it cannot rebuild the index on a new database: an `hnsw` index fails to create, and an `ivfflat` index is created with `vector_l2_ops`. Replace the line with the expression form, with the operator class the index uses. The database shows it: `SELECT indexdef FROM pg_indexes WHERE indexname = 'item_embedding_cosine_cfc363e6'` prints `... USING hnsw (embedding vector_cosine_ops) WITH (m='16')`. An `ivfflat` index printed with no operator class uses `vector_l2_ops`.

Change the line before you run `db sign` on the inferred contract, whoever created the index. If you sign first and have no migrations yet, the first `migration plan` also writes a baseline migration that creates the index as it was inferred, and for `hnsw` that migration fails on a new database.

What happens next depends on who created the index:

- **Prisma created it.** Its name ends in an 8-character hash, `cfc363e6` above. Write the expression form with the name before the hash as `name:`, and the same type and options:

  ```prisma
  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { m: "16" }, name: "item_embedding_cosine")
  ```

  That gives the same name, so nothing is rebuilt and `db update` plans nothing. Run `contract emit` and `db sign`.
- **It was created by hand**, with a name that has no such hash. The new index gets a new name, so it has to be built, and the old one dropped. With no migrations yet, do one of these; both also set the `db` ref, so the baseline that `migration plan` writes afterwards has the expression form:

  - **On a database whose migration history need not be kept**, such as a development database, run `db update --dry-run`, which lists the drop and the creation, then `db update`. It drops the old index, builds the new one while blocking writes to the table, and signs the database. With `--db`, or in CI, it sets the `db` ref only if you add `--advance-ref db`.
  - **In production, or on a large table**, change the index yourself, without blocking writes, and then sign. The dry run above, on any copy of the database, shows the new index's name:

    ```sql
    CREATE INDEX CONCURRENTLY "item_embedding_cosine_cfc363e6" ON "item" USING hnsw ("embedding" vector_cosine_ops) WITH (m = '16');
    DROP INDEX CONCURRENTLY "item_embedding_idx";
    ```

    `db sign` changes no tables. It refuses while the new index is missing.

  With migrations, `prisma migration plan` compares two contracts and does not read the database, so its migration drops the old index only if the contract it starts from records that index. Where the old index is left in place, drop it yourself. If you create the new index first with `CREATE INDEX CONCURRENTLY`, the migration does not build it again.

  Building an HNSW index on a large table can take minutes to hours and much memory (`maintenance_work_mem`).

## Prisma 7 projects

A Prisma 7 schema writes the column as `Unsupported("vector(1536)")` and lists the extension (`extensions = [vector]`). Read through `prisma7Schema(...)`, it declares the extension and keeps the column and its rows, but gives the model no field for the column, so queries cannot use it. If the column is required and has no default, the ORM also cannot insert into the table.

Prisma 7 cannot declare an HNSW or IVFFlat index, so yours was created with raw SQL and is not in that contract. While `contract` is `prisma7Schema(...)`:

- **`db update` drops the index**, without asking, because the contract does not have it. `db update --dry-run` lists the drop. Do not run `db update` on this contract if you need the index.
- `migration plan` compares contracts, so it leaves the index alone.
- `db verify` passes. `db verify --strict` reports the index.

The [Prisma ORM 7 to 8 guide](https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql) covers the whole upgrade. Follow it until Prisma 8 owns the migrations: every database is signed with the Prisma 7 contract, and `migration plan` has written a baseline from it. To use the column, then move the contract to Prisma 8's own schema. The usual command for that, `contract print`, refuses this contract with `CONTRACT.PRINT_UNSUPPORTED`, because the column has no field. Use `contract infer`:

1. Add `@prisma/orm-extension-pgvector/control` to `extensions` in `prisma.config.ts` and point `contract` at the new file, here `src/prisma/contract.prisma`.
2. Run `prisma contract infer --output src/prisma/contract.prisma`. It uses `db.connection` from the config, or `--db`. If the file already exists, a run that cannot ask needs `--confirm src/prisma/contract.prisma`. The command writes the column as `pgvector.Vector(1536)`, and the index with its name but without its operator class. It reads only the database, so copy what only the Prisma 7 schema holds, such as `cuid()` defaults, by hand. Do not run `db sign`: the migration in step 5 signs each database.
3. Replace the index line with the expression form, as [Adopting an existing index](#adopting-an-existing-index) describes, and run `contract emit`.
4. Run `migration plan --name typed-embedding`. Today it stops and asks to convert the vector column, although its type stays the same. Run it again with the `--delete` flag it prints. Despite its name, the flag keeps the column and its values, and `db migrate` skips the conversion, because the column already has the type. Check that the plan converts no other column.
5. Run `db migrate` on each database, production included. It creates the new index, which blocks writes to the table until it is built. On a busy table, first run `CREATE INDEX CONCURRENTLY` yourself under the name the plan shows; the migration then does not build it.
6. Drop the old index on each database: `DROP INDEX CONCURRENTLY "Document_embedding_idx"`, with your index's name. No contract has recorded it, so the migration leaves it.

If you signed the inferred contract too early, point `contract` back at `prisma7Schema(...)`, run `contract emit` and `db sign`, and continue from step 3 with `contract` at the new file.

If no database has a history to keep, `db update` can replace steps 4 to 6, as [Adopting an existing index](#adopting-an-existing-index) describes. Do that only before `migration plan` has written a baseline. Do not use it when production is signed with the Prisma 7 contract: `db migrate` then refuses production with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.

## Types

### Codec Types

The extension provides:

- `CodecTypes` mapping the `pg/vector@1` type ID to `number[]` (runtime representation)
- `Vector<N>` type for dimensioned vector typing in emitted `contract.d.ts` and schema result types when the contract includes dimension metadata

```typescript
import type { CodecTypes, Vector } from '@prisma/orm-extension-pgvector/codec-types';

// CodecTypes['pg/vector@1']['output'] = number[]
// Vector<1536> is a branded number[] type used for dimensioned typing
```

### Operation Types

The `/operation-types` entry exports `QueryOperationTypes`, which emitted contracts name, and `VectorDistanceOptions`, the options of a distance. The `/runtime` entry exports `NearestOptions`, the options of `<field>_nearest`, and `NearestDistance`, the distances it accepts, for code that builds those options.

## Operations

Every operation is a method of a vector field (`p.embedding.l2Distance(v)`) and a function of `fns` (`fns.l2Distance(f.embedding, v)`). In the examples `v` is a vector of the field's length.

### Distances

Each returns a `number` and takes `{ precision: 'half' }` as an optional last argument (see [Half precision](#half-precision)).

| Operation | SQL | Meaning | ORM client |
| --- | --- | --- | --- |
| `cosineDistance(v)` | `a <=> b` | Cosine distance, from 0 to 2. | `orderBy((p) => p.embedding.cosineDistance(v).asc())` |
| `cosineSimilarity(v)` | `1 - (a <=> b)` | Cosine similarity, from -1 to 1. | `orderBy((p) => p.embedding.cosineSimilarity(v).desc())` |
| `l2Distance(v)` | `a <-> b` | Euclidean distance. | `orderBy((p) => p.embedding.l2Distance(v).asc())` |
| `negativeInnerProduct(v)` | `a <#> b` | The inner product, negated: the value pgvector orders by and indexes. | `orderBy((p) => p.embedding.negativeInnerProduct(v).asc())` |
| `innerProduct(v)` | `(a <#> b) * -1` | The inner product. | `orderBy((p) => p.embedding.innerProduct(v).desc())` |
| `l1Distance(v)` | `a <+> b` | Taxicab distance. | `orderBy((p) => p.embedding.l1Distance(v).asc())` |

At half precision:

```typescript
await db.orm.public.Item.orderBy((p) => p.embedding.innerProduct(queryVector, { precision: 'half' }).desc()).select('id').all();
```

### Functions

| Operation | SQL | Returns | ORM client |
| --- | --- | --- | --- |
| `vectorDims()` | `vector_dims(a)` | The number of dimensions, a `number`. | `where((p) => p.embedding.vectorDims().eq(3))` |
| `vectorNorm()` | `vector_norm(a)` | The Euclidean length, a `number`. | `where((p) => p.embedding.vectorNorm().gt(1))` |
| `l2Normalize()` | `l2_normalize(a)` | The vector scaled to length 1, a `number[]`. | `where((p, { fns }) => fns.lt(fns.l2Distance(fns.l2Normalize(p.embedding), v), 1))` |
| `subvector(start, count)` | `subvector(a, start, count)` | `count` dimensions from position `start`, counting from 1, or fewer when the range runs past the end, a `number[]`. | `orderBy((p, { fns }) => fns.l2Distance(fns.subvector(p.embedding, 1, 2), [1, 0]).asc())` |
| `binaryQuantize()` | `binary_quantize(a)` | One bit per dimension, 1 where it is positive, as a string of `0` and `1`. | `where((p) => p.embedding.binaryQuantize().eq('110'))` |

In the query builder:

```typescript
const plan = db.sql.public.item
  .select('dims', (f, fns) => fns.vectorDims(f.embedding))
  .select('normalized', (f, fns) => fns.l2Normalize(f.embedding))
  .select('tail', (f, fns) => fns.subvector(f.embedding, 2, 2))
  .select('bits', (f, fns) => fns.binaryQuantize(f.embedding))
  .build();
```

### Aggregates

`avg` and `sum` over a vector field are the element-wise mean and sum, a `number[]`, or `null` over no rows:

```typescript
await db.orm.public.Item.aggregate((aggregate) => ({
  mean: aggregate.avg('embedding'),
  total: aggregate.sum('embedding'),
}));
```

In the query builder they are `fns.avg(f.embedding)` and `fns.sum(f.embedding)`.

### Not covered

- `halfvec`, `sparsevec` and `bit` columns, and Hamming and Jaccard distances on `bit`. A distance has one name on one column type, so these need a change to how packages declare operations.
- Session settings such as `hnsw.ef_search`, `hnsw.iterative_scan` and `ivfflat.probes`. Set them with raw SQL in a transaction, as [Nearest within a filter](#nearest-within-a-filter) does.

## Capabilities

The extension declares no capabilities. Its operations are available wherever the contract lists the extension. See [`docs/reference/capabilities.md`](../../../docs/reference/capabilities.md).

## References

- [pgvector documentation](https://github.com/pgvector/pgvector)
- [Prisma 8 Architecture Overview](../../../docs/Architecture%20Overview.md)
- [Extension Packs Guide](../../../docs/reference/Extension-Packs-Naming-and-Layout.md)
- [ADR 312 — A Postgres extension is a contract entity](../../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)

## Contributing

The `vector(N?)` factory is registered through the unified `CodecDescriptor<{ length?: number }>` shape — `paramsSchema` validates the dimension at the contract boundary when specified, and the curried `factory` materializes the runtime codec at context construction. A `vector(N)` column's TypeScript type, `Vector<N>`, comes from the `ParameterizedOutputTypesForTypeParams` type function the `codec-types` entry exports; both `defineContract` and the emitted `contract.d.ts` apply it. See [ADR 208 — Higher-order codecs for parameterized types](../../../docs/architecture%20docs/adrs/ADR%20208%20-%20Higher-order%20codecs%20for%20parameterized%20types.md) for the descriptor model.

Pack refs (`@internal/extension-pgvector/pack`) are pure data objects generated from the hydrated manifest (`src/core/manifest.ts`), so TypeScript contract builders can enable the pgvector namespace in both emit and no-emit workflows without touching the filesystem.
