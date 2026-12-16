---
changes:
  - id: same-named-types-told-apart-by-schema
    summary: |
      On PostgreSQL, `prisma db verify` and `prisma contract infer` tell apart two types that have one name in different schemas, such as pgvector's `vector` and ParadeDB's `pdb.vector`. A contract that declares a column as one of them no longer verifies against a column of the other. ``Raw(sql`pdb.vector(8)`)`` names the schema and matches the type in it.
---

# Two types of one name are told apart by schema

## `same-named-types-told-apart-by-schema`

Only a PostgreSQL database that has two types of one name in different schemas is affected, such as pgvector's `vector` in `public` and ParadeDB's `vector` in `pdb`. Run `prisma db verify` against it. If it passes, there is nothing to change.

| Finding on a column | What to do |
| --- | --- |
| `The column type is "vector(8)", but the database reports "pdb.vector(8)".` | Write the reported text in the raw type: ``Raw(sql`pdb.vector(8)`)``, or ``rawColumn(sql`pdb.vector(8)`)`` in TypeScript. |
| `The database column is "pdb.vector(8)", which no data type in the configured stack declares.` | The contract declares the column as another extension's type, such as pgvector's. Find which extension owns the schema the message names: `SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace`. Use that extension's type if its package provides one. If not, use ``Raw(sql`pdb.vector(8)`)``: values are then typed `unknown`, with no filters or ordering. If the extension the contract uses is itself in that schema, the contract is right, and `prisma db verify` reports separately that the extension is not found. |

Then run `prisma contract emit`. If Prisma's migrations own the database, run `prisma migration plan`. The plan has an `ALTER COLUMN ... TYPE` for the column, which applying it skips where the column already has that type.
