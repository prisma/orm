---
type: ADR
title: "A MongoDB transaction ends at its first failure, and its callback runs once"
description: "`runtime.transaction(fn)` on MongoDB stores everything that `fn` sends on `tx`, or nothing. `tx.transaction(fn)` runs an inner transaction, which is a part of the outer one. The first failure ends the whole transaction, also a failure inside an inner one, because MongoDB cannot undo a part. `fn` runs once, and Prisma never repeats it. Requests in one transaction are sent one after another. A standalone server is refused at the first statement. If the commit fails, the code of the `cause` says whether nothing was stored or the result is unknown."
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
x-presents: [POS-79046, POS-67402, POS-42173, POS-47333, POS-75032, POS-20141, POS-84525]
x-concerns:
  - "/design/subjects/databases/mongodb.md"
---

# ADR 357 — A MongoDB transaction ends at its first failure, and its callback runs once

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

1. `tx.transaction(fn)` runs an inner transaction, which is a part of the outer one. When it fails, the whole transaction is rolled back.[^POS-79046][^POS-67402]
2. The first statement that fails after it was sent ends the transaction.[^POS-42173]
3. `fn` runs once. Prisma does not run it again.[^POS-47333]
4. Requests in one transaction are sent one after another.[^POS-75032]
5. A standalone server is refused, with the reason.[^POS-20141]

[^POS-79046]: **POS-79046.** On MongoDB, an inner transaction must be a part of the outer one. *Applies to:* MongoDB, for `tx.transaction(fn)` at any depth. On SQL databases it is a savepoint.
[^POS-67402]: **POS-67402.** When an inner transaction on MongoDB fails, the whole transaction must be rolled back. *Applies to:* MongoDB, also if the inner callback had sent nothing, and also if the outer callback catches the error. Not if the inner transaction was refused before its callback ran.
[^POS-42173]: **POS-42173.** The first statement that fails after it was sent must end a transaction on MongoDB. *Applies to:* MongoDB, for every kind of error, also one that the server would let the transaction survive, and also for the next batch of a row stream. Not an error that was certainly raised before anything was sent, and not one that decoding or middleware raises for a result that has arrived.
[^POS-47333]: **POS-47333.** `transaction(fn)` on MongoDB must run its callback only once. *Applies to:* MongoDB, also if MongoDB labels the error as one after which a second run can help.
[^POS-75032]: **POS-75032.** The requests of one transaction on MongoDB must be sent one after another. *Applies to:* MongoDB, in the order in which they reach the driver, which can differ from the order of the calls.
[^POS-20141]: **POS-20141.** A transaction on a standalone MongoDB server must be refused at its first statement, with the way to turn the server into a replica set. *Applies to:* MongoDB. A transaction that sends no statement succeeds.

## Context

MongoDB makes the changes to one document atomic by itself. Changes to several documents need a transaction, and a transaction belongs to a session of the `mongodb` package. Used directly, sessions have traps:

- **After an error, the transaction may be over or may go on.** After a duplicate key the server has ended the transaction. After an unknown pipeline stage it has not, and a commit stores the writes that came before.
- **The error of the next statement misleads.** After a duplicate key, the next statement fails with `NoSuchTransaction`, which MongoDB labels `TransientTransactionError`. The label means "run the transaction again", and that fails in the same way each time.
- **Statements sent at the same time fail.** Of four statements sent together at the start of a transaction, most fail with `ConflictingOperationInProgress`.
- **A standalone server gives wrong advice.** For a write in a transaction, the `mongodb` package says to add `retryWrites=false` to the connection string. The transaction then still cannot run.

An application must not find out about these one at a time. The purpose of a transaction is fixed: it stores everything or nothing, it never runs without a transaction in silence, and it never reports success when nothing was stored.

## Decision

### 1. An inner transaction is a part of the outer one

`tx` has a `transaction(fn)` member, as on SQL, and `inner` has the same members as `tx`, so transactions nest to any depth:

```ts
await runtime.transaction(async (tx) => {
  await tx.query(insertCustomer);
  await tx.transaction(async (inner) => {
    await inner.query(insertOrder);
    await inner.execute(lowerStock);
  });
});
```

So a function that opens its own transaction can be called inside another one. Its work is stored completely or not at all, which is the need that [ADR 326](ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md) names first. Opening and closing an inner transaction sends nothing to the server. What the inner callback sent is stored when the outermost transaction commits.[^POS-79046]

**When an inner transaction fails, the whole transaction is rolled back.** On SQL the inner transaction is a savepoint, so a failure undoes the inner work only, and the outer callback can go on. MongoDB has no savepoints and cannot undo a part of a transaction. The rule holds also when the inner callback throws before it has sent anything, so that the outcome does not depend on what had been sent:[^POS-67402]

| What happens | Result |
| --- | --- |
| The inner callback throws | The transaction is rolled back at once. The inner call rejects with that error |
| The inner callback catches the error of a failed statement, and returns | The inner call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. The failed statement has ended the transaction (section 2) |
| The outer callback catches the error of the inner call, and goes on | Each later statement, and each later `tx.transaction`, rejects with `DRIVER.TRANSACTION_ROLLED_BACK` and sends nothing. The outer call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED` |
| A callback returns while an inner transaction is still open, because its call was not awaited | The call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. Its `cause` is `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is `RUNTIME.TRANSACTION_SUSPENDED`. Nothing is stored |
| A callback throws while an inner transaction is still open | The transaction is rolled back. The call rejects with that error |
| Work is sent on `tx` while an inner transaction is open | It is refused with `RUNTIME.TRANSACTION_SUSPENDED`, as on SQL. The transaction can go on[^POS-40496] |

[^POS-40496]: **POS-40496.** While an inner transaction on MongoDB is open, work on the outer one must be refused. *Applies to:* MongoDB, for every statement and every further `transaction(fn)`. The outer transaction can go on afterwards.

ADR 326 rejects joining the outer transaction on SQL, because a failure that the inner code handles would leave its earlier writes in place. Here it does not: no inner work is stored after an inner failure, and the outermost call always rejects. The first failure stays the `cause` of every later error. When a statement failed and the inner callback then throws another error, that is the statement's error.

An inner call can also reject although its transaction did not fail. When the outer callback catches that error, the transaction goes on, as on SQL:

- **The inner transaction was refused before its callback ran.** Another inner transaction was still open, or a middleware's `activityStarted` hook threw. So when two inner transactions are started together with `Promise.allSettled`, the first is stored, the second is refused with `RUNTIME.TRANSACTION_SUSPENDED`, and the outer call resolves.[^POS-67402]
- **A middleware's `activityEnded` hook threw after the inner transaction had succeeded.** Its work is stored with the rest.

On SQL an inner transaction waits for the statements that were sent on the outer one before it, because a rollback to the savepoint could undo them. On MongoDB nothing can be undone separately, so the inner transaction only asks whether the transaction is still usable. If it was rolled back, the inner callback is not called.

Middleware sees an inner transaction as a `transaction` activity beneath the outer one. When it succeeds it is finalized with the outermost transaction, and when it fails, every activity of the whole transaction is finalized `rolled-back`.

**`runtime.transaction()` inside another transaction** opens a second, independent one. Its writes stay when the first is rolled back.[^POS-66042]

[^POS-66042]: **POS-66042.** A call of `runtime.transaction()` on MongoDB inside another transaction must open an independent one. *Applies to:* MongoDB. Only `tx.transaction(fn)` opens an inner transaction.

**A statement sent on the runtime inside `fn`, and not on `tx`,** is not part of the transaction. When it writes to a document that the transaction has changed, it waits until the server ends the transaction at its time limit, 60 seconds by default. It is then stored on its own, and a loop that runs the transaction again stores it once more on each attempt. Finding this mistake would need ambient context, which [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) does not use.

### 2. The first failed statement ends the transaction

The driver applies one rule to every error, so that nobody has to know which errors end a transaction on the server:[^POS-42173]

- The failed statement rejects with MongoDB's error, unchanged. The driver aborts the transaction at once, which frees the documents it changed, and keeps the error.
- A later statement is not sent, and an open row stream does not fetch its next batch. Both reject with `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure.
- When `fn` catches the error and returns, the call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. Its `cause` is `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure.[^POS-42173]

An error that was certainly raised before anything was sent does not itself end the transaction. There are three kinds: a codec refuses a value, a value is not BSON, or the `mongodb` package refuses an argument. To be certain about the second, the driver converts each statement's values to BSON once before it sends the statement. The same error raised later could come from a server's reply, or from the second batch of a large insert. Every error the driver does not recognise ends the transaction. A wrong guess in that direction costs a transaction that could have gone on; a wrong guess in the other would store half of one.[^POS-42173]

**Decoding a result is not part of the statement.** The server may accept a write and return a document that does not fit the contract. The statement has then succeeded, although `tx.query` rejects, so the transaction stays open and a callback that catches the error can commit. The same holds for an error that middleware throws after the statement. Loading the next batch of a row stream is a request to the server, so the transaction ends when that fails.[^POS-42173]

**Middleware sees such a transaction finalized as `unknown`, although it commits.** One of its statements counts as failed, and [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) gives every activity of a transaction the outcome `unknown` when it commits after that.

- A value that is refused before sending, and an error raised while the result is decoded, make the outcome `unknown`.
- A prepared statement that is run without one of its parameters is refused before its activity starts, so it does not count.
- When an `activityEnded` hook throws for a statement, the statement has ended by then and counts as succeeded, so the outcome is `committed`.

Middleware that must not miss a stored write, such as one that clears a cache, treats `unknown` like `committed`.

### 3. The callback runs once

MongoDB's documentation recommends the `mongodb` package's `withTransaction`, which runs the callback again after some errors, for up to 120 seconds. We do not use it:[^POS-47333]

- The callback may do more than write to the database. When it sends an email or takes a payment, a hidden second run does that twice.
- The project promises [no hidden extra round trips](../../design/purpose.md).
- An option that asks for retries can be added later without breaking anyone. Running the callback again by default could not be taken away later.

The application decides instead, and MongoDB says when a second run can help: its error has the label `TransientTransactionError`. We pass MongoDB's errors through, or keep them as `cause`, so an application can write the loop itself:[^POS-17218]

[^POS-17218]: **POS-17218.** MongoDB's own error must stay reachable when `transaction(fn)` rejects because of it. *Applies to:* MongoDB. The call rejects with that error itself, or with one that has it in its chain of `cause`s.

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

Put the loop around the outermost transaction only. A write conflict ends the whole transaction, so a loop around an inner one would run again in a transaction that is over, and each attempt would reject.

The loop asks for the method `hasErrorLabel`, not for the class `MongoError`. An application that passes the connection of another library, such as Mongoose, can have two copies of `mongodb`, and the class of one does not match the errors of the other. For the same reason the driver recognises errors by name, code and label. That the labelled error can be reached through `cause` is part of this decision. The rule of section 2 makes the loop correct: a duplicate key that `fn` caught is not reported as an error to run again.[^POS-17218]

**When the commit fails,** the application must know whether anything was stored. The code of the `cause` tells:[^POS-84525]

[^POS-84525]: **POS-84525.** When a commit on MongoDB fails, the code of the `cause` must say whether nothing was stored or the result is unknown. *Applies to:* MongoDB, for `RUNTIME.TRANSACTION_COMMIT_FAILED`.

| `cause` of `RUNTIME.TRANSACTION_COMMIT_FAILED` | Stored? | When |
| --- | --- | --- |
| `DRIVER.TRANSACTION_ROLLED_BACK` | Nothing | A statement or an inner transaction had failed, or the commit's error has the label `TransientTransactionError`, with which MongoDB says that the transaction is gone, and not the label `UnknownTransactionCommitResult` |
| Any other error | Unknown | Usually the connection failed. Also when the replica set does not confirm the write in time, or cannot meet the write concern. MongoDB gives the last of these no label, although the transaction may be stored[^POS-84525] |

For an unknown result, the message says to check whether the changes are in the database before running the transaction again, and `canRunAgain` answers no.

**After a successful commit,** an error that a middleware's `activityEnded` hook throws for the transaction after the commit rejects the call, although the transaction is stored. It arrives unchanged, not as `RUNTIME.TRANSACTION_COMMIT_FAILED`. An inner call rejects in the same way when the hook throws after the inner transaction succeeded, and the outer transaction can go on. ADR 271 prescribes this, and the SQL runtime does the same. So an error that neither `fn` nor the commit raised does not mean that nothing was stored. The loop above cannot tell such an error from one of `fn`. A hook that runs a MongoDB transaction of its own must therefore catch its errors: one with the label `TransientTransactionError` would make the loop run a stored transaction again.

### 4. Requests in one transaction are sent one after another

The driver sends the requests of one transaction in the order they reach it, so `Promise.all` over statements works, as it does on PostgreSQL. Middleware and codecs run before the driver, so this order can differ from the order of the calls. A statement that needs the result of another awaits it.[^POS-75032]

A request holds its place until it is answered, not until a whole row stream is read. So a loop can read a stream from `tx` and write on `tx` in its body.

A commit takes its place in the same order. A statement that reached the driver before it is sent first, and if it fails, the commit fails. A statement that has not reached the driver by then is refused with `RUNTIME.TRANSACTION_CLOSED`. The rows of a `query()` are refused with the same code from the end of the transaction on, those of a write too, by [ADR 187](ADR%20187%20-%20Transaction-scoped%20streams%20use%20invalidation%20not%20buffering.md). The message then says that the statement may have been sent, so that nobody sends a write again that is stored already. An `execute()` that was sent before the commit resolves with its statistics. The SQL runtime does both.[^POS-99403]

[^POS-99403]: **POS-99403.** Rows of a transaction on MongoDB that are read after its end must be refused. *Applies to:* MongoDB, for every `query()`, also that of a write. An `execute()` that was sent before the end still gives its statistics.

ADR 326 rejects making sibling savepoints wait for each other, because one could undo the other's work. Plain statements have no such problem.

### 5. A standalone server is refused, with the reason

The first statement on a standalone server rejects with `DRIVER.TRANSACTION_UNSUPPORTED`. Its `fix` says how to turn the server into a replica set of one member. The driver recognises the server's own refusal, code 20, which a write hides inside another error, and sends nothing extra. A transaction that sends no statement succeeds, because there was nothing to protect.[^POS-20141]

The contract does not require a capability, as it would on SQL. Whether the server is part of a replica set is a property of the server, and refusing it when signing needs a new kind of refusal in the framework ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

### Settings

Reads in a transaction use the primary, whatever the connection string says, because MongoDB allows nothing else. Read concern and write concern come from the client's settings. `transaction(fn)` takes no options for now. MongoDB has no isolation levels, and the server already ends a transaction at its time limit. A timeout, a read concern and a write concern can be added later without breaking anyone.[^POS-31374]

[^POS-31374]: **POS-31374.** `transaction(fn)` on MongoDB takes no options for now. *Applies to:* MongoDB, on the runtime and on the context of a transaction. A timeout, a read concern and a write concern can be added later. Until then, read concern and write concern come from the settings of the client.

### Who does what

| Layer | Has |
| --- | --- |
| Driver | `beginTransaction()`, which gives a `MongoTransaction` with `execute`, `waitForStatements`, `commit` and `rollback`. `waitForStatements()` waits for the statements before it, and rejects if the transaction was rolled back. `rollback({ error })` records the error of a callback as the first failure. The driver owns the session, the order of requests, the first failure and the two `DRIVER.*` errors. Used directly, it also refuses work after the end, with `RUNTIME.TRANSACTION_CLOSED` |
| Runtime | `transaction(fn)`, on the runtime and on `tx`. It owns the transaction activities, the order of outer and inner transactions, the refusal of work after the end, and the errors `RUNTIME.TRANSACTION_COMMIT_FAILED`, `RUNTIME.TRANSACTION_SUSPENDED` and `RUNTIME.TRANSACTION_CLOSED` |

`rollback()` never rejects, and does nothing after a commit attempt or an abort. The driver sends the abort first, and then closes the cursors of open row streams, for at most one second. (While the transaction goes on, a stream that is stopped early has no such limit, because the next request must wait for its cursor.) When no primary can be reached, the abort waits for one as long as the client's `serverSelectionTimeoutMS` says, 30 seconds by default, so a failed statement, `rollback()` and a call whose `fn` threw reject only after that. When an abort cannot be delivered, the server ends the transaction at its time limit, so `RUNTIME.TRANSACTION_ROLLBACK_FAILED` does not occur on MongoDB.

## Consequences

- An application learns that its server is standalone from its first transaction, not from signing the contract.
- A function that opens its own transaction can be called with `tx`, as on SQL, and its work is stored together with the caller's or not at all.
- Code written for a SQL database that catches the failure of an inner transaction and goes on compiles on MongoDB, and works while nothing fails. At the first inner failure the whole transaction rejects.[^POS-67402]
- A transaction in which a duplicate is expected uses an upsert, or reads first. It cannot catch the error and go on.
- Each statement in a transaction is converted to BSON twice.
- Middleware sees MongoDB transactions as `transaction` activities, and a statement in one is finalized when the transaction ends.
- Every implementation of `MongoDriver` has `beginTransaction()`.
- `close()` on the runtime waits for open transactions. A transaction's callback, or a middleware hook of the transaction, that awaits `close()` never ends.

## Alternatives considered

- **The `mongodb` package's `withTransaction`.** It repeats whatever the callback does, and hides extra round trips (section 3).
- **An exported retry function.** It would be a permanent name for a few lines. It can be added later.
- **No `tx.transaction`.** The compiler would tell everybody at once that MongoDB cannot undo a part. Most libraries for MongoDB that we looked at refuse a transaction inside a transaction: [Mongoose](https://mongoosejs.com/docs/transactions.html) on the same session, [Entity Framework Core](https://www.mongodb.com/docs/entity-framework/v8.4/interact-data/transactions/), [Laravel](https://www.mongodb.com/docs/drivers/php/laravel-mongodb/current/transactions/), [Mongoid](https://github.com/mongodb/mongoid/blob/master/lib/mongoid/clients/sessions.rb) and [MikroORM](https://github.com/mikro-orm/mikro-orm/blob/master/packages/mongodb/src/MongoConnection.ts). [Spring](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/tx-propagation.html) joins the outer one by default, as we do. The usual way on MongoDB is to pass the open session to each function that takes part, and passing `tx` along works here too. Refusing would only take away that a function can say by itself that its writes belong together: every function that opens a transaction would need a second form for a caller that has one, and code shared with a SQL database would change. The reasons for refusing do not apply: no second transaction is started on the server, no inner work is stored by halves, and a failure is always reported (section 1).
- **Joining the outer transaction, and going on after a caught inner failure.** The work that the inner callback did before its failure would be stored, without the rest. ADR 326 rejects this.
- **A second, independent transaction for the inner call.** Its work would stay when the outer one is rolled back, and when both change one document, MongoDB refuses one of them.
- **Undoing the inner writes ourselves.** It needs a read before every write, and after a duplicate key the server has ended the whole transaction already.
- **Following the server on which errors end a transaction.** The same `catch` would lead to a commit after one error and to a rejection after another (section 2).
- **Refusing statements sent at the same time.** It would report the mistake instead of ordering the statements, but code that works on PostgreSQL would fail here for no benefit.
- **Asking the server what it is before each transaction.** It costs a round trip, and the server's refusal already says it.
- **`connection()` on the MongoDB runtime, as on SQL.** MongoDB has no held connections to give out, so a method on the runtime is enough.
