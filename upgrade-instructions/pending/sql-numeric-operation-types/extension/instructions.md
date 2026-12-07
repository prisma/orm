---
changes:
  - id: target-package-exports-operation-types
    summary: |
      The SQLite and MySQL targets now declare query operation types, so a contract emitted for them imports the target's `QueryOperationTypes` from the module its config names in `contract.typesModule`. A database package built on `@prisma/orm-target-sqlite`, `@prisma/orm-target-mysql` or `@prisma/orm-target-mariadb` must export those types from its types module, or the contracts emitted against it do not compile.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?![\s\S]*operation-types)(?=[\s\S]*(?:sqlite|mysql|mariadb))[\s\S]*export\s+type\s+\*\s+from\s+[\x27"](?:@prisma/orm-family-sql/contract/types|@internal/sql-contract/types)[\x27"]'
---

# A SQLite or MySQL types module exports the target's operation types

## `target-package-exports-operation-types`

A database package has its own types module when the `defineConfig` it publishes sets `contract.typesModule` to a module of the package, such as its `contract-types` entry. If the package is built on `@prisma/orm-target-sqlite`, `@prisma/orm-target-mysql` or `@prisma/orm-target-mariadb`, add the line for that target to the module, from the target package the package depends on:

```ts
export type * from '@prisma/orm-target-sqlite/target/operation-types'; // built on SQLite
export type * from '@prisma/orm-target-mysql/target/operation-types'; // built on MySQL
export type * from '@prisma/orm-target-mariadb/target/operation-types'; // built on MariaDB
```

Then run `prisma contract emit` for the package's own contracts. Each emitted `contract.d.ts` imports the target's `QueryOperationTypes` from that module, under the name `SqliteTargetQueryOps` or `MysqlTargetQueryOps`. Publish a release with the export, so that applications that use the package can emit their contracts again.

A package built on `@prisma/orm-target-postgres` needs nothing: its types module already exports the Postgres target's operation types, which its contracts import.
