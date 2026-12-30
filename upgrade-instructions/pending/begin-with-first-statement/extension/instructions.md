---
changes:
  - id: driver-begin-with-first-statement
    summary: The PostgreSQL driver has a new option `beginWithFirstStatement`, off by default. The options the ORM passes to `beginTransaction()` have a field under a symbol, which an object that wraps a driver or connection should pass on.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - "\\bbeginTransaction\\b"
        - "\\bSqlTransactionOptions\\b"
---

## `driver-begin-with-first-statement`

This concerns a package that wraps a SQL connection or transaction, creates the PostgreSQL driver itself, or tests what `beginTransaction()` receives.

- **An object that wraps `beginTransaction()`** should pass its options on as they are, and not build new ones from `isolationLevel`. The ORM now asks for its `BEGIN` to be sent with the first statement by a field under `Symbol.for('@prisma/begin-with-first-statement')`. Without it, everything works as before, but each such write waits for the database once more.

```ts
beginTransaction: (options) => connection.beginTransaction(options),
```

- **An object that wraps the transaction** that `beginTransaction()` returns should pass on what it has under `Symbol.for('@prisma/transaction-start-failed')`. The runtime reads it when a rollback fails. Without it, a connection lost during the first statement is reported as `RUNTIME.TRANSACTION_ROLLBACK_FAILED`, as before.

```ts
const startFailed = Symbol.for('@prisma/transaction-start-failed');

get [startFailed]() {
  return Reflect.get(transaction, startFailed);
}
```

- **A driver of your own** can ignore the field and send the `BEGIN` at once.

- **Code that creates the PostgreSQL driver itself** gets the old behaviour. Pass `beginWithFirstStatement: true` to `create()` to switch the new one on.

- **A test that compares the options `beginTransaction()` received** for an ORM write now finds an object with that field, where it used to find `undefined` or only `isolationLevel`.
