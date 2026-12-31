---
type: Subject Page
title: "Writing a middleware"
description: "Which hooks a middleware has and when each runs, what it gets and may do there, what an error in it causes, which outcome it is told, how an annotation is defined, and how the cache is built from this. For example: an error in the hook `activityFinalized` is only logged. What middleware is for is explained on Runtime and middleware."
x-presents: [POS-97150]
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Writing a middleware

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

A middleware is an object with a name and with hooks, functions that the runtime calls while it runs queries. All hooks are optional.[^POS-95188] [Runtime and middleware](../runtime-and-middleware.md#an-application-adds-middleware-for-what-the-runtime-doesnt-do-itself-such-as-logging-and-caching) shows a small one that warns of slow queries. This page is for somebody who writes one.

[^POS-95188]: **POS-95188.** Every hook of a middleware must be optional. *Applies to:* Every middleware. It must have a name. If it is written for one family, it also names the family, and if it is written for one database, it names both the family and the database.

## Middleware sees statements, transactions and calls of the ORM client as a tree of activities

An *[activity](../../glossary.md#activity)* is one act: a statement that is sent, a transaction, or something that a package does for the user, such as a call of the ORM client. An activity can lie beneath another one.[^POS-73758] If the ORM client creates a user together with a post, the call is at the top, its transaction lies beneath it, and the statements beneath the transaction:

[^POS-73758]: **POS-73758.** Middleware must see the activities as a tree, so that it can tell which statements belong to which transaction or call. *Applies to:* Every activity. A statement in a transaction lies beneath it, and one that a call of the ORM client sends lies beneath the call. The ORM client reports its calls on SQL databases only, and on MongoDB, each statement stands alone. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed)

```mermaid
flowchart TB
  C["orm-call"] --> T["transaction"]
  T --> S1["statement: INSERT INTO users"]
  T --> S2["statement: INSERT INTO posts"]
  T --> S3["statement: SELECT"]
```

Each activity has an `id`, and a `kind`: `statement`, `transaction`, or a kind such as `orm-call`, which always contains a hyphen if a package has defined it.[^POS-96813] A middleware acts on the kinds that it knows and ignores all others, because any package can add one.[^POS-60935] Two runs of the same plan are two activities.[^POS-16249]

[^POS-96813]: **POS-96813.** The kind of an activity that a package has defined must contain a hyphen, and one that the runtime has defined must not. *Applies to:* Every activity. The kinds of the runtime are `statement` and `transaction` so far, and a later release can add others. A package that breaks this gets an error, from TypeScript and at run time. *Why:* [Extending the runtime](extending.md#a-package-that-runs-queries-for-the-user-can-report-them-to-middleware-as-one-call)
[^POS-60935]: **POS-60935.** A middleware should ignore activities of a kind that it doesn't know. *Applies to:* Every middleware, because any package can add a kind, and so can the runtime in a later release of Prisma 8.
[^POS-16249]: **POS-16249.** Two runs of the same plan must be two activities, each with an `id` of its own. *Applies to:* Every plan on every database.

Without this tree, nothing would stand for the call of the ORM client. A middleware couldn't tell which statements belong to it, answer it as a whole, or do something when it has been committed ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).

## A middleware has three hooks that observe every activity, and others that change a statement or answer it

The three that observe are the *[lifecycle events](../../glossary.md#lifecycle-event)*, and the others are the *[interceptors](../../glossary.md#interceptor)*. These are the hooks for a statement, in the order in which they run:[^POS-44587]

[^POS-44587]: **POS-44587.** The hooks of a statement must run in this order: `activityStarted`, `beforeCompile`, `beforeEncode`, `intercept`, `onRow`, `activityEnded`, `activityFinalized`. *Applies to:* Every statement; `beforeCompile` only on SQL databases. `beforeEncode` also runs if a middleware then answers the statement, and `intercept` gets the parameters as they would be sent. For a prepared statement, `beforeCompile` runs only when it is prepared.

| Hook | When | What it can do |
| --- | --- | --- |
| `activityStarted` | The activity starts | Observe[^POS-55785] |
| `beforeCompile` | Before the SQL is written. Only for SQL databases | Return a changed query[^POS-92282] |
| `beforeEncode` | Before codecs convert the parameters | Change their values[^POS-11009] |
| `intercept.onQuery`, `intercept.onExecute` | Before the statement is sent | Supply the rows, or the number of changed rows[^POS-35400] |
| `onRow` | For each row from the database | Observe[^POS-93570] |
| `activityEnded` | The activity has ended: it succeeded, failed, or was stopped by the caller | Observe. It gets the time it took, and whether the result came from the database or from a middleware[^POS-23088][^POS-53796] |
| `activityFinalized` | The effects of the activity are final | Observe. It gets the outcome, in `result.outcome`[^POS-58291] |

[^POS-55785]: **POS-55785.** Middleware must be told of each activity that it has started, that it has ended, and that it is finalized. *Applies to:* Every activity on every database: a statement, a transaction, and a call of the ORM client on SQL databases. If the hook of another middleware has thrown at the start, those after it aren't told of the start, and then neither of the end nor that the activity is finalized. An activity that never ends is never finalized. *Why:* [Runtime and middleware: The runtime takes each plan through the same steps, and sends at most one statement for it](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it), [Runtime and middleware: Middleware is told that a statement has ended, and later whether its changes were committed](../runtime-and-middleware.md#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed)
[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Applies to:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Why:* [Queries](../queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Plans, and new ways to write a query](../queries/plans.md#a-query-plan-says-what-a-query-means-and-an-execution-plan-has-the-sql-text), [Runtime and middleware: The runtime takes each plan through the same steps, and sends at most one statement for it](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it), [Runtime and middleware: The same code runs the queries for every database, so one middleware can serve them all](../runtime-and-middleware.md#the-same-code-runs-the-queries-for-every-database-so-one-middleware-can-serve-them-all)
[^POS-11009]: **POS-11009.** Middleware must get the parameters before codecs convert them, and all those of a statement together, and be able to change their values. *Applies to:* Every statement on SQL databases and on MongoDB, with the hook `beforeEncode`. On MongoDB, values that are written directly into a query of the query builder or into a raw command are no parameters, so middleware doesn't get them there. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-35400]: **POS-35400.** A middleware must be able to answer a statement before it is sent, with the rows or with the number of changed rows. *Applies to:* Every statement on every database, with `intercept.onQuery` and `intercept.onExecute`. The driver then sends nothing. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-93570]: **POS-93570.** Middleware must see each row that comes from the database, and none that a middleware has supplied. *Applies to:* Every query that is run for its rows, on every database. The hook is `onRow`. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-23088]: **POS-23088.** Middleware must be told how a statement has ended: that it succeeded, that it failed, or that the application stopped reading. *Applies to:* Every statement on every database, with the hook `activityEnded`. If the application has stopped reading and the rows then can't be closed, the statement has failed. For a call of the ORM client and other activities of packages, middleware is told the same, and for a transaction, that it succeeded or failed. *Why:* [Runtime and middleware: The runtime takes each plan through the same steps, and sends at most one statement for it](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it), [Runtime and middleware: Middleware is told that a statement has ended, and later whether its changes were committed](../runtime-and-middleware.md#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed)
[^POS-53796]: **POS-53796.** When a statement has ended, middleware must be told how long it took, and whether its result came from the database or from a middleware. *Applies to:* Every statement on every database, with the hook `activityEnded`.
[^POS-58291]: **POS-58291.** When an activity is finalized, middleware must be told one of three outcomes: committed, rolled back, or unknown. *Applies to:* Every activity on every database. The outcome is unknown if the runtime can't tell whether the changes were kept. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed)

A transaction and a call of the ORM client have only the three events.[^POS-76927] For a call, there is also `intercept.onActivity`, which supplies the result of the whole call.[^POS-52851] A transaction can't be answered: it has no result, and its statements would run outside of any transaction.[^POS-85427]

[^POS-76927]: **POS-76927.** Only statements have hooks that change something: a transaction and a call of the ORM client have only the three lifecycle events. *Applies to:* Every activity that is no statement. The one exception is `intercept.onActivity`, which can supply the result of a call.
[^POS-52851]: **POS-52851.** A middleware must be able to answer a whole call of the ORM client, and the client must then send no statement for it. *Applies to:* The ORM client on SQL databases, with the hook `intercept.onActivity`. On MongoDB, a middleware answers a single statement. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-85427]: **POS-85427.** A middleware can't answer a transaction. *Applies to:* Every transaction, because its statements would then run outside of any transaction. A middleware can refuse one by throwing an error when it starts.

An error that is thrown stops the statement in any hook before it is sent, and in `onRow` it stops the reading.[^POS-41385][^POS-44084] The events can't replace a result.[^POS-59816]

[^POS-41385]: **POS-41385.** If a middleware throws an error before the statement is sent, nothing of the statement may reach the database, and the caller must get the error. *Applies to:* Every hook that runs before the statement is sent, on every database. The hooks of the middleware after it aren't called for this step. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-44084]: **POS-44084.** If a middleware throws an error in `onRow`, the reading must stop. *Applies to:* Every query whose rows come from the database.
[^POS-59816]: **POS-59816.** The lifecycle events must not be able to replace a result. *Applies to:* Every activity. A middleware supplies a result with the hooks under `intercept`.

Two separate hooks answer a statement, because rows and a number are different things. TypeScript refuses a middleware that supplies the one in place of the other.[^POS-54839] If `onExecute` answers an insert whose key the database generates, it also has to supply this key, as `insertId`.[^POS-31226] Otherwise the ORM client can't find the new row on a database that doesn't return it with the insert, and the call fails.

[^POS-54839]: **POS-54839.** Rows and the number of changed rows must each be answered in a hook of their own, so that TypeScript refuses a middleware that supplies the one in place of the other. *Applies to:* Statements on every database, with `intercept.onQuery` and `intercept.onExecute`.
[^POS-31226]: **POS-31226.** A middleware that answers an insert whose key the database generates has to supply this key as `insertId`. *Applies to:* Inserts of one row by the ORM client on a SQL database, if the contract doesn't require `db.returning`. Otherwise the call fails.

## The hooks run in the order in which the application lists the middleware

For `beforeCompile`, this means that each one gets the query that the one before it has returned.[^POS-16248][^POS-41868] If the first adds "not deleted" and the second "of this customer", the query has both conditions at the end. The adapter writes the SQL once, however many middleware there are.[^POS-54347] One that changes nothing returns nothing.[^POS-54149]

[^POS-16248]: **POS-16248.** Each middleware that rewrites a query must get the query that the one before it has returned. *Applies to:* Queries on SQL databases, with `beforeCompile`. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-41868]: **POS-41868.** The hooks of several middleware must run in the order in which the application lists the middleware. *Applies to:* Every hook, on every database. *Why:* [Extensions](../extensions.md#an-extensions-codecs-convert-values-and-its-middleware-sees-every-query), [Runtime and middleware](../runtime-and-middleware.md#an-application-adds-middleware-for-what-the-runtime-doesnt-do-itself-such-as-logging-and-caching)
[^POS-54347]: **POS-54347.** The adapter must write the SQL of a query only once, after all middleware has rewritten it. *Applies to:* Every query on SQL databases, each time it is run. The SQL of a prepared statement is written once when it is prepared, and not again for each run. If a middleware asks for the hash of a call of the ORM client, the query is rewritten and its SQL is written once more for the hash.
[^POS-54149]: **POS-54149.** A middleware that doesn't want to change a query must be able to return nothing from `beforeCompile`. *Applies to:* Queries on SQL databases. The query then goes on as it is.

When a query is answered, the first answer wins.[^POS-90082] So a cache usually stands first.[^POS-49123]

[^POS-90082]: **POS-90082.** If several middleware could answer a query, the answer of the first one in the list must count, and those after it must not be asked. *Applies to:* A statement, and a whole call of the ORM client. The three lifecycle events still run for all middleware, and for a statement, `beforeCompile` and `beforeEncode` have already run for all. `onRow` doesn't run, because no row comes from the database. If a whole call is answered, no statement is started, so the hooks for statements don't run. Only `beforeCompile` can run, if a middleware asks for the hash of the call. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-49123]: **POS-49123.** A cache should stand first in the list of middleware. *Applies to:* Usually, because the first answer wins.

For a SQL database, the [contract signature](../runtime-and-middleware.md#the-client-warns-if-a-sql-database-was-last-signed-for-another-contract-and-runs-the-query-all-the-same) is compared before a statement can be answered.[^POS-81178] So an answer to a statement doesn't suppress the warning. If a whole call of the ORM client is answered, there is no statement, and nothing is compared for it.

[^POS-81178]: **POS-81178.** The runtime must compare the contract signature before a middleware can answer a statement, so that the answer doesn't suppress the warning. *Applies to:* The first statement of a client on a SQL database. If a whole call of the ORM client is answered, there is no statement, and nothing is compared for it.

## A rewritten query has to be valid, and values from outside belong into parameters

This interceptor leaves out deleted users. It is here only because it is short. For soft delete, Prisma ORM recommends another way: a function that hides deleted rows, which a query of the ORM client applies with [`with`](../queries/orm-client.md#a-filter-that-several-queries-need-is-written-once-as-a-function) ([ADR 293](../../../architecture%20docs/adrs/ADR%20293%20-%20Validations,%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)).[^POS-71901]

[^POS-71901]: **POS-71901.** For soft delete, an application should use a nullable column such as `deletedAt` and a function that hides the deleted rows, which its queries apply with `with`. *Applies to:* The ORM client on every database. Prisma ORM has nothing of its own for it. On SQL databases, a middleware that rewrites queries is possible, too.

```ts
async beforeCompile(draft) {
  if (draft.ast.kind !== 'select') return;
  const { from } = draft.ast;
  if (from?.kind !== 'table-source' || from.name !== 'users') return;
  const notDeleted = NullCheckExpr.isNull(ColumnRef.of(from.alias ?? from.name, 'deleted_at'));
  const where = draft.ast.where ? AndExpr.of([draft.ast.where, notDeleted]) : notDeleted;
  return { ...draft, ast: draft.ast.withWhere(where) };
}
```

It covers queries that begin at the table `users`. Users that are joined or read in a subquery would need more code.

The nodes of the tree can't be changed, so `withWhere` returns a new tree.[^POS-58249] The log says at debug level which middleware has returned one.[^POS-65519] The plan carries no note of it.

[^POS-58249]: **POS-58249.** The nodes of a syntax tree must never change, so that whoever wants another query makes a new tree. *Applies to:* Every query on SQL databases, also in middleware.
[^POS-65519]: **POS-65519.** If a middleware has rewritten a query, the log must say at debug level which one it was, and the plan itself carries no note of it. *Applies to:* Every query on SQL databases that `beforeCompile` changes.

Prisma ORM doesn't check the changed query before its SQL is written.[^POS-29580] If it names a table that doesn't exist, this shows only later. Its author is responsible for a valid query.[^POS-45740]

[^POS-29580]: **POS-29580.** Prisma ORM doesn't check a query that a middleware has rewritten before its SQL is written. *Applies to:* Queries on SQL databases. A mistake shows only later, when the SQL is written or in the database.
[^POS-45740]: **POS-45740.** The author of a middleware that rewrites a query is responsible for a valid query. *Applies to:* Queries on SQL databases.

A value that comes from a user goes into the tree as a parameter, together with the codec that converts it: `ParamRef.of(value, { codec: { codecId: 'pg/text@1' } })`.[^POS-24473] It then reaches the database separately from the SQL. `LiteralExpr.of(value)` puts the value into the SQL itself, and is meant for fixed values only. With a value from outside, it would allow SQL injection.

[^POS-24473]: **POS-24473.** A middleware that puts a value from outside into a query must put it there as a parameter, with `ParamRef.of` and the codec, and never as a literal. *Applies to:* Queries on SQL databases. `LiteralExpr.of` is for fixed values only, because it writes the value into the SQL itself.

## Each activity has a context, in which a middleware keeps its state

All hooks of an activity get the same context, `ctx`. `beforeCompile` is an exception: it also runs when a statement is prepared or the hash of a call is computed. It then gets a context of its own, and what it keeps in `ctx.state` isn't there in the later hooks.[^POS-29827] The most important parts of `ctx` are:

[^POS-29827]: **POS-29827.** All hooks of an activity must get the same context. *Applies to:* Every activity on every database. The exception is `beforeCompile` when it runs outside of an activity: when a statement is prepared, and when the hash of a call of the ORM client is computed. It then gets a context of its own, and what it keeps in `ctx.state` isn't there in the later hooks.

- **`ctx.state(key)`** is an object for the middleware's own data. It belongs to this activity alone, and is dropped when the activity is finalized.[^POS-88566] So two runs of the same plan at the same time can't mix up their data. If the key is a `Symbol`, no other middleware can reach the object by accident.[^POS-71492]
- **`ctx.parent`** is the context of the activity above. A tracer finds the span there to which its own belongs.[^POS-73758]
- **`ctx.inTransaction()`** says whether there is a transaction above. A transaction for which this is true is a savepoint.[^POS-55806]
- **`ctx.scope`** says whether the activity was started on the client's runtime, on a connection, or on a transaction.[^POS-75971]
- **`ctx.signal`** is the signal with which the application can abort the query. A middleware that calls a service passes it on.[^POS-11928]
- **`ctx.mode`** is `strict` or `permissive`. The application sets it as the option `mode` of the client, and it is the only setting that applies to all middleware.[^POS-99201] One that finds a violation of its rules can use it to decide whether it stops the statement or only warns.[^POS-20552]

[^POS-88566]: **POS-88566.** The state that a middleware keeps with `ctx.state(key)` must belong to one activity alone, and be dropped when the activity is finalized. *Applies to:* Every activity on every database, so that two runs of the same plan at the same time can't mix up their data.
[^POS-71492]: **POS-71492.** A middleware that wants its state for itself should use a `Symbol` as the key of `ctx.state`. *Applies to:* Every middleware. A string is allowed, too, but two that use the same key share the object.
[^POS-55806]: **POS-55806.** A savepoint must appear to middleware as a transaction beneath another activity, for which `ctx.inTransaction()` is true. *Applies to:* SQL databases, also for the savepoint of a write of the ORM client. The statements that open and end it don't appear.
[^POS-75971]: **POS-75971.** Middleware must be able to tell from the context of an activity whether there is a transaction above it, and whether it was started on the client's runtime, on a connection, or on a transaction. *Applies to:* Every activity on every database, with `ctx.inTransaction()` and `ctx.scope`.
[^POS-11928]: **POS-11928.** A middleware that calls a service should pass on the signal with which the application can abort the query. *Applies to:* Every middleware, if the application has given a signal. It is `ctx.signal`.
[^POS-99201]: **POS-99201.** `mode`, which is `strict` or `permissive`, must be the only setting that applies to all middleware. *Applies to:* Every client. Whatever else a middleware can be told is an option of its own.
[^POS-20552]: **POS-20552.** A middleware may use `ctx.mode` to decide whether it stops a statement that breaks its rules or only warns. *Applies to:* Every middleware. The runtime itself doesn't act on it.

There are also the contract, the log, and a hash of a statement, from which a cache can make its key.[^POS-38878]

[^POS-38878]: **POS-38878.** The hash of a statement must be computed from the contract's storage hash, the text and the parameters, and not show in which way the query was written. *Applies to:* The hash that can serve as the key of a cached result. On MongoDB, the command takes the place of the text and the parameters. SQL that differs only in spaces or in upper and lower case has another hash. *Why:* [Plans, and new ways to write a query](../queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)

What a middleware reports to other systems leaves out the SQL text and the values of the parameters, unless its user has asked for them.[^POS-53296] They can contain personal data ([ADR 024](../../../architecture%20docs/adrs/ADR%20024%20-%20Telemetry%20Schema.md)).

[^POS-53296]: **POS-53296.** A middleware that reports queries to another system should by default leave out the SQL text and the values of the parameters, because they can contain personal data. *Applies to:* Every such middleware, unless its user has asked for them. *Why:* [Runtime and middleware](../runtime-and-middleware.md#an-application-adds-middleware-for-what-the-runtime-doesnt-do-itself-such-as-logging-and-caching)

## An error in `activityFinalized` is only logged, and in the other hooks it usually reaches the caller

- **In a hook that runs before the statement is sent:** nothing reaches the database, the hooks of the middleware after it aren't called for this step, and the caller gets the error.[^POS-41385] This is how a middleware refuses a statement.
- **In `activityEnded` of an activity that has succeeded:** the caller gets the error.[^POS-39195] Outside of a transaction, a write is stored all the same, and is finalized as committed. Within one, the error makes the function of the transaction throw, unless somebody catches it, and the transaction is then rolled back. If it is the transaction itself that has ended with a commit, the changes stay. The caller also gets the error if the application has stopped reading the rows of a query, unless an error of the application's own has ended the loop.[^POS-34350]
- **In `activityEnded` of an activity that has failed, or of a transaction that was rolled back because its function has thrown:** the error is only logged. The caller gets the original error, which says why.[^POS-33190]
- **In `activityFinalized`:** the error is only logged.[^POS-97150] The work is done, and a caller who got an error now might repeat a write that is already stored.

[^POS-39195]: **POS-39195.** If a middleware throws in `activityEnded` of an activity that has succeeded, the caller must get the error, and what the database has done stays as it is. *Applies to:* Every activity, except a transaction or savepoint that was started with a function and rolled back: there, the hook's error is only logged, and the caller gets the original error. If somebody calls `rollback()` by hand, this call fails with the hook's error. Outside of a transaction, a write is stored all the same and is finalized as committed. Within one, the error makes the function throw, unless somebody catches it, and the transaction is then rolled back. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-34350]: **POS-34350.** If a middleware throws in `activityEnded` of a statement whose reading the application has stopped, the caller must get the error. *Applies to:* Every query on every database. If an error of the application has ended the loop, the caller gets this error instead. If closing the rows has failed, too, the statement has failed, and the error of the middleware is only logged.
[^POS-33190]: **POS-33190.** If a middleware throws in `activityEnded` of an activity that has failed, or of a transaction that was rolled back because its function has thrown, its error must only be logged, and the caller must get the original error. *Applies to:* Every activity on every database, and savepoints as well as transactions. If somebody calls `rollback()` by hand and it succeeds, there is no original error, and the call fails with the hook's error.
[^POS-97150]: **POS-97150.** If a middleware throws in `activityFinalized`, its error must only be logged. *Applies to:* Every activity on every database, because a caller who got an error now might repeat a write that is already stored. *Why:* [Creating and closing a client](client.md#the-client-logs-to-the-console-if-the-application-passes-no-logger)

All middleware that was told of the start is also told of the end, even if one of them throws there.[^POS-56392] If several throw after an activity has succeeded, or after the application has stopped reading the rows of a query, the caller gets the first of these errors.[^POS-19534]

[^POS-56392]: **POS-56392.** Middleware that was told of the start of an activity must also be told of its end, even if another one throws there. *Applies to:* Every activity that ends, on every database.
[^POS-19534]: **POS-19534.** If several middleware throw when an activity has ended, the caller must get the first error. *Applies to:* Activities that have succeeded, and statements whose reading the application has stopped, on every database. There are two exceptions, in which the caller gets the original error: a transaction or savepoint that was started with a function and rolled back, and a loop that an error of the application has ended.

A middleware that tells another service of each new order therefore uses `activityFinalized`, so that it doesn't announce an order that is rolled back.[^POS-93954] If it must not miss one, it also sends the message when the outcome is `unknown`, and may then announce an order that wasn't stored.[^POS-56672] And if the service can't be reached, only the log says so. Such a middleware alone doesn't guarantee that each message arrives.[^POS-95375]

[^POS-93954]: **POS-93954.** A middleware that acts on a change outside of the database has to do so in `activityFinalized`, and not in `activityEnded`. *Applies to:* Every such middleware, because a transaction can still be rolled back after the statement has ended.
[^POS-56672]: **POS-56672.** A middleware that must not miss a change has to treat the outcome "unknown" like "committed". *Applies to:* Every middleware that acts on `activityFinalized`, for example one that removes entries of a cache. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed)
[^POS-95375]: **POS-95375.** A middleware alone doesn't guarantee that each message about a change arrives at another service. *Applies to:* Every middleware that reports changes. If the service can't be reached, only the log says so.

## `activityFinalized` reports whether the changes were committed, were rolled back, or whether this is unknown

The outcome is `committed`, `rolled-back` or `unknown`.[^POS-58291] It follows what the database has reported, and not an error that is thrown in `activityEnded`.[^POS-18241] It can be wrong if a client without a pool sends a query through `db` [while a transaction is open on the client's only connection](transactions.md#in-a-transaction-queries-are-written-on-tx-in-the-same-way-as-on-db): the change is then reported as `committed` before the transaction has committed.[^POS-60481] Each activity is finalized at most once.[^POS-48689] One that doesn't end is never finalized, for example because the process stops before, or because somebody reads rows by hand with `next()` and drops the iterator without calling `return()`.

[^POS-18241]: **POS-18241.** The outcome of an activity must follow what the database has reported, and not an error that a hook throws in `activityEnded`. *Applies to:* Every activity on every database. A statement that a hook stops before it is sent has failed: outside of a transaction, its outcome is unknown, and so is that of a transaction that commits after it.
[^POS-60481]: **POS-60481.** If a query is sent through `db` while a transaction is open on the only connection of a client without a pool, middleware is told that its change was committed before the transaction has committed. *Applies to:* PostgreSQL, on a connection of the serverless client or on a client that was given a single client of the library `pg`. The runtime can't see that the query runs in the transaction. *Why:* [Transactions](transactions.md#in-a-transaction-queries-are-written-on-tx-in-the-same-way-as-on-db)
[^POS-48689]: **POS-48689.** An activity must be finalized at most once. *Applies to:* Every activity on every database. One that doesn't end is never finalized.

This hook logs the outcome of each transaction:

```ts
async activityFinalized(activity, result, ctx) {
  if (activity.kind === 'transaction') ctx.log.info({ event: 'transaction', outcome: result.outcome });
}
```

Outside of a transaction, an activity is finalized right after it has ended:[^POS-27225]

[^POS-27225]: **POS-27225.** An activity outside of a transaction must be finalized right after it has ended. *Applies to:* Statements, calls of the ORM client and other activities of packages. On MongoDB, this is so for every statement, because the client has no transactions there. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed)

- **A statement** is `committed` if it succeeded. If it failed, or the caller stopped reading its rows, the outcome is `unknown`, because the database may have carried it out.[^POS-17873] The runtime doesn't look at the reason for the failure. So the outcome is also `unknown` if the statement was never sent.
- **A call of the ORM client** is `committed` if it succeeded and everything beneath it is `committed`. Otherwise it is `unknown`.[^POS-66209]

[^POS-17873]: **POS-17873.** A statement outside of a transaction must be finalized as committed if it succeeded, and as unknown if it failed or the caller stopped reading its rows. *Applies to:* Every such statement on every database, whatever the reason for the failure, also if the statement was never sent.
[^POS-66209]: **POS-66209.** A call of the ORM client outside of a transaction must be finalized as committed only if it succeeded and everything beneath it is committed, and otherwise as unknown. *Applies to:* SQL databases. The same applies to every activity of a package.

In a transaction, all activities are finalized when it ends, with its outcome:[^POS-76154]

[^POS-76154]: **POS-76154.** The activities in a transaction must be finalized when it ends, with the outcome of the transaction. *Applies to:* SQL databases. Those in a savepoint that is rolled back are finalized at once. One that is still running when the transaction ends is finalized when it ends itself, with the same outcome, and so is everything beneath it.

| What happened | Outcome |
| --- | --- |
| The commit succeeded, and no statement had failed | `committed`[^POS-55631] |
| The commit succeeded, but a statement had failed before | `unknown`[^POS-72537] |
| The commit failed, or PostgreSQL answered it with a rollback | `unknown`[^POS-66461] |
| The transaction was rolled back, could not begin, or ran out of time, and no commit was tried | `rolled-back`[^POS-69978] |

[^POS-55631]: **POS-55631.** A transaction must be finalized as committed if the commit succeeded and no statement in it had failed. *Applies to:* SQL databases. A statement that failed in a savepoint that was rolled back doesn't count, and neither does one whose reading was stopped, unless closing its rows has failed.
[^POS-72537]: **POS-72537.** A transaction must be finalized as unknown if the commit succeeded but a statement in it had failed. *Applies to:* SQL databases, because it depends on the database and the error which changes were kept. A statement that a middleware has stopped counts, too, and so does one that had started but not reached the driver when the commit was called, if it is refused before the database has answered the commit. A statement that is begun only after the commit was called is refused without an activity, and doesn't count. Neither does one that failed in a savepoint that was rolled back.
[^POS-66461]: **POS-66461.** A transaction whose commit failed must be finalized as unknown. *Applies to:* The outermost transaction on SQL databases, also if PostgreSQL has answered the commit with a rollback. A savepoint that can't be released is rolled back, and finalized as rolled back.
[^POS-69978]: **POS-69978.** A transaction must be finalized as rolled back if it was rolled back, could not begin, or ran out of time, and no commit was tried. *Applies to:* SQL databases, also if the rollback itself has failed.

The second row is `unknown` because it depends on the database and the error which changes were kept.

**A savepoint** that is rolled back is finalized at once, with all that is beneath it, and a statement that failed in it no longer counts.[^POS-70115] One that isn't rolled back is finalized with the outermost transaction.

[^POS-70115]: **POS-70115.** A savepoint that is rolled back must be finalized at once as rolled back, with all that is beneath it, and one that isn't must be finalized with the outermost transaction. *Applies to:* SQL databases. If a savepoint around it is rolled back, it is finalized with that one, as rolled back.

**A statement whose rows are still being read** when its transaction ends is finalized when the reading ends, also if this is because the next read fails. It gets the outcome of the transaction.[^POS-36340]

[^POS-36340]: **POS-36340.** An activity that is still running when its transaction ends must be finalized when it ends itself, with the outcome of the transaction. *Applies to:* SQL databases: a statement whose rows are still being read, also if the reading ends because the next read fails, and an activity that a package hasn't ended yet.

## Each transaction keeps its activities in memory if a middleware uses `activityFinalized`

The runtime has to finalize the activities of a transaction when it ends, so until then it keeps them, with their plans and parameters.[^POS-89912] The more statements a transaction has, the more memory this takes. If no middleware has the hook, nothing is kept.[^POS-16104] The cache has it.

[^POS-89912]: **POS-89912.** If a middleware has the hook `activityFinalized`, the runtime must keep the activities of a transaction, with their plans and parameters, until the transaction ends. *Applies to:* SQL databases, if the middleware was given to the client when it was created. The cache has this hook.
[^POS-16104]: **POS-16104.** If no middleware has the hook `activityFinalized`, the runtime must not keep the activities of a transaction. *Applies to:* SQL databases. It then keeps only whether a statement has failed.

## A hook that waits for another connection can bring the application to a standstill

A hook can send statements itself.[^POS-70271] But in a transaction, `activityFinalized` runs while the transaction still holds its connection, and the commit returns to the caller only when all these hooks have finished.[^POS-63973] If a hook then waits for a second connection from the same pool, all connections can be held by transactions that wait in this way. So it must not do this.[^POS-53187] A slow hook also holds up the connection.

[^POS-70271]: **POS-70271.** A hook of a middleware may send statements itself. *Applies to:* Every hook, except where it would wait for a connection or a savepoint that waits for it. Each such statement is an activity of its own, with its own hooks, so a hook that reacts to writes has to recognize those that it has sent itself.
[^POS-63973]: **POS-63973.** The commit or rollback of a transaction must return to the caller only when the hooks `activityFinalized` have finished for every activity that is finalized with it, and the transaction holds its connection until then. *Applies to:* SQL databases, so a slow hook holds up the connection. The commit or rollback doesn't wait for an activity that is still running, such as a statement whose rows are still being read, nor for what has already ended beneath such an activity: their hooks run when it ends. When a savepoint is released, nothing is finalized yet.
[^POS-53187]: **POS-53187.** In a transaction, the hook `activityFinalized` must not wait for another connection from the same pool. *Applies to:* Every middleware on SQL databases, because all connections can be held by transactions that wait in this way. A query through the same runtime waits for one, too.

For a similar reason, a hook that runs before its statement is answered must not wait for a transaction on the connection that the statement uses. This is a nested transaction on the same `tx`, one that is begun with `connection.transaction()`, or a write of the ORM client with several statements, which opens one.[^POS-77400] The new transaction waits for the statement, and the statement for the hook ([ADR 326](../../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)).

[^POS-77400]: **POS-77400.** A hook that runs before its statement is answered must not wait for a transaction that has to wait for this statement. *Applies to:* Every middleware on SQL databases: a nested transaction on the same `tx`, a write of the ORM client with several statements on the same `tx`, and `connection.transaction()` on the connection on which the statement runs.

## With an annotation, a user tells a middleware something about a single query

The middleware defines which annotation there is, and whether it is meant for reads, for writes or for both:[^POS-56412]

[^POS-56412]: **POS-56412.** A middleware must define its own annotations, and say for each whether it is meant for reads, for writes or for both. *Applies to:* Every annotation. There are no finer kinds yet, such as "insert", and they can be added without breaking anything. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)

```ts
export const auditAnnotation = defineAnnotation<{ actor: string }>()({
  namespace: 'audit',
  applicableTo: ['write'],
});
```

The `namespace` keeps the annotations of different middleware apart.[^POS-35820] `codecs` and the names of databases, such as `pg`, are reserved for Prisma ORM.[^POS-64016] With this annotation, a user can say for a single write who has made it. The middleware reads it with `auditAnnotation.read(activity)`. TypeScript refuses it on a read, and a check at run time does so for code without types.[^POS-55350]

[^POS-35820]: **POS-35820.** Each annotation must have a namespace, which keeps the annotations of different middleware apart. *Applies to:* Every annotation. If a query gets two with the same namespace, the last one counts.
[^POS-64016]: **POS-64016.** The namespaces `codecs` and the names of databases, such as `pg`, must be left to Prisma ORM. *Applies to:* The namespaces of annotations. Nothing refuses one that uses such a name, but Prisma ORM makes no promise for it.
[^POS-55350]: **POS-55350.** An annotation must be refused on a kind of query for which it isn't meant, by TypeScript and at run time. *Applies to:* Every annotation, such as `cacheAnnotation` on a write. The check at run time is for code without types. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)

There are only two kinds of queries here, reads and writes.[^POS-56412] Finer ones, such as "insert", can be added later without breaking anything.

In the query builder, `annotate` is a method of its own. In the ORM client, it is called in a function at the end of the call, as in `all((meta) => meta.annotate(…))`.[^POS-61766] This function leaves room for other options that a single call may get later. A query in raw SQL can't have an annotation.[^POS-15760]

[^POS-61766]: **POS-61766.** A call of the ORM client must take its annotations in a function as its last argument, which leaves room for other options of a single call. *Applies to:* The ORM client on SQL databases. In the query builder, `annotate` is a method of its own.
[^POS-15760]: **POS-15760.** A query in raw SQL can't have an annotation. *Applies to:* Every raw statement on SQL databases. *Why:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)

An annotation belongs to what the user has annotated. On a call of the ORM client, it stands on the activity of the call, and the statements beneath it have none.[^POS-42248] If it were copied to them, it would say that the user had annotated each statement.

[^POS-42248]: **POS-42248.** An annotation must stand on the activity that the user has annotated, and must not be copied to the statements beneath it. *Applies to:* Calls of the ORM client on SQL databases. An annotation on a query of the query builder stands on its statement.

## A stored result can be wrong for a read in a transaction or on a connection that somebody holds

If a middleware answers a read, the database isn't asked, and nothing that depends on the connection plays a part:

- **In a transaction** (`ctx.inTransaction()`), a read has to see the transaction's own changes, which aren't committed yet.[^POS-85036]
- **On a connection that somebody holds** (`ctx.scope` is `'connection'`), settings such as a role can decide which rows a query returns. On Supabase, for example, all queries for a user run on such a connection. An answer that was stored for one user must not reach another.[^POS-66069]

[^POS-85036]: **POS-85036.** A middleware that keeps results must neither answer a read in a transaction from them nor keep the result of such a read. *Applies to:* Every middleware like the cache, because the read has to see the transaction's own changes, which others must not see yet.
[^POS-66069]: **POS-66069.** A result that was stored for one user must not reach another: a middleware that keeps results must leave out reads on a connection that somebody holds, unless it knows that no setting of the connection decides what they return. *Applies to:* Every middleware like the cache. On Supabase, all queries for a user run on such a connection.

So the cache neither answers such reads nor stores their results.[^POS-91226] The context shows other middleware both cases. A key that is computed from a statement contains its parameters, but not who has asked. If the rows depend on the user in a way that the statement doesn't show, the user has to be added to the key. The cache also takes a key that somebody has written into the query, such as `profile`. This one contains no parameters, so it has to name the user whenever the rows depend on the user ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).[^POS-17502]

[^POS-91226]: **POS-91226.** The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results. *Applies to:* Every read, also an annotated one. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [The extension for Supabase](../extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards)
[^POS-17502]: **POS-17502.** If the rows of a cached read depend on the user, the user has to be part of the key. *Applies to:* Every key, whether it is computed or named in the annotation. The key that the cache computes by default contains the parameters, so it is enough if the statement has the user as a parameter. Otherwise the annotation has to name a key that contains the user. The cache's option `deriveKey` can add the user only to the keys of statements such as those of the query builder: it isn't used for a call of the ORM client, nor if the annotation names a key.

## The cache answers only annotated reads, and leaves the lifetime of entries to its store

The cache is a middleware built from these hooks and annotations alone.[^POS-27326] It keeps its entries in a *store*, which can be exchanged ([ADR 266](../../../architecture%20docs/adrs/ADR%20266%20-%20The%20cache%20middleware%20passes%20data%20to%20its%20store,%20and%20the%20store%20decides%20how%20to%20cache.md)).[^POS-22554]

[^POS-27326]: **POS-27326.** The cache must be built from the hooks and annotations alone that every middleware can use. *Applies to:* The cache of Prisma ORM, so that anybody can write another one.
[^POS-22554]: **POS-22554.** The cache must keep its entries in a store that an application can exchange. *Applies to:* The cache of Prisma ORM, for example for one that uses Redis.

**How long entries live and how they are grouped is up to the store.**[^POS-65175] Applications want different things, for example to remove all entries of a table at once. If the cache decided this, it would suit some and be in the way of others. The store that comes with the cache keeps a limited number of entries for a fixed time.[^POS-43741] An application can write another one, for example for Redis.

[^POS-65175]: **POS-65175.** How long entries of the cache live and how they are grouped must be decided by the store, and not by the cache. *Applies to:* Every store. The cache decides which reads it answers, the key of each, and that only a read that has completed is stored.
[^POS-43741]: **POS-43741.** The store that comes with the cache must keep a limited number of entries for a fixed time. *Applies to:* The store that `createInMemoryCacheStore` makes: 1000 entries for a minute, unless the application sets something else.

**A write removes only the entries that it names.** The cache doesn't work out by itself which ones a write concerns.[^POS-97741]

[^POS-97741]: **POS-97741.** The cache must remove only the entries that a write or the application names, and not work out by itself which ones a write concerns. *Applies to:* Every write. It names them by their keys, or by data that the store knows how to group.

**A slow read is kept from bringing back old rows.** Suppose that a read has begun before a write, and ends after the write has removed the entry. It would store the old rows again. So the store keeps a version for each key, which each removal raises.[^POS-84796] The read learns the version when it begins, and its rows are stored only if the version is still the same.[^POS-93646] The store has to remember a raised version for as long as a read can take.[^POS-33497] The one that comes with the cache remembers it for the lifetime of an entry, so a read that takes even longer can still store old rows.

[^POS-84796]: **POS-84796.** The store of a cache must keep a version for each key, and raise it each time a write or the application has the key removed. *Applies to:* Every store, also for keys without an entry. It doesn't raise the version when an entry expires or makes room for another. One that groups entries also keeps a version for each group.
[^POS-93646]: **POS-93646.** The rows of a read must be stored only if the version of the key is still the same as when the read began. *Applies to:* Every store, so that a slow read doesn't bring back old rows. In a store that groups entries, the versions of the groups that the read names must be the same, too.
[^POS-33497]: **POS-33497.** A store has to remember a raised version for as long as a read can take. *Applies to:* Every store. The one that comes with the cache remembers it for the lifetime of an entry, so a read that takes even longer can still store old rows.

## Prisma 8 never gets `$on` and `$extends` from Prisma 7, because middleware and packages cover them

With `$on`, an application of Prisma 7 listens to events, such as each query. In Prisma 8, middleware sees all of this, so a second interface for events would only repeat it ([ADR 291](../../../architecture%20docs/adrs/ADR%20291%20-%20Prisma%208%20has%20no%20$on%20events.md)).[^POS-38428] With `$extends`, it adds behavior or methods to the client. In Prisma 8, middleware adds behavior, and packages and the application's own collection classes add methods ([ADR 289](../../../architecture%20docs/adrs/ADR%20289%20-%20Prisma%208%20has%20no%20$extends%20client%20extensions.md)).[^POS-35262]

[^POS-38428]: **POS-38428.** Prisma 8 must have no `$on`, because middleware sees all of these events. *Applies to:* Every client.
[^POS-35262]: **POS-35262.** Prisma 8 must have no `$extends`: behavior is added by middleware, and methods by packages and by an application's own collection classes. *Applies to:* Every client. *Why:* [Extensions](../extensions.md#an-extensions-codecs-convert-values-and-its-middleware-sees-every-query)

Functions that a model calls before or after it is saved, such as `beforeSave`, rules for validating a model, and soft delete never become part of the core either, because an extension or the application itself can provide them.[^POS-85715] In place of the first, there is middleware on the lifecycle events, or code of the application. The application can validate its data itself, and hide deleted rows with a function that its queries apply ([ADR 293](../../../architecture%20docs/adrs/ADR%20293%20-%20Validations,%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)).

[^POS-85715]: **POS-85715.** The core must have no functions that a model calls before or after it is saved, no rules for validating a model, and no soft delete. *Applies to:* Prisma 8. An extension or the application can provide them. In place of such functions, an application uses middleware on the lifecycle events, or its own code. It validates its data itself, and hides deleted rows with a function that its queries apply.
