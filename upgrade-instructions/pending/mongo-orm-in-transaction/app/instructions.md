---
changes:
  - id: mongo-orm-asks-for-in-transaction
    summary: |
      The `runtime` that `mongoOrm()` and `createMongoCollection()` take has a new required method, `inTransaction()`. Code that passes an executor of its own adds it. Code that passes a `MongoRuntime` changes nothing.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\b(?:mongoOrm|createMongoCollection|MongoOrmOptions|MongoCollectionContext)\b'
---

## `mongo-orm-asks-for-in-transaction`

Most applications use `db.orm` and change nothing. `mongoOrm()` and `createMongoCollection()` come from `@prisma/orm-family-mongo/orm`, also published as `@prisma/orm-mongo/orm`. This applies when you pass them an object of your own as `runtime`, such as a wrapper or a test double. `MongoRuntime` and the context of its transaction have the method already.

An object that wraps a runtime or a transaction's context passes the call on:

```ts
mongoOrm({
  context,
  runtime: {
    query: (plan) => runtime.query(plan),
    execute: (plan) => runtime.execute(plan),
    inTransaction: () => runtime.inTransaction(),
  },
});
```

An executor that never runs in a transaction answers `inTransaction: () => false`.

Do not answer `false` for a transaction. `upsert` then sends its command again after a duplicate-key error, although that error has ended the transaction, and the caller gets an error that hides the duplicate key.

The type of `runtime` is `MongoOrmRuntime`, from the same entry.
