---
type: ADR
title: "A MongoDB transaction has one level, runs once and ends at its first failed statement"
description: "`runtime.transaction(fn)` on MongoDB stores everything that `fn` sends on `tx`, or nothing. It has one level. The first statement that fails after it was sent ends it. `fn` runs once, and Prisma never repeats it. Requests in one transaction are sent one after another. A standalone server is refused at the first statement. If the commit fails, the code of the `cause` says whether nothing was stored or the result is unknown."
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-concerns:
  - "/design/subjects/databases/mongodb.md"
---

# ADR 357 — A MongoDB transaction has one level, runs once and ends at its first failed statement

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Runtime and middleware](../../design/subjects/runtime-and-middleware.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** Runtime & Execution
**Related:** [ADR 187 — Transaction-scoped streams use invalidation, not buffering](ADR%20187%20-%20Transaction-scoped%20streams%20use%20invalidation%20not%20buffering.md), [ADR 271 — The runtime middleware observes a tree of activities](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md), [ADR 326 — A nested transaction is a savepoint](ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)

---

## At a glance

Moving stock from one product to another changes two documents. Both changes must be stored, or neither:

```ts
const runtime = await db.runtime();
const products = db.raw.collection('products');

await runtime.transaction(async (tx) => {
  const taken = await tx.execute(products.updateOne({ sku: 'a' }, { $inc: { stock: -1 } }).build());
  const given = await tx.execute(products.updateOne({ sku: 'b' }, { $inc: { stock: 1 } }).build());
  if (taken.affectedRows === 0 || given.affectedRows === 0) throw new Error('No such product');
});
```

`transaction(fn)` calls `fn` with a context, `tx`. What `fn` sends on `tx` is stored when `fn` returns. When `fn` throws, nothing is stored and the call rejects with that error. This is what the SQL runtime's `withTransaction` does. MongoDB differs from SQL databases in what it can do inside a transaction, so this record decides five things:

1. A transaction has one level.
2. The first statement that fails after it was sent ends the transaction.
3. `fn` runs once. Prisma does not run it again.
4. Requests in one transaction are sent one after another.
5. A standalone server is refused, with the reason.

## Context

MongoDB makes the changes to one document atomic by itself. Changes to several documents need a transaction, and a transaction belongs to a session of the `mongodb` package. Used directly, sessions have traps:

- **After an error, the transaction may be over or may go on.** After a duplicate key the server has ended the transaction. After an unknown pipeline stage it has not, and a commit stores the writes that came before.
- **The error of the next statement misleads.** After a duplicate key, the next statement fails with `NoSuchTransaction`, which MongoDB labels `TransientTransactionError`. The label means "run the transaction again", and that fails in the same way each time.
- **Statements sent at the same time fail.** Of four statements sent together at the start of a transaction, most fail with `ConflictingOperationInProgress`.
- **A standalone server gives wrong advice.** For a write in a transaction, the `mongodb` package says to add `retryWrites=false` to the connection string. The transaction then still cannot run.

An application must not find out about these one at a time. The purpose of a transaction is fixed: it stores everything or nothing, it never runs without a transaction in silence, and it never reports success when nothing was stored.

## Decision

### 1. A transaction has one level

`tx` has no `transaction` member. MongoDB has no savepoints, so an inner transaction could not be undone alone. Letting the inner call join the outer transaction is what [ADR 326](ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md) rejects: the inner code would lose its guarantee without being told.

A function that takes part in its caller's transaction takes `tx` as a parameter, and the outermost caller opens the transaction. A function that calls `runtime.transaction()` inside another transaction opens a second, independent one. Its writes stay when the first is rolled back.

A statement sent on the runtime inside `fn`, and not on `tx`, is not part of the transaction. When it writes to a document that the transaction has changed, it waits until the server ends the transaction at its time limit, 60 seconds by default. It is then stored on its own, and a loop that runs the transaction again stores it once more on each attempt. Finding this mistake would need ambient context, which [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) does not use.

### 2. The first failed statement ends the transaction

The driver applies one rule to every error, so that nobody has to know which errors end a transaction on the server:

- The failed statement rejects with MongoDB's error, unchanged. The driver aborts the transaction at once, which frees the documents it changed, and keeps the error.
- A later statement is not sent, and an open row stream does not fetch its next batch. Both reject with `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure.
- When `fn` catches the error and returns, the call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. Its `cause` is `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure.

An error that was certainly raised before anything was sent does not end the transaction. There are three kinds: a codec refuses a value, a value is not BSON, or the `mongodb` package refuses an argument. To be certain about the second, the driver converts each statement's values to BSON once before it sends the statement. The same error raised later could come from a server's reply, or from the second batch of a large insert. Every error the driver does not recognise ends the transaction. A wrong guess in that direction costs a transaction that could have gone on; a wrong guess in the other would store half of one.

**Reading a result is not part of the statement.** The server may accept a write and return a document that does not fit the contract. The statement has then succeeded, although `tx.query` rejects, so the transaction stays open and a callback that catches the error can commit. The same holds for an error that middleware throws after the statement.

**Middleware sees such a transaction finalized as `unknown`, although it commits.** A statement's activity failed, and [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) gives every activity of a transaction the outcome `unknown` when it commits after that. This holds for a value refused before sending and for an error raised while the result was read. A prepared statement that is run without one of its parameters is refused before its activity starts, so it does not count. An error that an `activityEnded` hook throws is different: the statement has ended by then and counts as succeeded, so the outcome is `committed`. Middleware that must not miss a stored write, such as one that clears a cache, treats `unknown` like `committed`.

### 3. The callback runs once

MongoDB's documentation recommends the `mongodb` package's `withTransaction`, which runs the callback again after some errors, for up to 120 seconds. We do not use it:

- The callback may do more than write to the database. When it sends an email or takes a payment, a hidden second run does that twice.
- The project promises [no hidden extra round trips](../../design/purpose.md).
- An option that asks for retries can be added later without breaking anyone. Running the callback again by default could not be taken away later.

The application decides instead, and MongoDB says when a second run can help: its error has the label `TransientTransactionError`. We pass MongoDB's errors through, or keep them as `cause`, so an application can write the loop itself:

```ts
function canRunAgain(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('hasErrorLabel' in error && typeof error.hasErrorLabel === 'function') {
    if (error.hasErrorLabel('UnknownTransactionCommitResult')) return false;
    if (error.hasErrorLabel('TransientTransactionError')) return true;
  }
  return canRunAgain(error.cause);
}

async function withRetries<T>(run: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === attempts || !canRunAgain(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * 2 ** attempt));
    }
  }
}

await withRetries(() => runtime.transaction(async (tx) => { /* … */ }));
```

The loop asks for the method `hasErrorLabel`, not for the class `MongoError`. An application that passes the connection of another library, such as Mongoose, can have two copies of `mongodb`, and the class of one does not match the errors of the other. For the same reason the driver recognises errors by name, code and label. That the labelled error can be reached through `cause` is part of this decision. The rule of section 2 makes the loop correct: a duplicate key that `fn` caught is not reported as an error to run again.

**When the commit fails,** the application must know whether anything was stored. The code of the `cause` tells:

| `cause` of `RUNTIME.TRANSACTION_COMMIT_FAILED` | Stored? | When |
| --- | --- | --- |
| `DRIVER.TRANSACTION_ROLLED_BACK` | Nothing | A statement had failed, or the commit's error has the label `TransientTransactionError`, with which MongoDB says that the transaction is gone, and not the label `UnknownTransactionCommitResult` |
| Any other error | Unknown | Usually the connection failed. Also when the replica set does not confirm the write in time, or cannot meet the write concern. MongoDB gives the last of these no label, although the transaction may be stored |

For an unknown result, the message says to read the data before running the transaction again, and `canRunAgain` answers no.

**After a successful commit,** an error that a middleware's `activityEnded` hook throws for the transaction after the commit rejects the call, although the transaction is stored. It arrives unchanged, not as `RUNTIME.TRANSACTION_COMMIT_FAILED`. ADR 271 prescribes this, and the SQL runtime does the same. So an error that neither `fn` nor the commit raised does not mean that nothing was stored. The loop above cannot tell such an error from one of `fn`. A hook that runs a MongoDB transaction of its own must therefore catch its errors: one with the label `TransientTransactionError` would make the loop run a stored transaction again.

### 4. Requests in one transaction are sent one after another

The driver sends the requests of one transaction in the order they reach it, so `Promise.all` over statements works, as it does on PostgreSQL. Middleware and codecs run before the driver, so this order can differ from the order of the calls. A statement that needs the result of another awaits it.

A request holds its place until it is answered, not until a whole row stream is read. So a loop can read a stream from `tx` and write on `tx` in its body.

A commit takes its place in the same order. A statement that reached the driver before it is sent first, and if it fails, the commit fails. A statement that has not reached the driver by then is refused with `RUNTIME.TRANSACTION_CLOSED`. A row stream of a read is refused with the same code from the end of the transaction on, by [ADR 187](ADR%20187%20-%20Transaction-scoped%20streams%20use%20invalidation%20not%20buffering.md). A write departs from ADR 187 and from the SQL runtime, which refuses the rows of a write too: one that was sent before the commit still resolves with its result after the end. Its result is one answer and not a stream that is read bit by bit, and the refusal would say that the write was not sent, which invites sending it again.

ADR 326 rejects making sibling savepoints wait for each other, because one could undo the other's work. Plain statements have no such problem.

### 5. A standalone server is refused, with the reason

The first statement on a standalone server rejects with `DRIVER.TRANSACTION_UNSUPPORTED`. Its `fix` says how to turn the server into a replica set of one member. The driver recognises the server's own refusal, code 20, which a write hides inside another error, and sends nothing extra. A transaction that sends no statement succeeds, because there was nothing to protect.

The contract does not require a capability, as it would on SQL. Whether the server is part of a replica set is a property of the server, and refusing it when signing needs a new kind of refusal in the framework ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

### Settings

Reads in a transaction use the primary, whatever the connection string says, because MongoDB allows nothing else. Read concern and write concern come from the client's settings. `transaction(fn)` takes no options.

### Who does what

| Layer | Has |
| --- | --- |
| Driver | `beginTransaction()`, which gives a `MongoTransaction` with `execute`, `commit` and `rollback`. It owns the session, the order of requests, the first failure and the two `DRIVER.*` errors. Used directly, it also refuses work after the end, with `RUNTIME.TRANSACTION_CLOSED` |
| Runtime | `transaction(fn)`. It owns the transaction activity, the refusal of work after the end, and the two `RUNTIME.*` errors |

`rollback()` never rejects, and does nothing after a commit attempt or an abort. The driver sends the abort first, and then closes the cursors of open row streams, for at most one second. (While the transaction goes on, a stream that is stopped early has no such limit, because the next request must wait for its cursor.) When no primary can be reached, the abort waits for one as long as the client's `serverSelectionTimeoutMS` says, 30 seconds by default, so a failed statement, `rollback()` and a call whose `fn` threw reject only after that. When an abort cannot be delivered, the server ends the transaction at its time limit, so `RUNTIME.TRANSACTION_ROLLBACK_FAILED` does not occur on MongoDB.

## Consequences

- An application learns that its server is standalone from its first transaction, not from signing the contract.
- A transaction in which a duplicate is expected uses an upsert, or reads first. It cannot catch the error and go on.
- Each statement in a transaction is converted to BSON twice.
- Middleware sees MongoDB transactions as `transaction` activities, and a statement in one is finalized when the transaction ends.
- Every implementation of `MongoDriver` has `beginTransaction()`.
- `close()` on the runtime waits for open transactions. A transaction's callback, or a middleware hook of the transaction, that awaits `close()` never ends.

## Alternatives considered

- **The `mongodb` package's `withTransaction`.** It repeats whatever the callback does, and hides extra round trips (section 3).
- **An exported retry function.** It would be a permanent name for a few lines. It can be added later.
- **Letting an inner call join the outer transaction.** The inner code loses its guarantee without being told (section 1).
- **Following the server on which errors end a transaction.** The same `catch` would lead to a commit after one error and to a rejection after another (section 2).
- **Refusing statements sent at the same time.** It would report the mistake instead of ordering the statements, but code that works on PostgreSQL would fail here for no benefit.
- **Asking the server what it is before each transaction.** It costs a round trip, and the server's refusal already says it.
- **`connection()` on the MongoDB runtime, as on SQL.** MongoDB has no held connections to give out, so a method on the runtime is enough.
