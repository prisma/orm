---
changes:
  - id: mongo-schema-ir-database-version
    summary: |
      `db sign`, and `db verify` when it reads the schema, refuse a `MongoSchemaIR` from `@prisma/orm-family-mongo/schema-ir` that has no `databaseVersionText`. Code that reads a schema from a database, or makes one from another, must pass it to the constructor.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bnew\s+(?:\w+\.)?MongoSchemaIR\b'
  - id: mongo-runner-dependencies-read-database-version
    summary: |
      `MongoRunnerDependencies` from `@prisma/orm-family-mongo/family/control-adapter` has a new required method, `readDatabaseVersionText`. A control adapter of your own must provide it, and so must code that constructs `MongoMigrationRunner` from `@prisma/orm-target-mongo/target/control` with dependencies of its own. That class, used by itself, doesn't check the version.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bMongoRunnerDependencies\b'
        - '\bcreateRunnerDependencies\b'
        - '\bMongoMigrationRunner\b'
  - id: mongo-min-server-version-constant
    summary: |
      `MONGO_MIN_SERVER_VERSION` from `@prisma/orm-target-mongo/target/server-version` is `'7.0.3'`, no longer `'8.0'`. It has three numbers now, and its type is its value.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bMONGO_MIN_SERVER_VERSION\b'
---

## `mongo-schema-ir-database-version`

Skip a schema built from a contract, `{ fromDatabase: false }`. For a schema read from a database, read the server's version with this function. It gives `undefined` when the server answers without a version:

```ts
import type { Db } from 'mongodb';

async function readDatabaseVersionText(db: Db): Promise<string | undefined> {
  const { version } = await db.command({ buildInfo: 1 });
  return typeof version === 'string' ? version : undefined;
}
```

Pass the version to the constructor. A schema made from another takes the version of that one:

```ts
const schema = new MongoSchemaIR(collections, {
  fromDatabase: true,
  databaseVersionText: await readDatabaseVersionText(db),
});

new MongoSchemaIR(otherCollections, {
  fromDatabase: schema.fromDatabase,
  databaseVersionText: schema.databaseVersionText,
});
```

## `mongo-runner-dependencies-read-database-version`

Skip this if all your `MongoRunnerDependencies` come from the control adapter of `@prisma/orm-target-mongo` and you don't construct `MongoMigrationRunner`.

Where you build the dependencies yourself, in `createRunnerDependencies` of a control adapter or for a `MongoMigrationRunner`, add the method, with the function from the section above:

```ts
readDatabaseVersionText: () => readDatabaseVersionText(db),
```

`MongoMigrationRunner`, used by itself, doesn't check the version. The runner that `mongoTargetDescriptor.migrations.createRunner` returns does, so use that one, or check the version yourself.

## `mongo-min-server-version-constant`

Code that compares a server's version with the constant has to compare all three numbers: 7.0.2 is too old, and 7.0.3 is not. Replace `'8.0'` where a type, a test or a text of yours repeats the value.
