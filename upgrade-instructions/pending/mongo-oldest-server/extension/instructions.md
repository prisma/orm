---
changes:
  - id: mongo-schema-ir-database-version
    summary: |
      `new MongoSchemaIR(collections, { fromDatabase: true })` from `@prisma/orm-family-mongo/schema-ir` also needs `databaseVersionText`, the server's version text or `undefined`. To derive a schema from another, use `schema.withCollections(collections)`, which keeps where the schema came from.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bnew\s+MongoSchemaIR\b'
  - id: mongo-runner-dependencies-read-database-version
    summary: |
      `MongoRunnerDependencies` from `@prisma/orm-family-mongo/family/control-adapter` has a new required method, `readDatabaseVersionText`. The runner refuses a server older than MongoDB 7.0, or one that does not give its version, so a control adapter of your own must provide it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bMongoRunnerDependencies\b'
        - '\bcreateRunnerDependencies\b'
---

## `mongo-schema-ir-database-version`

A schema built from a contract stays as it is, `{ fromDatabase: false }`. A schema read from a database carries the version the server reports:

```ts
// Before
new MongoSchemaIR(collections, { fromDatabase: true });

// After
const { version } = await db.command({ buildInfo: 1 });
new MongoSchemaIR(collections, { fromDatabase: true, databaseVersionText: version });
```

`db sign` and `db verify` refuse a schema whose `databaseVersionText` is `undefined` or older than 7.0. Where code copies a schema with other collections, replace the constructor:

```ts
// Before
new MongoSchemaIR(collections, { fromDatabase: schema.fromDatabase });

// After
schema.withCollections(collections);
```

## `mongo-runner-dependencies-read-database-version`

Skip this if you use the control adapter of `@prisma/orm-target-mongo`. In an adapter of your own, or a test double, add the method to what `createRunnerDependencies` returns. Return `undefined` when the server refuses to give its version or answers without one, and let every other error through. This example treats a missing permission (code 13) and an unknown command (code 59) as refusals:

```ts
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
