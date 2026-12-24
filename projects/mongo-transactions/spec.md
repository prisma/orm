# MongoDB transactions

Linear: [MongoDB GA: transactions](https://linear.app/prisma-company/project/P-TML-1221), TML-2875.

## Problem

A team on Prisma 6 has code that must change two documents together, such as moving stock from one product to another:

```ts
await prisma.$transaction(async (tx) => {
  await tx.product.update({ where: { id: from }, data: { stock: { decrement: 1 } } });
  await tx.product.update({ where: { id: to }, data: { stock: { increment: 1 } } });
});
```

It has nothing to port this to. The MongoDB client has no `db.transaction()`, and neither its runtime nor its driver knows about sessions. Our PostgreSQL client has one. Nested writes come after GA, and Prisma 8 never carries out `onDelete` on MongoDB, so for both we tell users to write the steps themselves, in a transaction.

## Outcome

```ts
await db.transaction(async (tx) => {
  await tx.orm.Product.where({ id: from }).updateFirst((p) => [p.stock.inc(-1)]);
  await tx.orm.Product.where({ id: to }).updateFirst((p) => [p.stock.inc(1)]);
});
```

Both changes are stored or neither is. What a developer knows about `db.transaction()` on PostgreSQL holds here, except for the differences below, which the `prisma-8` skill states.

## What we measured

MongoDB 8.2.6, driver 7.5.0, on 2026-12-24, with the plain driver:

| Case | Result |
| --- | --- |
| A duplicate key, a division by zero, an `$inc` by a string, `$out` | The server ends the transaction. The next statement and the commit fail with 251, `NoSuchTransaction`, **labelled `TransientTransactionError`**, although running it again fails the same way |
| An unknown pipeline stage | The statement is refused, but the transaction stays open and a commit succeeds |
| A value the driver cannot turn into BSON | Nothing is sent. The transaction stays open and commits |
| Two transactions update one document | The second fails at once: 112, `WriteConflict`, labelled `TransientTransactionError` |
| Four statements at the same time as the first of a transaction, 40 times | 118 of 160 fail with `ConflictingOperationInProgress` |
| Writes while reading a stream in batches, in one transaction | Works |
| `upsert` in a transaction, where another client inserted the key after it began | 112, `WriteConflict`, not a duplicate key |
| The URL says `readPreference=secondaryPreferred` | Every read in a transaction fails, unless the transaction itself asks for `primary` |
| Standalone server | Nothing is stored. A read says "Transaction numbers are only allowed on a replica set member or mongos". A write says to add `retryWrites=false`, which is wrong advice here |

## Design

### 1. The shape is PostgreSQL's

`db.transaction(fn)` runs `fn(tx)`, commits when it returns, and resolves with its result. When `fn` throws, nothing is stored and the call rejects with that error, unchanged. The client connects on first use, as for a query.

`tx` has the client's query members with the same types: `orm`, `mql`, `raw`, `enums`, `prepare`, `query` and `execute`. Everything run through them belongs to the transaction, and so does a prepared handle given `tx`. It also has `invalidated`, as on PostgreSQL. The type is `MongoTransactionContext<Contract>`. `db` is not assignable to it, so a function that takes one cannot be called outside a transaction.

A row stream read after the transaction ended fails with `RUNTIME.TRANSACTION_CLOSED`, by the decision that transaction-scoped streams are invalidated and not buffered (ADR 187).

### 2. A transaction has one level

`tx` has no `transaction`, in its type or its value. MongoDB has no savepoints. The record on nested transactions (ADR 326) rejects letting an inner call join the outer transaction, because the inner code loses its guarantee without being told. Leaving the member out keeps to that.

So a function that has to take part in a caller's transaction takes `tx`, and the outermost caller opens the transaction:

```ts
type Tx = MongoTransactionContext<Contract>;
async function createUser(tx: Tx, input: NewUser) { /* writes through tx */ }

await db.transaction((tx) => createUser(tx, input));
```

A function that calls `db.transaction()` itself, called inside another transaction, runs a second, independent transaction. It does not see the first one's uncommitted writes, and its writes stay when the first is rolled back. If both write one document, the later write fails with a write conflict. This is what `db.transaction()` inside `tx` does on PostgreSQL too, except that PostgreSQL waits for the lock.

### 3. A failed statement ends the transaction

When the server or the connection fails a statement, the transaction cannot be committed any more, whether or not the callback catches the error. MongoDB itself ends it for most errors but not for all, and a user cannot tell which. PostgreSQL does it for every error. So the driver keeps the first failure and applies one rule:

- The failed statement rejects with MongoDB's own error, unchanged.
- A later statement is not sent. It rejects with `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure.
- If the callback returns anyway, the driver aborts instead of committing, and `db.transaction()` rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. Its `cause` is `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure.

These are PostgreSQL's codes and its nesting of causes. The advice differs: PostgreSQL's says to use a nested transaction. Here it says to let the error through, and to check first or use `upsert` where a duplicate is expected.

It also hides MongoDB's error 251 from the user, which carries the label for "run it again" when that cannot help.

An error raised before anything is sent does not end the transaction: a codec that refuses a value, a value that is not BSON, an invalid argument.

### 4. We don't run the callback again

The callback runs once. The project intent rules out hidden repeats, and the callback may do more than write to the database. The record on resending statements (ADR 337) says that an application retries its own unit of work. Prisma 6 left it to the user as well.

MongoDB marks the errors after which the whole transaction may run again with the label `TransientTransactionError`. We pass its errors through, or keep them as `cause`, so the documentation gives this:

```ts
import { MongoError } from 'mongodb';

function canRunAgain(error: unknown): boolean {
  if (error instanceof MongoError && error.hasErrorLabel('TransientTransactionError')) return true;
  return error instanceof Error && canRunAgain(error.cause);
}
```

with a loop that stops after a few attempts. The rule in section 3 is what makes this correct: a duplicate key that the callback caught is not reported as one to run again.

**When the commit fails.** The driver sends a commit again once by itself after a network error, which MongoDB makes safe. If that fails too, nobody knows whether the transaction was stored. `RUNTIME.TRANSACTION_COMMIT_FAILED` then says so, and its cause carries `UnknownTransactionCommitResult`. The function above answers no, as it must, because a second run could apply the work twice.

Rejected: the driver's `withTransaction`, which repeats the callback for up to 120 seconds without telling anyone. An option that asks for retries can be added later without breaking anybody.

### 5. Statements in one transaction are sent one after another

`Promise.all([tx.orm.A.create(a), tx.orm.B.create(b)])` works on PostgreSQL, whose driver sends one statement at a time on a connection. MongoDB does not support parallel operations in a transaction, and most of them fail. So the driver sends them in the order they were called. It holds its place for one request, not for a whole row stream, so a loop that reads a stream and writes inside it does not block itself. The commit waits for the request in progress. A statement that has not reached the driver by then is refused with `RUNTIME.TRANSACTION_CLOSED`, as on SQL.

### 6. A standalone server is refused with the reason

A transaction never runs without one. On a standalone server the first statement rejects with `DRIVER.TRANSACTION_UNSUPPORTED`. The message says that transactions need a replica set or a sharded cluster. The fix says that a replica set of one member is enough for development, and how to start it. The server's error is the `cause`.

The driver recognises the server's refusal and sends nothing extra. A callback that sends no statement succeeds, since there was nothing to protect.

The contract does not have to require a capability, unlike on SQL (ADR 335). There it exists because some connections cannot hold a transaction open; our one MongoDB driver always can. Whether the *server* is a replica set could be checked when signing, but that needs a new kind of refusal in the framework, which this work may not add. A check that only warns can come later.

### 7. Settings

- Reads use the primary, whatever the URL says. MongoDB allows nothing else.
- Read concern and write concern come from the client's settings, such as the URL.
- `db.transaction()` takes no options. Isolation levels do not exist on MongoDB, and the server ends a transaction after 60 seconds by default. A timeout, read concern and write concern can be added later.

### 8. Middleware sees a transaction

A transaction is an activity of kind `transaction`, as the record on activities (ADR 271) defines it. Its statements are its children, have `ctx.scope === 'transaction'`, and are finalized when it ends, with its outcome by that record's table. The framework already provides this; nothing in it changes.

### 9. `upsert`

Outside a transaction, `upsert` sends its command a second time after a duplicate-key error. Inside one it does not, and the duplicate-key error reaches the caller. A second attempt would never be sent, and its error would hide the real one. In a race with another writer MongoDB reports a write conflict here, which section 4 covers. The ORM asks the executor it runs on whether it is in a transaction.

### 10. Closing

`db.transaction()` after `db.close()` rejects with `DRIVER.NOT_CONNECTED`. Closing a client while a transaction is open rolls that transaction back: its next statement or its commit rejects. This also holds when the application passed its own `mongoClient`, which stays open. Sessions always end.

### How the layers divide it

| Layer | Has |
| --- | --- |
| Driver | `beginTransaction()` on `MongoDriver`, which gives a `MongoTransaction` with `execute`, `commit` and `rollback`. It owns the session, the order of requests, the first failure and the two `DRIVER.*` errors |
| Runtime | `MongoRuntime.transaction(fn)`. It owns the activity, the guard on ended transactions, and the two `RUNTIME.*` errors |
| Client | `db.transaction(fn)`, which adds the client's members to the runtime's context |

SQL reaches the same through `connection()` and a function `withTransaction(runtime, fn)`. MongoDB has no held connections, so a method on the runtime is enough.

## Non-goals

- Retrying, a timeout, read and write concern as options.
- Transactions around migrations (TML-2282).
- Change streams.
- The array form `$transaction([a, b])`. PostgreSQL has none either.
- A local replica set for development (TML-2313) and the published docs, which project 4.1 owns. We update the skill, the scaffold's quick reference and the package README.

## Acceptance criteria

Against a real replica set unless it says otherwise.

1. Two writes in different collections are both stored on success, and neither after a throw. The throw's error arrives unchanged. The callback's result is returned with its type.
2. A read in the transaction sees its writes. A read outside does not, until the commit.
3. Each of the nine commands, a pipeline of `db.mql`, a `db.raw` command and a prepared handle take part in the transaction: rolled back or invisible outside.
4. After a caught duplicate key, and after a caught unknown pipeline stage, nothing is stored, a later statement is not sent, and the errors and causes are those of section 3. After a caught codec error or value that is not BSON, the transaction commits.
5. Two transactions that update one document: the second rejects with MongoDB's error. The documented retry loop completes both. The same loop does not run again after a caught duplicate key, or when the commit's result is unknown.
6. `Promise.all` of ten first statements succeeds and commits. A write inside a loop over a stream of several batches completes.
7. On a standalone server, a read and a write as first statement each reject with `DRIVER.TRANSACTION_UNSUPPORTED`, nothing is stored, and catching the error does not make `db.transaction()` resolve.
8. A client whose URL says `readPreference=secondaryPreferred` can read and write in a transaction.
9. A stream read after the transaction ended, a statement on a kept `tx`, and one not awaited reject with `RUNTIME.TRANSACTION_CLOSED`.
10. Middleware receives the transaction and its statements as section 8 says, for commit, rollback, a rejected commit and a caught failure. A hook that refuses the transaction's start leaves no session open.
11. Section 10 holds for a URL and for the application's own `mongoClient`, and no session is left open in any case above.
12. `upsert` in a transaction rejects with the duplicate-key error itself.
13. Type tests: `tx`'s query members have the types of `db`'s, `tx.transaction` does not exist, and `db` is not accepted as a `MongoTransactionContext`.
14. Documents: a decision record for sections 2 to 6; ADRs 271 and 326, "10. MongoDB Family", "4. Runtime & Middleware Framework", the error reference, the user promise, the skill, the READMEs and the scaffold's quick reference no longer say that MongoDB has no transactions. The skill maps Prisma 6's `P2034` to section 4.

## Constraints and assumptions

- No change in `packages/1-framework`.
- Names follow the client API project: `db.orm.User`, `db.mql`, `db.query(plan)`.
- **Riskiest assumption:** sending requests in order, with streams open, neither blocks nor reorders. The first slice starts with criterion 6.
- We have not tried a sharded cluster or Atlas. Project 5.1 does; it needs a transaction in its trial.
