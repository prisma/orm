---
changes:
  - id: mongo-runner-database-name
    summary: |
      `MongoRunnerDependencies`, exported from `@prisma/orm-family-mongo/family` and `@prisma/orm-family-mongo/family/control-adapter`, has a new required property `databaseName`: the name of the database the migration runs on.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bMongoRunnerDependencies\b'
        - '\bcreateRunnerDependencies\b'
---

## `mongo-runner-database-name`

Only code that builds the object itself is affected, such as a MongoDB control adapter with its own `createRunnerDependencies`. Add the name of the database the driver is connected to:

```ts
return {
  databaseName: driver.db.databaseName,
  // the properties it already returned
};
```
