---
changes:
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
---

## `mongo-runtime-runs-transactions`

`MongoRuntime` is what `db.runtime()` and `db.connect()` give, and its type comes from `@prisma/orm-mongo/family-runtime`. This applies to a class or an object of yours that implements it, such as a wrapper or a test double. Code that only calls `db.runtime()` needs no change.

An object that wraps a runtime passes the call on:

```ts
transaction: (fn) => runtime.transaction(fn),
```

`fn` receives a `MongoRuntimeTransactionContext`, from the same entry. When the wrapper does something for each `query` or `execute`, do the same for the context before you pass it to `fn`, and for the context that its own `transaction(fn)` gives.

## `mongo-middleware-sees-transactions`

This applies to middleware you pass to `mongo({ middleware })`, whose type `MongoMiddleware` comes from `@prisma/orm-mongo/family-runtime`. You see a difference only when your application opens transactions. Middleware that also runs on a SQL database already handles these activities. In middleware that runs on MongoDB only, check two things:

- A hook that expects every activity to be a statement, for example one that reads `activity.plan` without a check, tests `activity.kind === 'statement'` first.
- Work that has to wait until a write is stored belongs in `activityFinalized`, with `result.outcome`. In a transaction, a statement's `activityEnded` runs before the commit. The outcome is `committed`, `rolled-back` or `unknown`. It is `unknown` when the commit failed, and also when the commit succeeded after the callback caught an error that left the transaction open, such as a value that a codec refused or a returned document that does not decode. The writes are then stored. A hook that must not miss a stored write, such as one that clears a cache, treats `unknown` like `committed`. A statement whose rows are still being read when the transaction ends is finalized only when that reading ends, so read every result to its end in the transaction's callback.
