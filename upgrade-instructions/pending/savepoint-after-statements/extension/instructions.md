---
changes:
  - id: savepoint-waits-for-earlier-statements
    summary: |
      A nested transaction now opens only after the database has answered the statements sent on the enclosing transaction before it, and `connection.transaction()` begins only after those sent on that connection. A middleware hook that runs before its statement is answered, and awaits a nested transaction on the statement's own transaction, worked before and now waits for itself: until the transaction's timeout, or for ever when there is none. So does a hook that awaits `connection.transaction()` on the connection its statement runs on, which no timeout ends.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(activityStarted|beforeCompile|beforeEncode|onQuery|onExecute)\b'
  - id: late-write-in-nested-transaction
    summary: |
      A write that is started in the callback of a nested transaction and not awaited is now refused with `RUNTIME.TRANSACTION_CLOSED` when it has not been sent by the time the callback returns. Before, it could still run in the outer transaction and be stored, after the nested one had ended. Nobody handles that error, so Node ends the process by default. Await the write inside the callback.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.transaction\b'
  - id: failing-write-beside-nested-transaction
    summary: |
      On PostgreSQL, a write that is not awaited before a nested transaction opens no longer runs inside the nested transaction by accident. It runs before the nested transaction, or, as before, is refused with `RUNTIME.TRANSACTION_SUSPENDED` when it had not started yet. When it runs and fails, for example on a unique key, PostgreSQL aborts the whole transaction, which then rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED` even if the code catches the write's error. Before, a rollback of the nested transaction could repair the transaction.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.transaction\b'
  - id: connection-released-before-its-transaction-ended
    summary: |
      A connection from `db.runtime().connection()` that is released while `connection.transaction()` is pending, or before its transaction has been committed or rolled back, is now closed. Before, it went back to the pool with the transaction open, and on PostgreSQL the writes of the next caller were reported as done and never stored. A PostgreSQL client that has only one connection, because it was given a single `pg.Client` or comes from the serverless entry point, is closed with it: every later call fails with `DRIVER.NOT_CONNECTED`. Commit or roll back before `release()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.connection\('
  - id: loop-beside-commit-of-a-held-transaction
    summary: |
      With the option `cursor` on PostgreSQL, or `stream` on MySQL and MariaDB, `commit()` and `rollback()` no longer wait for a query whose rows are still being read. A loop that runs beside `commit()` on a transaction from `connection.transaction()` used to get all its rows, and now fails with `RUNTIME.TRANSACTION_CLOSED` when rows were still at the server. If the query is a `SELECT` that calls a function which writes, its writes are missing, in part or as a whole. Await the loop first.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.connection\('
  - id: query-still-read-at-release
    summary: |
      With the option `stream` on MySQL and MariaDB, a query on a connection from `db.runtime().connection()` that is still being read when `release()` is called now fails with `DRIVER.NOT_CONNECTED`, after the rows that had arrived, unless the end of the result had arrived too. Before, the reader could lose rows without an error. Await the query before `release()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.connection\('
---

## `savepoint-waits-for-earlier-statements`

The runtime gives a middleware no transaction, so this concerns only a middleware that gets hold of one itself, for example through `AsyncLocalStorage`. In each file matched by `detection`, look at the hooks `activityStarted`, `beforeCompile`, `beforeEncode`, `intercept.onQuery` and `intercept.onExecute`, and at the functions they call, also in other files. If one awaits `transaction()` on the transaction or connection its statement runs on, or an ORM write of several statements there, such as a create with a nested create, move that work to `activityEnded`. That hook runs after the database has answered.

`activityEnded` can't rely on `activity.plan` for the SQL. That is the plan that the caller sent, and it has `sql` and `params` only if the caller sent a `SqlExecutionPlan`; the plan of a builder query or an ORM call has neither. So keep what the work needs from `plan` in `ctx.state()` while the earlier hook runs. Both hooks of a statement get the same state:

```ts
// before
const audit: SqlMiddleware = {
  name: 'audit',
  familyId: 'sql',
  async beforeEncode(plan) {
    if (isAuditStatement(plan)) return;
    await currentTransaction().transaction((inner) => writeAuditRow(inner, plan.sql));
  },
};
// after
const audited = Symbol('audited statement');
const audit: SqlMiddleware = {
  name: 'audit',
  familyId: 'sql',
  async beforeEncode(plan, ctx) {
    if (isAuditStatement(plan)) return;
    ctx.state(audited)['sql'] = plan.sql;
  },
  async activityEnded(_activity, _result, ctx) {
    const sql = ctx.state(audited)['sql'];
    if (typeof sql !== 'string') return;
    await currentTransaction().transaction((inner) => writeAuditRow(inner, sql));
  },
};
```

Leave the check that skips the middleware's own statements, here `isAuditStatement(plan)`, in the hook that has the SQL. `activityEnded` also runs for transactions and ORM calls, which have no state here, and for a statement that failed. After a failed statement, PostgreSQL refuses everything else in the transaction, so the nested transaction fails too, and the runtime logs its error. On PostgreSQL, you can return when `result.outcome` is `'failed'` to avoid that. Don't do so on SQLite, MySQL and MariaDB: the transaction usually goes on there, and the audit row of the failed statement would be lost.

A hook that sends a single statement on the transaction needs no change.

## `late-write-in-nested-transaction`

In each file matched by `detection`, look at the callbacks of nested transactions, `tx.transaction(...)`, and at the functions they call, also in other files, for a write that is started and not awaited, and await it:

```ts
// before
await tx.transaction(async (inner) => {
  void inner.orm.public.Item.create(item);
});
// after
await tx.transaction(async (inner) => {
  await inner.orm.public.Item.create(item);
});
```

## `failing-write-beside-nested-transaction`

In each file matched by `detection`, look inside a transaction callback, and the functions that it calls, also in other files, for a write that may fail, whose error the code handles, and that is not awaited before a nested `tx.transaction()` or a create with a nested create starts. Give that write a nested transaction of its own, and await it first. Its failure then undoes only itself:

```ts
// before
const write = tx.orm.public.Item.create(maybeDuplicate).catch(() => {});
await tx.transaction((inner) => inner.orm.public.Item.create(other));
await write;
// after
await tx.transaction((inner) => inner.orm.public.Item.create(maybeDuplicate)).catch(() => {});
await tx.transaction((inner) => inner.orm.public.Item.create(other));
```

SQLite, MySQL and MariaDB keep the transaction after such an error, so nothing changes there.

## `connection-released-before-its-transaction-ended`

In each file matched by `detection`, look for a connection from `connection()` on which the code calls `transaction()`, also in another file that the connection is passed to. On every path to `release()`, also when a statement fails, await `transaction()` first, and then `commit()` or `rollback()`. When one of these three fails itself, nobody knows whether the transaction is still open, so call `destroy()` and not `release()`:

```ts
// before
const connection = await db.runtime().connection();
try {
  const tx = await connection.transaction();
  await tx.execute(plan); // when this fails, the transaction is still open at release()
  await tx.commit();
} finally {
  await connection.release();
}
// after
const connection = await db.runtime().connection();
const closeAndThrow = async (error: unknown): Promise<never> => {
  await connection.destroy(error);
  throw error;
};
const tx = await connection.transaction().catch(closeAndThrow);
try {
  await tx.execute(plan);
} catch (error) {
  await tx.rollback().catch(closeAndThrow);
  await connection.release();
  throw error;
}
await tx.commit().catch(closeAndThrow);
await connection.release();
```

If the code needs the connection only for the transaction, `db.transaction()` does all of this. A client that was closed this way can't be used again: create a new one, with a new `pg.Client` if you passed one.

## `loop-beside-commit-of-a-held-transaction`

This concerns only clients created with `cursor` (PostgreSQL) or `stream: true` (MySQL and MariaDB), and only a transaction from `connection.transaction()`. In `db.transaction()`, such a loop failed with the same error before. In each file matched by `detection`, look for a query on the transaction that is still being read when `commit()` or `rollback()` is called, also in another file that the connection or transaction is passed to, and await the query first:

```ts
// before
const reading = readAll(tx.query(plan));
await otherWork(); // the loop reads meanwhile
await tx.commit();
await reading;
// after
const reading = readAll(tx.query(plan));
await Promise.all([reading, otherWork()]);
await tx.commit();
```

This matters most for a `SELECT` that calls a function which writes. When the transaction ends first, writes are missing although it commits: on PostgreSQL those of the rows that were not fetched, on MySQL and MariaDB all of them. In `db.transaction()`, await such a query before the callback returns.

## `query-still-read-at-release`

This concerns only clients created with `stream: true` (MySQL and MariaDB). In each file matched by `detection`, look for a query on a connection from `connection()` that is still being read when `release()` is called, also in another file that the connection is passed to, and await the query first:

```ts
// before
const rows = connection.query(plan).toArray();
await connection.release();
return rows;
// after
const rows = await connection.query(plan).toArray();
await connection.release();
return rows;
```

A driver of your own that hands over rows while the query still runs should do the same: when `commit()` or `rollback()` is called, close the query, and let a later read reject with `resultAfterTransactionClosedError()` from `@prisma/orm-family-sql/relational-core/ast`.
