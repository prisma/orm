---
changes:
  - id: extension-migration-calls-use-framework-interface
    summary: |
      The MongoDB, MySQL and SQLite targets no longer publish a union of their own migration calls: `OpFactoryCall` from `@prisma/orm-target-mongo/target` and `/target/control`, `MysqlOpFactoryCall` and `SqliteOpFactoryCall` are gone, so a later 8.x release can add a migration factory. Every published entry point now takes and returns the framework's `OpFactoryCall` interface from `@prisma/orm-framework/components/control`, whose `factoryName` is any string: MongoDB's `planCalls()` result, `renderOps()`, `renderCallsToTypeScript()` and `PlannerProducedMongoMigration`, and SQLite's `RenameColumnCall.companions` and `RenameTableCall.companions`. Import that interface in place of the removed names. Where code reads a call's own properties, such as a MongoDB `CreateIndexCall`'s `collection`, narrow with `instanceof` the exported call class first, and give a call of another class a default branch. A SQLite rename call's `indexReplacements` still gives each drop and create as its own class. MongoDB's `planCalls()` no longer takes `statementCalls`. Migration files do not change: they call the migration factories, which are unchanged.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:MysqlOpFactoryCall|SqliteOpFactoryCall|planCalls|renderCallsToTypeScript|PlannerProducedMongoMigration|companions|statementCalls)\b'
        - '\bOpFactoryCall\b[^\n]*@prisma/orm-target-mongo'
---
