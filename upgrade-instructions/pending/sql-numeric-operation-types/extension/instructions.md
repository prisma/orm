---
changes:
  - id: types-module-exports-family-operation-types
    summary: |
      A contract emitted for a SQL database now imports `SqlFamilyQueryOperationTypes` from the module its config names in `contract.typesModule`. A package that has its own types module must export that type from it, or the contracts emitted against it do not compile.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?![\s\S]*SqlFamilyQueryOperationTypes)[\s\S]*export\s+type\s*\{[^}]*(?<![\w$])ContractWithTypeMaps(?![\w$])'
        - '(?<![\s\S])(?![\s\S]*SqlFamilyQueryOperationTypes)[\s\S]*export\s+type\s+\*\s+from\s+[\x27"](?:@prisma/orm-family-sql/contract/types|@internal/sql-contract/types)[\x27"]'
---

# A types module exports the SQL family's operation types

## `types-module-exports-family-operation-types`

A package has its own types module when a config it publishes or uses sets `contract.typesModule` to a module of the package, such as its `contract-types` entry. In that module, add the line below. If the package does not list `@prisma/orm-family-sql` as a dependency or peer dependency, add it.

```ts
export type { SqlFamilyQueryOperationTypes } from '@prisma/orm-family-sql/relational-core/query-operations';
```

A target package built on `@prisma/orm-target-sqlite` or `@prisma/orm-target-mysql`, which includes one built on MariaDB, must also export that target's operation types from its types module, because its contracts now import `SqliteTargetQueryOps` or `MysqlTargetQueryOps` from it. Add the line for the target it builds on:

```ts
export type * from '@prisma/orm-target-sqlite/target/operation-types'; // built on SQLite
export type * from '@prisma/orm-target-mysql/target/operation-types'; // built on MySQL or MariaDB
```

Then run `prisma contract emit` for the package's own contracts. Each regenerated `contract.d.ts` imports the type from that module and starts `QueryOperationTypes` with `SqlFamilyQueryOperationTypes<CodecTypes>`. Then publish a release with these exports, so that applications that use the package can re-emit their contracts.
