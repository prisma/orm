---
changes:
  - id: mongo-driver-begins-transactions
    summary: |
      `MongoDriver` has a new required method, `beginTransaction()`. Code that implements the interface, including a test double, adds it.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bMongoDriver\b'
  - id: mongo-runtime-runs-transactions
    summary: |
      `MongoRuntime` has a new required method, `transaction(fn)`. Code that implements the interface, or wraps a runtime in an object of its own, adds it.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bMongoRuntime\b'
  - id: mongo-middleware-sees-transactions
    summary: |
      Middleware on MongoDB now receives activities of kind `transaction`, and `ctx.scope` can be `'transaction'`. A statement in a transaction is finalized when the transaction ends, not right after the statement.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\bactivity(?:Started|Ended|Finalized)\b'
  - id: mongo-control-driver-protected-methods
    summary: |
      `MongoControlDriver` no longer has protected methods for single commands, such as `executeInsertOneCommand`. A class that extends it calls `execute()` instead.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\bMongoControlDriver\b'
---

## `mongo-driver-begins-transactions`

`MongoDriver` comes from `@prisma/orm-family-mongo/lowering`. This applies to a class or an object that implements it. Code that only uses a driver needs no change.

Add `beginTransaction(): Promise<MongoTransaction>`. `MongoTransaction` is exported from the same entry, and has `execute`, `waitForStatements`, `commit` and `rollback`. A driver that runs transactions itself has to follow the rules in the doc comments of `MongoTransaction` and its methods: in which order it sends requests, when a failure ends the transaction, and with which code each method rejects.

A driver that wraps another one passes the call on:

```ts
beginTransaction() {
  return this.inner.beginTransaction();
}
```

Commands sent on the transaction then go past the wrapper. When the wrapper does something for each command, wrap the transaction's `execute` too.

A test double for code that never opens a transaction can reject:

```ts
beginTransaction: () => Promise.reject(new Error('This test driver has no transactions')),
```

## `mongo-runtime-runs-transactions`

`MongoRuntime` comes from `@prisma/orm-family-mongo/runtime`. This applies to a class or an object that implements it. Code that calls `createMongoRuntime(...)` or `db.runtime()` needs no change.

An object that wraps a runtime passes the call on:

```ts
transaction: (fn) => runtime.transaction(fn),
```

`fn` receives a `MongoRuntimeTransactionContext`. When the wrapper does something for each `query` or `execute`, do the same for the context before you pass it to `fn`, and for the context that its own `transaction(fn)` gives.

## `mongo-middleware-sees-transactions`

Only an application that opens transactions sees a difference. Middleware that also runs on a SQL database already handles these activities. In middleware that runs on MongoDB only, check two things:

- A hook that expects every activity to be a statement, for example one that reads `activity.plan` without a check, tests `activity.kind === 'statement'` first.
- Work that has to wait until a write is stored belongs in `activityFinalized`, with `result.outcome`. In a transaction, a statement's `activityEnded` runs before the commit. The outcome is `committed`, `rolled-back` or `unknown`. It is `unknown` when the commit failed, and also when the commit succeeded after the callback caught an error that left the transaction open, such as a value that a codec refused or a returned document that does not decode. The writes are then stored. A hook that must not miss a stored write, such as one that clears a cache, treats `unknown` like `committed`. A statement whose rows are still being read when the transaction ends is finalized only when that reading ends, so read every result to its end in the transaction's callback.

## `mongo-control-driver-protected-methods`

`MongoControlDriver` comes from `@prisma/orm-target-mongo/driver/control`. This applies only to a class that extends it. Code that creates a control driver and calls its public methods needs no change.

These protected methods are gone: `executeInsertOneCommand`, `executeInsertManyCommand`, `executeUpdateOneCommand`, `executeUpdateManyCommand`, `executeDeleteOneCommand`, `executeDeleteManyCommand`, `executeFindOneAndUpdateCommand`, `executeFindOneAndDeleteCommand`, `executeAggregateCommand` and `asRead`.

- A call to one of the first nine becomes `this.execute(command)`, with the same command and the same rows. Name the row type where you read typed fields, for example `this.execute<UpdateOneResult>(command)`, with the type from `@prisma/orm-family-mongo/wire`.
- An override of one of them has no effect any more. Override `execute(command)`, check `command.kind`, and call `super.execute(command)` in it, because `this.execute(command)` would call the override again.
- `asRead(document)` has no replacement. `execute()` gives the inserted document in the same form, as `document` in the result of an `insertOne` and `documents` in that of an `insertMany`.
