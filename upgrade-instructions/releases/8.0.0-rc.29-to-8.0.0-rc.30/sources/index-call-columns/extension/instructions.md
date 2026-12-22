---
changes:
  - id: index-call-columns
    summary: |
      The index columns of the MySQL and SQLite migration calls are `readonly IndexColumn[]` where they were `readonly string[]`: `CreateIndexCall.columns` from `@prisma/orm-target-mysql/target` and `@prisma/orm-target-sqlite/target`, and on SQLite the `columns` of each of `RecreateTableCall.indexes` and of `create` in each of `RenameColumnCall.indexReplacements` and `RenameTableCall.indexReplacements`. Code that reads them as strings has to read each column's name with `indexColumnName` from `@prisma/orm-family-sql/schema-ir/naming`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:CreateIndexCall|RecreateTableCall|RenameColumnCall|RenameTableCall)\b'
---

# The index columns of the MySQL and SQLite migration calls can carry an order

## `index-call-columns`

MySQL, MariaDB and SQLite now create an index column with `DESC` or `ASC`, so the calls that create an index carry each column as an `IndexColumn` from `@prisma/orm-family-sql/schema-ir/naming`: a bare string for a column without an order, or `{ name, direction }`.

These lists are `readonly IndexColumn[]` where they were `readonly string[]`:

- `columns` of `CreateIndexCall`, imported from `@prisma/orm-target-mysql/target` or `@prisma/orm-target-mysql/target/migration` on MySQL and MariaDB, and from `@prisma/orm-target-sqlite/target` or `@prisma/orm-target-sqlite/target/op-factory-call` on SQLite;
- on SQLite, `columns` of each entry of `RecreateTableCall`'s `indexes`, and `create.columns` of each entry of the `indexReplacements` of `RenameColumnCall` and `RenameTableCall`.

Search extension code and tests, outside `node_modules` and build output, for code that reads those lists.

- Where code treats each column as a string, read the name with `indexColumnName(column)`, imported from `@prisma/orm-family-sql/schema-ir/naming`. This covers `columns.join(...)`, `columns.includes(name)`, a `columns.map` callback that takes a string, and a comparison such as `columns[0] === 'id'`.
- Where code builds one of these calls, bare strings still work. A column may also be `{ name, direction: 'desc' }` or `{ name, direction: 'asc' }`. A column with `nulls` makes the constructor of `CreateIndexCall`, or of SQLite's `RecreateTableCall`, throw `CONTRACT.INDEX_INVALID`, because MySQL, MariaDB and SQLite cannot order nulls in an index.
- A migration file's `createIndex({ columns })`, on MySQL, MariaDB and SQLite, and its `recreateTable({ indexes })`, on SQLite, accept the same columns, so existing migration files keep working.
