---
changes:
  - id: re-emit-for-numeric-operations
    summary: |
      The SQL query builder's `fns` gains `add`, `subtract` and `multiply` on every SQL database, and `divide` and `integerDivide` on SQLite, MySQL and MariaDB. Postgres gains `divide` too, through types its contract already imports. Their types come from the contract's `QueryOperationTypes`, so run `prisma contract emit` to regenerate `contract.d.ts`. No application code changes.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - '(?<![\s\S])(?![\s\S]*SqlFamilyQueryOperationTypes)[\s\S]*export type QueryOperationTypes'
---

# Re-emit the contract for the numeric operations

## `re-emit-for-numeric-operations`

Run `prisma contract emit` for each contract. The regenerated `contract.d.ts` imports `SqlFamilyQueryOperationTypes` from the database package's `contract-types` entry, such as `@prisma/orm-postgres/contract-types`, and its `QueryOperationTypes` becomes `SqlFamilyQueryOperationTypes<CodecTypes>` intersected with the operation types of the target and of each extension. A SQLite contract also imports `SqliteTargetQueryOps` from the same entry, and a MySQL or MariaDB contract `MysqlTargetQueryOps`.

A `contract.d.ts` emitted before this release still compiles. Until it is re-emitted, `fns.add`, `fns.subtract` and `fns.multiply` are not in its types, and on SQLite, MySQL and MariaDB neither are `fns.divide` and `fns.integerDivide`. The detection also matches the `contract.d.ts` files under `migrations/snapshots/`. Leave those as they are: emitting does not rewrite them, and they do not need the new types.

If `contract.typesModule` in the project's config names a module of a package other than the database package, that package must export `SqlFamilyQueryOperationTypes` before the re-emitted contract compiles. Update it to a release that exports the type.
