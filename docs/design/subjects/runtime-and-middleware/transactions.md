---
type: Subject Page
title: "Transactions"
description: "What a transaction of the application can be told, what its savepoints do, and what happens to it and its connection if a commit, a rollback or a timeout goes wrong. For example: a nested transaction is always a savepoint, and never joins the outer one. When a transaction commits and rolls back is explained on Runtime and middleware."
x-presents: [POS-10959]
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Transactions

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

`db.transaction(fn)` runs the queries in `fn` in one transaction, so that all of their changes are stored or none. The transaction commits when `fn` has finished, and rolls back when it throws ([Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-your-function-has-finished-and-rolls-back-when-it-throws)). This page says what can be set for a transaction, how transactions nest, and what happens when something goes wrong. It speaks of SQL databases.

A transaction is a state of one connection to the database. What runs on this connection while the transaction is open belongs to it, and what runs on another connection doesn't. Much of this page follows from that: why all queries go through `tx`, why a savepoint concerns everything that is sent in the meantime, and why a connection is destroyed if nobody knows whether its transaction has ended.

`db.transaction` is available only if the contract lists the [capability](../databases/capabilities.md) `conn.interactiveTransactions`.[^POS-46193] The lists that Prisma ORM supplies for its drivers, such as `postgresDriver`, contain it.

[^POS-46193]: **POS-46193.** `db.transaction` must be available only if the contract lists the capability `conn.interactiveTransactions`. *Applies to:* Every client on a SQL database. Otherwise the call is a type error if TypeScript knows the type of the contract, and is refused at run time. The lists that Prisma ORM supplies for its drivers, such as `postgresDriver`, contain it.

## In a transaction, queries are written on `tx` in the same way as on `db`

On `tx`, there are the ORM client with the application's own collection classes, the query builder, raw SQL, `query`, `execute` and `prepare`.[^POS-51576] They have the same types as on `db`.[^POS-81385] So a function that takes `tx` is written like any other.

[^POS-51576]: **POS-51576.** In a transaction, `tx` must offer the ORM client with the application's own collection classes, the query builder, raw SQL, `query`, `execute` and `prepare`. *Applies to:* Every transaction that is started with `db.transaction`, on SQL databases, and every nested one.
[^POS-81385]: **POS-81385.** What `tx` offers for queries must have the same types as on `db`, so that a function that takes `tx` is written like any other. *Applies to:* Every transaction that is started with `db.transaction`, on SQL databases. *Why:* [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-your-function-has-finished-and-rolls-back-when-it-throws)

`tx` can't be closed, and has no `runtime()`, because both concern the client and not this transaction.[^POS-26526]

[^POS-26526]: **POS-26526.** `tx` must have neither `close` nor `runtime()`, because both concern the client and not the transaction. *Applies to:* Every transaction that is started with `db.transaction`, on SQL databases.

Inside the function, all queries have to go through `tx`.[^POS-27620] What happens to one that is sent through `db` depends on the client:

[^POS-27620]: **POS-27620.** Inside the function passed to `db.transaction`, all queries have to go through `tx`. *Applies to:* SQL databases. A query sent through `db` runs outside of the transaction if the client's pool has another connection. If the pool has only one, it waits for it and fails. On SQLite, where the driver opens a connection of its own for each transaction, it also runs outside, and a write can fail because the open transaction keeps the database locked. On a PostgreSQL client with a single connection and no pool, which is a connection of the serverless client or a client that was given a single client of the library `pg`, it runs inside the transaction, or waits forever if it needs a connection of its own. *Why:* [Creating and closing a client](client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request)

- **If it can have several connections,** as with a pool of more than one or on SQLite, the query runs on another one, and isn't rolled back with the transaction. On SQLite, a write can fail there, because the open transaction keeps the database locked.
- **If its pool has only one,** the query waits for that of the transaction, and fails when the time limit for getting one has passed.
- **If it has a single connection and no pool,** as on a connection of the serverless client or with a single client of the library `pg`, the query runs inside the open transaction. The runtime can't see this. So middleware is told that a change was committed before the transaction has committed.[^POS-60481] A call that needs a connection of its own, such as a write of the ORM client with several statements, waits forever instead.

[^POS-60481]: **POS-60481.** If a query is sent through `db` while a transaction is open on the only connection of a client without a pool, middleware is told that its change was committed before the transaction has committed. *Applies to:* PostgreSQL, on a connection of the serverless client or on a client that was given a single client of the library `pg`. The runtime can't see that the query runs in the transaction. *Why:* [Writing a middleware](writing-middleware.md#activityfinalized-reports-whether-the-changes-were-committed-were-rolled-back-or-whether-this-is-unknown)

## The isolation level and the timeout can be set for one transaction, or for all that the application starts

The application sets the isolation level and the timeout for the client, with `transactionOptions`, or for a single call:

```ts
import postgres, { IsolationLevel } from '@prisma/orm-postgres/runtime';

const db = postgres({
  contract,
  url,
  transactionOptions: { isolationLevel: IsolationLevel.RepeatableRead, timeout: 5000 },
});

await db.transaction(async (tx) => { /* … */ }, { isolationLevel: IsolationLevel.Serializable });
```

The settings of a call win over those of the client.[^POS-75110] If neither names an isolation level, the one of the database applies.[^POS-70653] If neither names a timeout, there is none.[^POS-13081]

[^POS-75110]: **POS-75110.** The isolation level and the timeout of a single call of `db.transaction` must win over those of the client. *Applies to:* SQL databases. With `timeout: null`, a call turns off the client's timeout.
[^POS-70653]: **POS-70653.** If neither the call nor the client names an isolation level, the transaction must use the one of the database. *Applies to:* Transactions that the application starts with `db.transaction`, on SQL databases.
[^POS-13081]: **POS-13081.** A transaction must have no timeout unless the call or the client names one. *Applies to:* Every transaction on SQL databases. The client's timeout doesn't apply to a transaction that the ORM client opens by itself, nor to one that is begun on a connection by hand.

The options of the client apply only to transactions that the application starts with a function, as here.[^POS-54196] A transaction that the ORM client opens by itself for a write doesn't use them, and neither does one that is begun on a connection by hand. Which levels each database has is in the [reference](../../../reference/transaction-options.md).

[^POS-54196]: **POS-54196.** The client's `transactionOptions` must apply only to transactions that the application starts with a function. *Applies to:* SQL databases. A transaction that the ORM client opens by itself for a write doesn't take them over, and neither does one that is begun on a connection by hand.

## A transaction can't be committed any more once its timeout has passed

The timeout runs from the beginning of the transaction until the commit is sent.[^POS-81548] If it passes before that, `tx` accepts nothing more, the connection is destroyed, and `db.transaction` fails.[^POS-41603] So the transaction can't be committed any more, whatever the function still does.

[^POS-81548]: **POS-81548.** The time of a transaction's timeout must begin when the transaction has begun, and end when the commit is sent. *Applies to:* Every transaction with a timeout, on SQL databases. The wait for a connection isn't counted.
[^POS-41603]: **POS-41603.** If the timeout of a transaction runs out, `tx` must accept nothing more, the connection must be destroyed, and `db.transaction` must fail. *Applies to:* Every transaction with a timeout, on SQL databases. So it can't be committed any more.

If a transaction runs into its timeout, the call may fail only later.[^POS-14692] The function isn't stopped, because JavaScript can't be interrupted from outside, and what it does elsewhere, such as sending an email, goes on.[^POS-85996] Nor is a statement cancelled that is just running in the database. If the function blocks the process, the error comes later. The wait for a connection isn't counted.

[^POS-14692]: **POS-14692.** The timeout of a transaction is no promise that the call fails exactly at that moment. *Applies to:* SQL databases. The error comes later, for example, if the function blocks the process.
[^POS-85996]: **POS-85996.** When the timeout of a transaction runs out, the function isn't stopped, and a statement that is running in the database isn't cancelled. *Applies to:* SQL databases.

## A nested transaction is always a savepoint

`tx.transaction(fn)` opens a *savepoint*, a point in the transaction to which the database can return.[^POS-10959] If `fn` returns, its changes belong to the outer transaction, and are stored when that one commits.[^POS-39316] If it throws, they are undone, and the caller gets the error.[^POS-52538] The outer transaction can then go on, unless [undoing them has failed](#if-the-state-of-a-connection-is-unknown-the-connection-is-destroyed).

[^POS-10959]: **POS-10959.** A transaction that is started in another one, with `tx.transaction`, must always run in a savepoint, and never join the outer one. *Applies to:* SQL databases, to any depth. There is no option to choose otherwise. *Why:* [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-your-function-has-finished-and-rolls-back-when-it-throws)
[^POS-39316]: **POS-39316.** The changes of a nested transaction must belong to the outer one when its function has returned and its savepoint is released, and be stored only when the outermost one commits. *Applies to:* SQL databases. If the savepoint can't be released, its changes are undone, the nested call fails with `RUNTIME.TRANSACTION_COMMIT_FAILED`, and the outer transaction can go on. On PostgreSQL, this happens if a statement in the nested transaction has failed and its function has caught the error and returned. If undoing the changes fails, too, the whole transaction is closed.
[^POS-52538]: **POS-52538.** If the function of a nested transaction throws, only its own changes must be undone, the caller must get the error, and the outer transaction can go on. *Applies to:* SQL databases. If undoing them fails, for example because the database has ended the whole transaction, the whole transaction is closed. *Why:* [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-your-function-has-finished-and-rolls-back-when-it-throws)

```ts
await db.transaction(async (tx) => {
  await tx.orm.public.User.where({ id: newId }).updateFirst({ country });
  await tx
    .transaction((inner) => mergeUsers(inner, oldId, newId))
    .catch(reportToSupport);
});
```

If the users can't be merged here, the new country is still stored.

**It never joins the outer transaction.**[^POS-10959] Whoever opens a transaction expects that its changes are applied together. If it were joined, and the caller handled an error of it, the changes made before the error would stay and be committed. There is no option for this either, because every caller would have to understand it.[^POS-10959]

**It takes no options.**[^POS-95607] The isolation level can't change within a transaction, and the timeout of the outer one covers it already. If Prisma ORM accepted the options and ignored them, the caller would get something else than they have asked for ([ADR 326](../../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)).

[^POS-95607]: **POS-95607.** A nested transaction must take no isolation level and no timeout. *Applies to:* SQL databases. An activity of a package, whose `transaction` has options because it can also begin a transaction, refuses them at run time if a transaction is open already.

**A write of the ORM client with several statements gets a savepoint, too,** if a transaction is open.[^POS-58876] So a call that fails leaves nothing behind.

[^POS-58876]: **POS-58876.** If the application has already opened a transaction, the ORM client must run a write that takes several statements in a savepoint of it. *Applies to:* Every such write on SQL databases. If it fails, the application's transaction can go on, unless the database has ended the whole transaction, as MySQL does after a deadlock. *Why:* [The ORM client](../queries/orm-client.md#a-write-that-takes-several-statements-runs-in-one-transaction), [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-your-function-has-finished-and-rolls-back-when-it-throws)

## While a savepoint is open, the outer transaction refuses other statements and a second savepoint

While a savepoint is open, a statement sent on the outer `tx` is refused with an error, and so is a second savepoint beside the first one.[^POS-93839] A savepoint applies to everything that runs on the connection, so the statement would be undone with it, although it has nothing to do with it. Prisma ORM doesn't make them wait for each other, because the statements would then run in another order than the code shows.

[^POS-93839]: **POS-93839.** While a savepoint is open, a statement on the outer `tx` and a second savepoint beside the first one must be refused with an error, and not made to wait. *Applies to:* SQL databases. The savepoint of a write of the ORM client that takes several statements counts, too, and a statement sent on the connection of the transaction is refused in the same way. The outer transaction can't be committed or rolled back in order while a savepoint is open. It ends then only by its timeout, or because its connection is released or destroyed.

Calls on the same `tx` have to be awaited one after the other if one of them is a nested transaction or a write of the ORM client with several statements.[^POS-38233] If they are started at once, as with `Promise.all`, the others can be refused. The error of one that was refused usually makes the function throw while the write is still running. Its savepoint is then still open, so the transaction can't be rolled back in order: it fails, and the connection is destroyed. The same happens if the function returns without having awaited a nested transaction.[^POS-20246]

[^POS-20246]: **POS-20246.** If the function of a transaction returns or throws while a savepoint in it is still open, the transaction must fail, and its connection must be destroyed. *Applies to:* SQL databases, for example after `Promise.all` with a write of the ORM client that takes several statements.
[^POS-38233]: **POS-38233.** Calls on the same `tx` have to be awaited one after the other if one of them is a nested transaction or a write of the ORM client with several statements. *Applies to:* SQL databases. Otherwise the others can be refused, and then the transaction usually fails and its connection is destroyed.

A statement that was sent before the savepoint still counts as outside. The savepoint waits until the statement has failed or been answered, which for a query is when its first row arrives.[^POS-62307] If the driver fetches rows in batches, as with `cursor` on PostgreSQL, the savepoint waits until the loop over them has ended.

[^POS-62307]: **POS-62307.** A savepoint must begin only when all statements that were sent before on the outer transaction have failed or been answered. *Applies to:* SQL databases. A query counts as answered when its first row arrives. If the driver fetches rows in batches, as with `cursor` on PostgreSQL, the savepoint waits until the loop over them has ended.

## On PostgreSQL, a statement that fails ends the transaction unless it runs in a savepoint

Once a statement has failed, PostgreSQL refuses all further ones until the transaction, or a savepoint before the failure, is rolled back. It answers a commit with a rollback. If the function catches the error and returns, nothing is stored. `db.transaction` then fails with an error that says this, instead of reporting success.[^POS-12231]

[^POS-12231]: **POS-12231.** If PostgreSQL answers the commit with a rollback because a statement has failed, `db.transaction` must fail with an error that says so, and not report success. *Applies to:* PostgreSQL, if the function has caught the error of the statement and returned. Nothing is stored then. If the statement ran in a savepoint that was rolled back, the transaction can commit.

If a statement may fail and the transaction is to go on, for example because an email address may be taken already, it runs in a nested transaction.[^POS-23700] The error is caught outside of that.

[^POS-23700]: **POS-23700.** A statement that may fail in a transaction that is to go on has to run in a nested transaction, and its error has to be caught outside of that. *Applies to:* PostgreSQL, which otherwise refuses every further statement of the transaction. A write of the ORM client that takes several statements needs no nested transaction, because it runs in a savepoint of its own.

## After a transaction has ended, its results can't be read and its waiting statements aren't sent

After the transaction has ended, reading rows that the application hasn't read yet fails with an error that says to do it inside the function.[^POS-46608] Rows are read only when the application asks for them, and Prisma ORM doesn't read all results in advance to avoid the error.[^POS-83851] A large result would then fill the memory in a transaction and not outside, and nobody would see it in the code. A result that nobody reads is no error ([ADR 187](../../../architecture%20docs/adrs/ADR%20187%20-%20Transaction-scoped%20streams%20use%20invalidation%20not%20buffering.md)).

[^POS-46608]: **POS-46608.** If a result is read after its transaction has ended, reading must fail with an error that says to do it inside the function. *Applies to:* SQL databases, for transactions that are started with a function, and results whose rows are read on demand. A result that has been read, or that nobody reads, is no error. After a transaction that was begun on a connection by hand, rows that had already arrived may still be readable. *Why:* [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-your-function-has-finished-and-rolls-back-when-it-throws)
[^POS-83851]: **POS-83851.** Prisma ORM must not read the results of a transaction in advance so that they can be read after its end. *Applies to:* SQL databases, because a large result would then fill the memory only in a transaction, and nobody would see it in the code.

A statement that somebody has started but not awaited, and that hasn't reached the driver when the transaction ends, isn't sent.[^POS-51099] Otherwise, it would run outside of the transaction.

[^POS-51099]: **POS-51099.** A statement that hasn't reached the driver when its transaction or savepoint ends must be refused, and not sent. *Applies to:* SQL databases, with or without a timeout, because it would run outside of the transaction otherwise.

## If the state of a connection is unknown, the connection is destroyed

Prisma ORM destroys a connection if it doesn't know in which state the transaction on it is. Otherwise, a later query could end up in a transaction that nobody ends. This is so after a [timeout](#a-transaction-cant-be-committed-any-more-once-its-timeout-has-passed), if a [savepoint is still open at the end](#while-a-savepoint-is-open-the-outer-transaction-refuses-other-statements-and-a-second-savepoint), and in the following cases:

- **The transaction can't be started.** The caller gets the error.[^POS-48075] If a middleware has refused it before anything was sent, the connection is in order and goes back to the pool. Otherwise it is destroyed.
- **The rollback fails** after the function has thrown. The caller gets an error that says so and has the original error as its cause. The connection is destroyed.[^POS-89449]
- **The commit fails.** The caller gets an error with a [code of its own](../../../reference/error-reference.md).[^POS-62641] The changes may be stored all the same, if only the answer was lost. The runtime then tries to roll back, and destroys the connection if this fails, too. On PostgreSQL, a connection is also not used again if the start or the end of the transaction got no answer, because a later write could otherwise end up in a transaction that nobody commits ([ADR 337](../../../architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)).[^POS-47853]
- **A savepoint can't be rolled back.** The whole transaction is closed, because nobody knows what is in it. The connection is destroyed.[^POS-19119]

[^POS-48075]: **POS-48075.** If a transaction can't be started, the caller must get the error, and the connection must be destroyed. *Applies to:* SQL databases, for the outermost transaction. If a middleware has refused it before anything was sent, the connection goes back to the pool. If a nested transaction can't be started, the caller gets the error, and the outer one can go on.
[^POS-89449]: **POS-89449.** If the rollback of a transaction fails after the function has thrown, the caller must get an error that says so and has the original error as its cause, and the connection must be destroyed. *Applies to:* SQL databases.
[^POS-62641]: **POS-62641.** If the commit of a transaction fails, the caller must get an error with a code of its own, because the changes may be stored all the same. *Applies to:* The outermost transaction, if it is started with a function, such as with `db.transaction`, on SQL databases. The code is `RUNTIME.TRANSACTION_COMMIT_FAILED`, and the error with which the commit failed is its cause, usually that of the driver. The runtime then tries to roll back, and destroys the connection if this fails, too. The code is the same in cases where nothing is stored, for example if PostgreSQL has answered the commit with a rollback, or if the runtime has refused the commit because a savepoint was still open. A `commit()` that is called by hand fails with the error itself, which is `DRIVER.TRANSACTION_ROLLED_BACK` if PostgreSQL has answered with a rollback.
[^POS-47853]: **POS-47853.** The driver must run no more statements of the application on a connection on which the start or the end of a transaction got no answer, or the rollback was refused. *Applies to:* PostgreSQL, for the outermost transaction, because a later write could end up in a transaction that nobody commits. A client with only one connection has to be created anew.
[^POS-19119]: **POS-19119.** If a savepoint can't be rolled back, the whole transaction must be closed, and the connection must be destroyed. *Applies to:* SQL databases.

## Prisma ORM doesn't retry a transaction, and `db` has no separate calls to begin and end one

The application decides whether to run a failed transaction again, because only it knows whether that is safe.[^POS-43997] After a failed commit, the changes may be stored all the same, so it first has to look whether they are. The same is true if the connection broke after a statement was sent outside of a transaction ([ADR 337](../../../architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)).

`db` also has no separate calls to begin and end a transaction.[^POS-66595] A connection that is taken from the client's runtime has them. Two other things aren't part of the design:

[^POS-43997]: **POS-43997.** Prisma ORM must not retry a transaction by itself. *Applies to:* Every transaction on SQL databases. The application decides whether to run it again.
[^POS-66595]: **POS-66595.** `db` must have no separate calls to begin and end a transaction. *Applies to:* Every client on a SQL database. A connection that is taken from the client's runtime has such calls.

- a transaction made from a list of queries[^POS-42191]
- an option of the transaction that limits how long it waits for a connection[^POS-95031]

[^POS-42191]: **POS-42191.** There must be no transaction that is made from a list of queries. *Applies to:* Every client on a SQL database.
[^POS-95031]: **POS-95031.** A transaction must have no option that limits how long it waits for a connection. *Applies to:* Every client on a SQL database.
