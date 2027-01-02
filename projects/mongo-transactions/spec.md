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
  const taken = await tx.orm.Product.where({ id: from }).updateFirst((p) => [p.stock.inc(-1)]);
  const given = await tx.orm.Product.where({ id: to }).updateFirst((p) => [p.stock.inc(1)]);
  if (taken === null || given === null) throw new Error('No such product');
});
```

Both changes are stored or neither is. What a developer knows about `db.transaction()` on PostgreSQL holds here, except for the differences below, which the `prisma-8` skill states.

The check in the example is not decoration. Prisma 6's `update` throws when nothing matches, and that rolled the transaction back. Prisma 8's `updateFirst` returns `null` on every database, so a port that leaves the check out takes stock from one product and gives it to none.

## What a port from Prisma 6 needs

The skill gets this table, and an agent that has only the skill must be able to port the example:

| Prisma 6 | Prisma 8 on MongoDB |
| --- | --- |
| `$transaction(async (tx) => …)` | `db.transaction(async (tx) => …)` |
| `tx.x.update(…)` that throws `P2025` | `updateFirst(…)`, and throw if it returns `null` |
| `$transaction([a, b])` | The callback form, with each call awaited on `tx` |
| `timeout`, `maxWait` | None. Prisma 6 stopped a callback after 5 seconds by default; now only the server's limit applies, 60 seconds by default |
| `isolationLevel` | None, and Prisma 6 had none on MongoDB either |
| `Prisma.TransactionClient` | `MongoTransactionContext<Contract>` |
| `P2034` | The error `WriteConflict` (112), and the loop in section 4 |
| `prisma.$transaction` inside a callback | `db.transaction` inside a callback: in both, a second, independent transaction |

**What replaces `onDelete`.** Prisma 8 never carries it out, and the Prisma 6 reader's warning sends users here:

- *Cascade:* delete the posts, then the user. *SetNull:* set `authorId` to `null` on the posts, then delete the user.
- *Restrict:* count the posts, throw if there are any, then delete the user.

A transaction alone does not protect any of the three. Another client can add a post after the first step, and both transactions commit, because they write different documents. That leaves a post without its user, as measured below. They conflict only if adding a post also changes the user:

```ts
await db.transaction(async (tx) => {
  const author = await tx.orm.User.where({ id }).updateFirst((u) => [u.postCount.inc(1)]);
  if (author === null) throw new Error('No such user');
  await tx.orm.Post.create({ title, authorId: id });
});
```

Then one of the two gets a write conflict, runs again, and sees the other's work. It must be a real change: setting a field to the value it has does not conflict. And it protects only if every place that gives a user a post does it, which the skill says too. Prisma 6 checked in its own engine and not in the database.

The skill also says when one document is enough and no transaction is needed, and to keep emails and payments out of the callback.

## What we measured

On 2026-12-24 with driver 7.5.0, without Prisma. Servers 7.0.50, 8.0.40, 8.2.6 and 9.0.9 all behaved this way; the rows on the outer client and on URL settings ran on 8.2.6 only:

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
| The callback writes with the outer client, not the transaction, to a document the transaction changed | The write waits until the server ends the transaction at its time limit. Then it is stored on its own, and the transaction is lost, with an error labelled `TransientTransactionError` |
| The URL says `w=0`, or a read concern of `available` or `linearizable` | Every transaction fails, with a clear message. `majority`, `snapshot`, `w=1` and `retryWrites=false` work |
| One transaction finds no posts and deletes the user, another adds a post for that user | Both commit, in either order. Also when the second one updates the user without changing it. When it increments a field of the user, the later one fails with `WriteConflict` |
| The seven kinds of reads and writes in a database called `admin` | All work. The limit in #7967 is from 2021 and is gone on these versions, on a replica set. A sharded cluster is untested |

## Design

### 1. The shape is PostgreSQL's

`db.transaction(fn)` runs `fn(tx)`, commits when it returns, and resolves with its result. When `fn` throws, nothing is stored and the call rejects with that error, unchanged. The client connects on first use, as for a query.

`tx` has the client's query members with the same types: `orm`, `mql`, `raw`, `enums`, `prepare`, `query` and `execute`, and `transaction` for an inner transaction (section 2). Everything run through them belongs to the transaction, and so does a prepared handle given `tx`. It also has `invalidated`, as on PostgreSQL. `tx.orm` serves the custom collection classes that `db.orm` serves, once those exist. The type is `MongoTransactionContext<Contract>`. `db` is not assignable to it, so a function that takes one cannot be called outside a transaction.

A row stream read after the transaction ended fails with `RUNTIME.TRANSACTION_CLOSED`, by the decision that transaction-scoped streams are invalidated and not buffered (ADR 187).

### 2. An inner transaction is a part of the outer one

`tx` has `transaction(fn)`, and its callback gets a context of the same type, so transactions nest to any depth. A function that opens its own transaction can be called with `db` or with `tx`:

```ts
async function createUser(db: Pick<Db, 'transaction'>, input: NewUser) {
  return db.transaction(async (tx) => { /* writes through tx */ });
}

await db.transaction((tx) => createUser(tx, input));
```

MongoDB has no savepoints and cannot undo a part of a transaction. So when an inner transaction fails, the whole one is rolled back, also when the caller catches the error. What happens in each case is in section 1 of ADR 357.

A function that calls `db.transaction()` itself, called inside another transaction, runs a second, independent transaction. It does not see the first one's uncommitted writes, and its writes stay when the first is rolled back. If both write one document, the later write fails with a write conflict. Prisma 6 and our PostgreSQL client do the same, except that PostgreSQL waits for the lock.

**Using `db` instead of `tx` inside the callback** is the likeliest mistake, and no type prevents it. The write is not part of the transaction, and on a document the transaction changed it blocks, as measured above. Finding it at run time would need ambient context, which ADR 271 rejects. The skill lists it first among the mistakes, with its symptoms: a transaction that hangs for a minute, or, inside the retry loop of section 4, for several minutes while the stray write is applied once per attempt. It says to look for the `db` call before adding retries.

### 3. A failed statement ends the transaction

When a statement fails after it was sent, the transaction cannot be committed any more, whether or not the callback catches the error. MongoDB itself ends the transaction for most errors but not for all, and a user cannot tell which. PostgreSQL does it for every error. So the driver applies one rule:

- The failed statement rejects with MongoDB's own error, unchanged. The driver aborts the transaction at once, which also releases what it holds, and keeps this error.
- A later statement is not sent, and an open stream does not fetch its next batch. Both reject with `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure.
- If the callback returns anyway, `db.transaction()` rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. Its `cause` is `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure. The message says that nothing was stored.

The last point is exactly what PostgreSQL gives. The second differs: there the server refuses the later statement with its own error, `25P02`. MongoDB's own error for that, 251, carries the label for "run it again" when that cannot help, so we do not pass it on. The error reference describes this second use of the code.

The advice in the error differs too. PostgreSQL's says to use a nested transaction. Here it says to let the error through and, where a duplicate is expected, to use `upsert`, or to read first. Either can still meet a write conflict when another client writes the same key, which section 4 covers.

An error that was certainly raised before anything was sent does not end the transaction: a codec that refuses a value, a value that is not BSON, an argument the driver refuses. Every other error of the statement does, including a lost connection.

**Reading a result is not part of the statement.** The server may accept a write and return a document that does not fit the contract. The statement then succeeded, so the transaction stays open, and a callback that catches the error can commit. `RUNTIME.DECODE_FAILED` says so with `write: 'in-transaction'`, a value the project on document reads left to us: the write is kept only if the transaction commits, and letting the error leave the callback rolls it back. The same holds for an error that middleware throws after the statement.

### 4. We don't run the callback again

The callback runs once. The project intent rules out hidden extra round trips, the callback may do more than write to the database, and our PostgreSQL client and Prisma 6 leave it to the application. MongoDB's documentation recommends its `withTransaction`, which does run the callback again, for up to 120 seconds. We follow MongoDB in saying which errors allow it, and leave the decision to the application.

MongoDB marks those errors with the label `TransientTransactionError`. We pass its errors through, or keep them as `cause`, so the documentation gives this, in full:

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

await withRetries(() => db.transaction(async (tx) => { /* … */ }));
```

It asks for the method and not for the driver's class `MongoError`. An application that passes Mongoose's connection can have two copies of the driver, and the class of one does not match errors of the other: the loop would silently never repeat. For the same reason our own driver and runtime recognise the driver's errors by name, code and label, never by class. `/bson` needs no new export.

Section 3 is what makes this correct: a duplicate key that the callback caught is not reported as one to run again.

**When the commit fails,** the application must know whether anything was stored:

- **Nothing was stored** if, and only if, the `cause` is `DRIVER.TRANSACTION_ROLLED_BACK`. The driver gives it in three cases only: a statement had failed, an inner transaction had failed or was still open, or the commit's error has the label `TransientTransactionError`, with which MongoDB says that the transaction is gone, for example at its time limit, and not the label `UnknownTransactionCommitResult`. Its own `cause` is the first failure, or the commit's error.
- **Unknown** with any other `cause`, whatever its label. Usually the connection failed, and the driver has then already sent the commit a second time, which MongoDB makes safe. It also happens when the replica set does not confirm the write in time, or cannot meet the write concern. MongoDB gives that last error no label, although the transaction may be stored. The message says that the transaction may have been stored, and to read the data before running it again. `canRunAgain` answers no.

Both reject with `RUNTIME.TRANSACTION_COMMIT_FAILED`, as on PostgreSQL, and the code of the `cause` tells them apart.

Rejected: an exported function in place of the example. It would be a permanent name for a few lines, and it can be added later, as can an option that asks for retries. Retrying by default could not be added or removed later.

### 5. Requests in one transaction are sent one after another

`Promise.all([tx.orm.A.create(a), tx.orm.B.create(b)])` works on PostgreSQL, whose driver sends one statement at a time on a connection. MongoDB does not support parallel operations in a transaction, and most of them fail. So the driver sends requests in the order they reach it; middleware and codecs run first, so that can differ from the order of the calls. It holds its place for one request, not for a whole row stream, so a loop that reads a stream and writes inside it does not block itself.

A commit takes its place in the same order. Requests that reached the driver before it are sent first, and if one of them fails, the commit fails. A statement that has not reached the driver by then is refused with `RUNTIME.TRANSACTION_CLOSED`, as on SQL.

ADR 326 rejects making sibling *savepoints* wait for each other, because sharing them is a bug that waiting would hide. That is about undoing the wrong work. Plain statements queue on PostgreSQL, and they queue here.

### 6. A standalone server is refused with the reason

A transaction never runs without one. On a standalone server the first statement rejects with `DRIVER.TRANSACTION_UNSUPPORTED`. The message says that transactions need a replica set or a sharded cluster. The fix says that a replica set of one member is enough for development, and how to start it. The server's error is the `cause`.

The driver recognises the server's refusal and sends nothing extra. A callback that sends no statement succeeds, since there was nothing to protect.

The contract does not require a capability, as it does on SQL (ADR 335). There the key says what the connection provides, and every MongoDB connection we have provides it. Here the missing thing is a property of the server. ADR 335 names this very case and says that refusing it when signing needs a new kind of refusal in the framework, which this work may not add. The price is that a developer learns it from the first transaction and not before. A warning can be added later; a requirement could not, because it would stop applications that work.

### 7. Settings

- Reads use the primary, whatever the URL says. MongoDB allows nothing else.
- Read concern and write concern come from the client's settings, such as the URL. MongoDB refuses a transaction with `w=0`, or with a read concern other than `local`, `majority` or `snapshot`. Its message is clear, so we pass it on.
- `db.transaction()` takes no options, and a second argument does not compile. Isolation levels do not exist on MongoDB, and the server ends a transaction after 60 seconds by default. A timeout, read concern and write concern can be added later.

### 8. Middleware sees a transaction

A transaction is an activity of kind `transaction`, as the record on activities (ADR 271) defines it. Its statements are its children, have `ctx.scope === 'transaction'`, and are finalized when it ends, with its outcome by that record's table. The framework already provides this; nothing in it changes.

### 9. `upsert`

Outside a transaction, `upsert` sends its command a second time after a duplicate-key error. The client API project left it to us to let the error through inside one, and we do. A second attempt could not be sent, and its error would hide the real one. In a race with another writer MongoDB reports a write conflict here.

The runtime has no public member that says whether it is in a transaction, because nothing needs to ask. Every exported member stays for good, and whoever implements `MongoRuntime` would have to write it. If nested writes need the answer later, the runtime can give it internally, as it does for prepared statements.

### 10. Closing

`db.close()` refuses new work and waits for transactions that are open, whose callbacks can still send statements and commit. PostgreSQL's client waits in the same way. An application's own `mongoClient` stays open afterwards. `db.transaction()` after `db.close()` rejects with `DRIVER.NOT_CONNECTED`. Sessions always end.

### How the layers divide it

| Layer | Has |
| --- | --- |
| Driver | `beginTransaction()` on `MongoDriver`, which gives a `MongoTransaction` with `execute`, `answered`, `commit` and `rollback`. `answered()` waits for the statements before it, and rejects if the transaction was rolled back. `rollback({ error })` records a callback's error as the first failure. It owns the session, the order of requests, the first failure and the two `DRIVER.*` errors. Used directly, it also refuses work after the end, with `RUNTIME.TRANSACTION_CLOSED`. `rollback()` after a commit attempt or an abort does nothing, because the `mongodb` package throws then |
| Runtime | `MongoRuntime.transaction(fn)`, whose callback gets a `MongoRuntimeTransactionContext`. It owns the activities, the order of outer and inner transactions, the guard on ended transactions, and the errors `RUNTIME.TRANSACTION_COMMIT_FAILED`, `RUNTIME.TRANSACTION_SUSPENDED` and `RUNTIME.TRANSACTION_CLOSED`. `RUNTIME.TRANSACTION_ROLLBACK_FAILED` does not occur: an abort that cannot be sent is not an error, since the server then ends the transaction itself |
| Client | `db.transaction(fn)`, which adds the client's members to the runtime's context, at every depth |

SQL reaches the same through `connection()` and a function `withTransaction(runtime, fn)`. MongoDB has no held connections, so a method on the runtime is enough. The runtime that `db.runtime()` gives keeps `transaction`, as SQL's keeps `connection()`, so that code which receives only a runtime can open a transaction, and `mongoOrm` can be built on it.

## Non-goals

- Retrying, a timeout, read and write concern as options of one transaction. Prisma 6 users asked for the last two (#26740, #16360, #11939). The URL sets them for the client today, and an option only adds.
- Transactions around migrations (TML-2282).
- Change streams.
- The array form `$transaction([a, b])`. PostgreSQL has none either.
- An `update` that throws when nothing matches. It would be for every database.
- A local replica set for development (TML-2313) and the published docs, which project 4.1 owns. We update the skill, the scaffold's quick reference and the package README.

## Acceptance criteria

Against a real replica set unless it says otherwise.

1. Two writes in different collections are both stored on success, and neither after a throw. The throw's error arrives unchanged. The callback's result is returned with its type.
2. A read in the transaction sees its writes. A read outside does not, until the commit.
3. Each of the nine commands, a pipeline of `db.mql`, a `db.raw` command and a prepared handle take part in the transaction: rolled back or invisible outside.
4. After a caught duplicate key, and after a caught unknown pipeline stage, nothing is stored, a later statement is not sent, the document is free for other writers at once, and the errors and causes are those of section 3. After a caught codec error, a value that is not BSON, or a returned document that does not fit the contract, the transaction commits.
5. Two transactions that update one document: the second rejects with MongoDB's error. The documented retry loop completes both. The same loop does not run again after a caught duplicate key, or when the commit's result is unknown. It does after the server ended the transaction at its time limit. It also works when the application passes a `mongoClient` from another copy of the driver. The two causes of section 4 are told apart by code, also for a write concern that cannot be met (`w=2` on one member).
6. `Promise.all` of ten first statements succeeds and commits. A failing statement that was not awaited, but had reached the driver, stops the commit. A write inside a loop over a stream of several batches completes.
7. On a standalone server, a read and a write as first statement each reject with `DRIVER.TRANSACTION_UNSUPPORTED`, nothing is stored, and catching the error does not make `db.transaction()` resolve.
8. A client whose URL says `readPreference=secondaryPreferred` can read and write in a transaction.
9. A stream read after the transaction ended, a statement on a kept `tx`, and one not awaited reject with `RUNTIME.TRANSACTION_CLOSED`.
10. Middleware receives the transaction and its statements as section 8 says, for commit, rollback, a rejected commit and a caught failure. A hook that refuses the transaction's start leaves no session open.
11. A transaction open when `db.close()` is called completes, and `close()` resolves after it. Section 10 holds for a URL and for the application's own `mongoClient`, and no session is left open in any case above.
12. `upsert` in a transaction rejects with the duplicate-key error itself.
13. Type tests: a second argument to `db.transaction` is refused, `tx`'s query members have the types of `db`'s, `tx.transaction` exists, refuses a second argument and gives its callback a context of the same type as `tx`, and `db` is not accepted as a `MongoTransactionContext`.
14. Documents: a decision record for sections 2 to 6; ADRs 271, 326 and 335, "10. MongoDB Family", "4. Runtime & Middleware Framework", the error reference, the user promise, the skill, the READMEs and the scaffold's quick reference no longer say that MongoDB has no transactions. The skill has the porting table, the loop of section 4 and the mistake of section 2, and says to put the loop around the outermost transaction only. Where it introduces `tx.transaction`, it warns that "try this, and go on if it fails" loses everything on MongoDB. A fresh agent with only the skill ports the Prisma 6 example, and its result keeps the stock right when a product is missing. The forms that replace `onDelete` pass a test with a post added at the same time.
15. Criteria 4, 5, 6, 7, 12 and 16 also pass once on servers 7.0 and 9.0.
16. An inner transaction, `tx.transaction(fn)`, behaves as section 1 of ADR 357 says. In every case but the first and the last, nothing is stored:
    - It succeeds, also two levels deep: its work is stored when the outermost transaction commits, and not if that one fails.
    - Its callback throws, also before it sent anything: the whole transaction is rolled back at once, and the inner call rejects with that error, unchanged.
    - The outer callback catches that error. If it sends another statement, this rejects with `DRIVER.TRANSACTION_ROLLED_BACK`, whose `cause` is the first failure. If it returns, the outer call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`.
    - The inner callback catches the error of a failed statement and returns: the inner call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`, and the transaction is over.
    - A callback returns while an inner transaction is open: its call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`, with `DRIVER.TRANSACTION_ROLLED_BACK` and then `RUNTIME.TRANSACTION_SUSPENDED` as causes. If the callback throws instead, its call rejects with that error.
    - Work sent on `tx` while an inner transaction is open rejects with `RUNTIME.TRANSACTION_SUSPENDED`. If that error is caught where it occurs, the transaction can go on and commit.

## Constraints and assumptions

- No change in `packages/1-framework`.
- Names follow the client API project: `db.orm.User`, `db.mql`, `db.query(plan)`.
- **Riskiest assumption:** sending requests in order, with streams open, neither blocks nor reorders. The first slice starts with criterion 6.
- **Not tried: Atlas, a sharded cluster, and a change of primary during a transaction.** Project 5.1 covers those deployments, and its trial has to include transactions before GA.
- The driver and server versions project accepts version 8 of the driver, and runs these tests with it.
