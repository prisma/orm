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
| `The database column is "pdb.vector(8)", which no data type in the configured stack declares.` | The contract declares the column as another extension's type, such as pgvector's. Use the type of the extension that owns the column's schema, or the raw type ``Raw(sql`pdb.vector(8)`)``. If the named schema is the one your extension is installed in, such as `extensions.vector(8)`, the contract is right: add that schema to the connection's `search_path`. |

Then run `prisma contract emit`. If Prisma's migrations own the database, plan a migration with `prisma migration plan`. The column itself does not change.
