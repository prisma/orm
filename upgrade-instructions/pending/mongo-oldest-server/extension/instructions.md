---
changes:
  - id: mongo-schema-ir-database-version
    summary: |
      `db sign` and `db verify` refuse a `MongoSchemaIR` from `@prisma/orm-family-mongo/schema-ir` that has no `databaseVersionText`. Code that reads a schema from a database, or makes one from another, must pass it to the constructor.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bnew\s+(?:\w+\.)?MongoSchemaIR\b'
  - id: mongo-runner-dependencies-read-database-version
    summary: |
      `MongoRunnerDependencies` from `@prisma/orm-family-mongo/family/control-adapter` has a new required method, `readDatabaseVersionText`. A control adapter of your own must provide it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bMongoRunnerDependencies\b'
        - '\bcreateRunnerDependencies\b'
---

## `mongo-schema-ir-database-version`

Skip a schema built from a contract, `{ fromDatabase: false }`. Otherwise pass the version the server reports, or the one of the schema you start from:

```ts
const { version } = await db.command({ buildInfo: 1 });
new MongoSchemaIR(collections, { fromDatabase: true, databaseVersionText: version });

new MongoSchemaIR(otherCollections, {
  fromDatabase: schema.fromDatabase,
  databaseVersionText: schema.databaseVersionText,
});
```

## `mongo-runner-dependencies-read-database-version`

Skip this if you use the control adapter of `@prisma/orm-target-mongo`. Otherwise add the method to what `createRunnerDependencies` returns. It gives `undefined` when the server refuses the command (codes 13 and 59) or answers without a version, and lets every other error through:

```ts
import { MongoServerError } from 'mongodb';

readDatabaseVersionText: async () => {
  try {
    const { version } = await db.command({ buildInfo: 1 });
    return typeof version === 'string' ? version : undefined;
  } catch (error) {
    if (error instanceof MongoServerError && (error.code === 13 || error.code === 59)) {
      return undefined;
    }
    throw error;
  }
},
```
