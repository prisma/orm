---
changes:
  - id: raw-type-names-its-schema
    summary: |
      On PostgreSQL, a raw column's text that names a schema, such as ``Raw(sql`pdb.vector(8)`)``, matches the type in that schema. A text without a schema no longer matches a type of another schema when the name alone finds a different type on the connection.
    detection:
      glob: "**/*.{prisma,ts,tsx,mts,cts}"
      matches:
        - '(?<![\w$])(?:Raw|rawColumn)\(\s*sql`'
---

# A raw column can name its type's schema

## `raw-type-names-its-schema`

Only a database where two schemas each have a type of one name is affected, such as pgvector's `vector` and ParadeDB's `pdb.vector`. Run `prisma db verify`. Where a finding says that a raw column's type is `vector(8)` but the database reports `pdb.vector(8)`, write the reported text in the contract, ``Raw(sql`pdb.vector(8)`)`` or ``rawColumn(sql`pdb.vector(8)`)``, and run `prisma contract emit`. If Prisma's migrations own the database, then plan a migration. Other raw columns need no change.
