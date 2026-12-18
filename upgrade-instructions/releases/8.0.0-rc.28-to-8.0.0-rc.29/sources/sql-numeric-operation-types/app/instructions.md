---
changes:
  - id: re-emit-for-numeric-operations
    summary: |
      The SQL query builder's `fns` gains `add`, `subtract`, `multiply` and `divide` on every SQL database, and `integerDivide` on SQLite, MySQL and MariaDB. A Postgres contract has their types without being emitted again. A SQLite, MySQL or MariaDB contract gets them when its `contract.d.ts` is emitted again, so run `prisma contract emit` for it. No application code changes.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - 'export type QueryOperationTypes = Record<string, never>'
---

# Emit SQLite, MySQL and MariaDB contracts again for the numeric operations

## `re-emit-for-numeric-operations`

Run `prisma contract emit` for each SQLite, MySQL or MariaDB contract. The emitted `contract.d.ts` imports the target's `QueryOperationTypes` from the database package's `contract-types` entry, under the name `SqliteTargetQueryOps` for SQLite and `MysqlTargetQueryOps` for MySQL and MariaDB, and its `QueryOperationTypes` becomes `SqliteTargetQueryOps<CodecTypes>` or `MysqlTargetQueryOps<CodecTypes>` in place of `Record<string, never>`.

A `contract.d.ts` emitted before this release still compiles. Until it is emitted again, `fns.add`, `fns.subtract`, `fns.multiply`, `fns.divide` and `fns.integerDivide` are not in its types. A Postgres contract needs nothing: it imports the Postgres target's operation types, which now include the four operations Postgres has.

The detection also matches the `contract.d.ts` files under `migrations/snapshots/`. Leave those as they are: they do not need the new types, and emitting rewrites a snapshot only when it is the snapshot of the emitted contract and that contract's required capabilities or profile hash changed, which this change does not do.
