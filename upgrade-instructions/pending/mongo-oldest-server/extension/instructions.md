---
changes:
  - id: mongo-schema-ir-database-version
    summary: |
      `new MongoSchemaIR(collections, { fromDatabase: true })` from `@prisma/orm-family-mongo/schema-ir` also needs `databaseVersionText`, the server's version text or `undefined`. To derive a schema from another, use `schema.withCollections(collections)`, which keeps where the schema came from.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bnew\s+(?:\w+\.)?MongoSchemaIR\b'
        - '^(?=[\s\S]*\bMongoSchemaIR\b)[\s\S]*\bfromDatabase\b'
  - id: mongo-runner-dependencies-read-database-version
    summary: |
      `MongoRunnerDependencies` from `@prisma/orm-family-mongo/family/control-adapter` has a new required method, `readDatabaseVersionText`. The runner that `mongoTargetDescriptor.migrations.createRunner` returns uses it to refuse a server older than MongoDB 7.0, so a control adapter of your own must provide it. `MongoMigrationRunner` used by itself needs the method too, but does not check the server.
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
const databaseVersionText = await readDatabaseVersionText(db);
new MongoSchemaIR(collections, { fromDatabase: true, databaseVersionText });
```

`readDatabaseVersionText` is a function of your own. It returns `undefined` when the server refuses to give its version or answers without one, and lets every other error through. A server refuses when it does not allow the command (code 13) or does not know it (code 59):

```ts
import { type Db, MongoServerError } from 'mongodb';

async function readDatabaseVersionText(db: Db): Promise<string | undefined> {
  try {
    const { version } = await db.command({ buildInfo: 1 });
    return typeof version === 'string' ? version : undefined;
  } catch (error) {
    if (error instanceof MongoServerError && (error.code === 13 || error.code === 59)) {
      return undefined;
    }
    throw error;
  }
}
```

`db sign` and `db verify` refuse a schema whose `databaseVersionText` is `undefined` or older than 7.0. `db verify` does so only when it gets to the schema: not with `--signature-only`, and not when the contract signature is missing or different. Where code copies a schema with other collections, replace the constructor:

```ts
// Before
new MongoSchemaIR(collections, { fromDatabase: schema.fromDatabase });

// After
schema.withCollections(collections);
```

## `mongo-runner-dependencies-read-database-version`

Skip this if you use the control adapter of `@prisma/orm-target-mongo`. Otherwise:

- In an adapter of your own, or a test double, add the method to what `createRunnerDependencies` returns, with the function from the section above:

  ```ts
  readDatabaseVersionText: () => readDatabaseVersionText(db),
  ```

- If you construct `MongoMigrationRunner` yourself, it does not refuse an old server. Use the runner that `mongoTargetDescriptor.migrations.createRunner` returns, or check the version yourself.
