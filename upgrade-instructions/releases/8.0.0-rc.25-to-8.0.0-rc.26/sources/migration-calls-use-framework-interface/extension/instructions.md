---
changes:
  - id: extension-migration-calls-use-framework-interface
    summary: |
      The MongoDB, MySQL and SQLite targets no longer publish a union of their own migration calls: `OpFactoryCall` from `@prisma/orm-target-mongo/target` and `/target/control`, `MysqlOpFactoryCall` and `SqliteOpFactoryCall` are gone, so a later 8.x release can add a migration factory. The published entry points use the framework's `OpFactoryCall` interface from `@prisma/orm-framework/components/control`, whose `factoryName` is any string: MongoDB's `planCalls()` result and `PlannerProducedMongoMigration` hold such calls, `renderOps()` and `renderCallsToTypeScript()` take them (`renderOps()` returns MongoDB operations), and SQLite's `RenameColumnCall.companions` and `RenameTableCall.companions` hold them. What to do:

      - Import the framework's `OpFactoryCall` in place of the removed names.
      - Where code reads a call's own properties, such as a MongoDB `CreateIndexCall`'s `collection`, narrow with `instanceof` the call class the target exports, and give a call of another class a default branch, as the example below shows.
      - A SQLite rename call's `indexReplacements` still gives each drop and create as its own class.
      - MongoDB's `planCalls()` no longer takes `statementCalls`.
      - MongoDB's `renderOps()` lowers a call that is not one of the MongoDB target's, such as an extension's, through its own `toOp()`, and refuses an operation that is not a MongoDB one with `MIGRATION.INVALID_OPERATION_ENTRY`. Give it calls whose operations are MongoDB operations.

      Migration files do not change: they call the migration factories, which are unchanged.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:MysqlOpFactoryCall|SqliteOpFactoryCall|planCalls|renderCallsToTypeScript|PlannerProducedMongoMigration|companions|statementCalls)\b'
        - 'import\s+(?:type\s+)?\{[^}]*\bOpFactoryCall\b[^}]*\}\s*from\s*[''"]@prisma/orm-target-mongo'
        - 'import\s+(?:type\s+)?\{[^}]*\brenderOps\b[^}]*\}\s*from\s*[''"]@prisma/orm-target-mongo'
        - 'import\s+(?:type\s+)?\*\s+as\s+\w+\s+from\s*[''"]@prisma/orm-target-mongo'
---

A call from MongoDB's `planCalls()` is the framework's `OpFactoryCall`. To read the properties of one kind of call, narrow it with the class the target exports:

```ts
import type { OpFactoryCall } from '@prisma/orm-framework/components/control';
import { CreateIndexCall } from '@prisma/orm-target-mongo/target/control';

function collectionOf(call: OpFactoryCall): string | undefined {
  if (call instanceof CreateIndexCall) return call.collection;
  return undefined;
}
```
