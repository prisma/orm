---
type: Subject Page
title: "Writing a middleware"
description: "Which hooks a middleware has and when each runs, what it gets and may do there, what an error in it causes, which outcome it is told, how an annotation is defined, and what a condition that keeps the data of customers apart needs. For example: an error in the hook `activityFinalized` is only logged. What middleware is for is explained on Runtime and middleware."
x-presents: [POS-97150]
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Writing a middleware

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

A middleware is an object with a name and with hooks, functions that the runtime calls while it runs queries.[^TRM-732432] With them, it can observe a query, change it, answer it, or stop it.[^POS-85076] All hooks are optional.[^POS-95188] This is a whole one, which warns of slow queries:

[^TRM-732432]: **TRM-732432.** **Middleware** A middleware is an object of hooks that the runtime calls while it runs queries: lifecycle events, which observe, and interceptors, which can change, stop or answer something. *Explained in:* [Glossary](../../glossary.md#middleware), [Runtime and middleware: Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware), [Runtime and middleware: You add middleware to check, log or cache your queries](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries)
[^POS-85076]: **POS-85076.** A middleware must be able to observe a query, change it, stop it, or answer it in place of the database. *Scope:* Every query on every database, with two limits. The query itself can be changed only on SQL databases, and not where it is raw SQL. On MongoDB, values that are written directly into a query of the query builder or into a raw command can't be changed. *Explained in:* [Glossary](../../glossary.md#middleware), [Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware)
[^POS-95188]: **POS-95188.** Every hook of a middleware must be optional. *Scope:* Every middleware. It must have a name. If it is written for one family, it also names the family, and if it is written for one database, it names both the family and the database.

```ts
import type { SqlMiddleware } from '@prisma/orm-postgres/family-runtime';

export const slowQueryWarning: SqlMiddleware = {
  name: 'slow-query-warning',
  familyId: 'sql',
  async activityEnded(activity, result, ctx) {
    if (result.kind !== 'statement' || result.latencyMs <= 250) return;
    ctx.log.warn({ code: 'APP.SLOW_QUERY', message: `Query took ${result.latencyMs}ms` });
  },
};
```

`familyId` says that it is for SQL databases.[^POS-60862] The application lists it when it creates the client, in `middleware` ([Runtime and middleware](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries)).

[^POS-60862]: **POS-60862.** A middleware that is written for another family or database than the client's must be refused when the client creates its runtime. *Scope:* Every client on every database. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries)

The calls of middleware have to be cheap enough to leave on.[^POS-72663] With Prisma ORM's own, the cache, they are meant to take a median of less than one millisecond.[^POS-95822]

[^POS-72663]: **POS-72663.** The check of the contract signature and the calls of middleware must be cheap enough to leave on. *Scope:* Every application. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^POS-95822]: **POS-95822.** The calls of middleware are meant to take a median of less than one millisecond. *Scope:* A client with Prisma ORM's own middleware, the cache.

## Middleware sees which transaction or call a statement belongs to

On SQL databases, middleware sees a tree of activities, and on MongoDB only single statements. An *[activity](../../glossary.md#activity)* is one act: a statement that is sent, a transaction, or something that a package does for the user, such as a call of the ORM client.[^TRM-794178] An activity can lie beneath another one.[^POS-73758] If the ORM client creates a user together with a post, the call is at the top, its transaction lies beneath it, and the statements beneath the transaction:

[^TRM-794178]: **TRM-794178.** **Activity** An activity is one act that the middleware of the runtime observes: a statement, a transaction, or an act that a package reports which runs queries for the user, such as a call of the ORM client. *Explained in:* [Glossary](../../glossary.md#activity), [Runtime and middleware](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries)
[^POS-73758]: **POS-73758.** Middleware must see the activities as a tree, so that it can tell which statements belong to which transaction or call. *Scope:* Every activity. A statement in a transaction lies beneath it, and one that a call of the ORM client sends lies beneath the call. The ORM client reports its calls on SQL databases only, and on MongoDB, each statement stands alone. *Explained in:* [Glossary](../../glossary.md#activity), [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final), [Extending the runtime](extending.md#a-package-can-report-several-statements-to-middleware-as-one-activity)

```mermaid
flowchart TB
  C["orm-call"] --> T["transaction"]
  T --> S1["statement: INSERT INTO users"]
  T --> S2["statement: INSERT INTO posts"]
  T --> S3["statement: SELECT"]
```

Each activity has an `id`, and a `kind`: `statement`, `transaction`, or a kind such as `orm-call`, which always contains a hyphen if a package has defined it.[^POS-96813] A middleware acts on the kinds that it knows and ignores all others, because any package can add one.[^POS-60935] Two runs of the same plan are two activities.[^POS-16249]

[^POS-96813]: **POS-96813.** The kind of an activity that a package has defined must contain a hyphen, and one that the runtime has defined must not. *Scope:* Every activity. The kinds of the runtime are `statement` and `transaction` so far, and a later release can add others. A package that breaks this gets an error, from TypeScript and at run time. *Explained in:* [Glossary](../../glossary.md#activity), [Extending the runtime](extending.md#a-package-can-report-several-statements-to-middleware-as-one-activity)
[^POS-60935]: **POS-60935.** A middleware should ignore activities of a kind that it doesn't know. *Scope:* Every middleware, because any package can add a kind, and so can the runtime in a later release of Prisma 8.
[^POS-16249]: **POS-16249.** Two runs of the same plan must be two activities, each with an `id` of its own. *Scope:* Every plan on every database.

The tree is there so that a middleware can treat a call of the ORM client as one thing. Without it, a middleware couldn't tell which statements belong to the call[^POS-73758], answer it as a whole, or do something when it has been committed ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).

## Some hooks observe, and others change or answer a statement

Three hooks observe every activity[^TRM-370009], the *[lifecycle events](../../glossary.md#lifecycle-event)*. The others are the *[interceptors](../../glossary.md#interceptor)*, which can change a statement, stop it or answer it.[^TRM-356904] These are the hooks for a statement, in the order in which they run:[^POS-44587]

[^TRM-370009]: **TRM-370009.** **Lifecycle event** A lifecycle event is one of the three hooks that every activity has: `activityStarted`, when the act begins, `activityEnded`, when it ends, and `activityFinalized`, when its effects are final. *Explained in:* [Glossary](../../glossary.md#lifecycle-event)
[^TRM-356904]: **TRM-356904.** **Interceptor** An interceptor is a hook with which a middleware can change, stop or answer a statement while the runtime runs it, or answer a whole activity of a package. *Explained in:* [Glossary](../../glossary.md#interceptor)
[^POS-44587]: **POS-44587.** The hooks of a statement must run in this order: `activityStarted`, `beforeCompile`, `beforeEncode`, `intercept`, `onRow`, `activityEnded`, `activityFinalized`. *Scope:* Every statement; `beforeCompile` only on SQL databases. `beforeEncode` also runs if a middleware then answers the statement, and `intercept` gets the parameters as they would be sent. For a prepared statement, `beforeCompile` runs only when it is prepared. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)

| Hook | When | What it can do |
| --- | --- | --- |
| `activityStarted` | The activity starts | Observe[^POS-55785] |
| `beforeCompile` | Before the SQL is written. Only for SQL databases | Return a changed query[^POS-92282] |
| `beforeEncode` | Before codecs convert the parameters | Change their values[^POS-11009] |
| `intercept.onQuery`, `intercept.onExecute` | Before the statement is sent | Supply the rows, or the number of changed rows[^POS-35400] |
| `onRow` | For each row from the database | Observe[^POS-93570] |
| `activityEnded` | The activity has ended: it succeeded, failed, or was stopped by the caller[^POS-52182] | Observe. For a statement, it gets the time it took, and whether the result came from the database or from a middleware[^POS-23088][^POS-53796] |
| `activityFinalized` | The effects of the activity are final[^TRM-368871] | Observe. It gets the outcome, in `result.outcome`[^POS-58291] |

[^POS-55785]: **POS-55785.** Middleware must be told of each activity that it has started, that it has ended, and that it is finalized. *Scope:* Every activity on every database: a statement, a transaction, and a call of the ORM client on SQL databases. If the hook of another middleware has thrown at the start, those after it aren't told of the start, and then neither of the end nor that the activity is finalized. An activity that never ends is never finalized. *Explained in:* [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: You add middleware to check, log or cache your queries](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Runtime and middleware: Middleware learns when a statement ends and when its outcome is final](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)
[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Scope:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Explained in:* [Glossary](../../glossary.md#interceptor), [Principles](../../principles.md#high-level-abstractions-must-have-escape-hatches), [Queries: Queries](../queries.md#queries), [Queries: For a single query, you can use the builder or SQL instead](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Queries: Every query passes your middleware, however you write it](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Plans, and new ways to write a query](../queries/plans.md#the-runtime-turns-a-query-plan-into-an-execution-plan), [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: You add middleware to check, log or cache your queries](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-11009]: **POS-11009.** Middleware must get the parameters before codecs convert them, and all those of a statement together, and be able to change their values. *Scope:* Every statement on SQL databases and on MongoDB, with the hook `beforeEncode`. On MongoDB, values that are written directly into a query of the query builder or into a raw command are no parameters, so middleware doesn't get them there. *Explained in:* [Glossary](../../glossary.md#interceptor), [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-35400]: **POS-35400.** A middleware must be able to answer a statement before it is sent, with the rows or with the number of changed rows. *Scope:* Every statement on every database, with `intercept.onQuery` and `intercept.onExecute`. The driver then sends nothing. *Explained in:* [Glossary](../../glossary.md#interceptor), [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-93570]: **POS-93570.** Middleware must see each row that comes from the database, and none that a middleware has supplied. *Scope:* Every query that is run for its rows, on every database. The hook is `onRow`. *Explained in:* [Glossary](../../glossary.md#interceptor), [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^POS-52182]: **POS-52182.** If an application leaves the loop over the rows of a result early, middleware must be told that the statement was stopped. *Scope:* Every query of which at least one row was asked for. If closing the rows then fails, middleware is told that the statement failed. One whose result is dropped before the first row was asked for has never started.
[^POS-23088]: **POS-23088.** Middleware must be told how a statement has ended: that it succeeded, that it failed, or that the application stopped reading. *Scope:* Every statement on every database, with the hook `activityEnded`. If the application has stopped reading and the rows then can't be closed, the statement has failed. For a call of the ORM client and other activities of packages, middleware is told the same, and for a transaction, that it succeeded or failed. *Explained in:* [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: Middleware learns when a statement ends and when its outcome is final](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)
[^POS-53796]: **POS-53796.** When a statement has ended, middleware must be told how long it took, and whether its result came from the database or from a middleware. *Scope:* Every statement on every database, with the hook `activityEnded`.
[^TRM-368871]: **TRM-368871.** **Finalized** An activity is finalized when its effects are final, with one of the outcomes committed, rolled back or unknown. *Explained in:* [Glossary](../../glossary.md#finalized), [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)
[^POS-58291]: **POS-58291.** When an activity is finalized, middleware must be told one of three outcomes: committed, rolled back, or unknown. *Scope:* Every activity on every database. The outcome is unknown if the runtime can't tell whether the changes were kept. *Explained in:* [Glossary](../../glossary.md#finalized), [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: Middleware learns when a statement ends and when its outcome is final](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)

A transaction and a call of the ORM client have only the three events.[^POS-76927] For a call, there is also `intercept.onActivity`, which supplies the result of the whole call.[^POS-52851] A transaction can't be answered: it has no result, and its statements would run outside of any transaction.[^POS-85427]

[^POS-76927]: **POS-76927.** Only statements have hooks that change something: a transaction and a call of the ORM client have only the three lifecycle events. *Scope:* Every activity that is no statement. The one exception is `intercept.onActivity`, which can supply the result of a call.
[^POS-52851]: **POS-52851.** A middleware must be able to answer a whole call of the ORM client, and the client must then send no statement for it. *Scope:* The ORM client on SQL databases, with the hook `intercept.onActivity`. On MongoDB, a middleware answers a single statement. *Explained in:* [Glossary](../../glossary.md#interceptor), [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: You add middleware to check, log or cache your queries](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Runtime and middleware: Middleware alone can't enforce a rule for every query](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [The cache](the-cache.md#if-rows-depend-on-the-user-the-cache-key-must-name-the-user)
[^POS-85427]: **POS-85427.** A middleware can't answer a transaction. *Scope:* Every transaction, because its statements would then run outside of any transaction. A middleware can refuse one by throwing an error when it starts. *Explained in:* [Glossary](../../glossary.md#interceptor)

An error that is thrown stops the statement in any hook before it is sent, and in `onRow` it stops the reading.[^POS-41385][^POS-44084] The events can't replace a result.[^POS-59816]

[^POS-41385]: **POS-41385.** If a middleware throws an error before the statement is sent, nothing of the statement may reach the database, and the caller must get the error. *Scope:* Every hook that runs before the statement is sent, on every database. The hooks of the middleware after it aren't called for this step. *Explained in:* [Runtime and middleware: You add middleware to check, log or cache your queries](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-44084]: **POS-44084.** If a middleware throws an error in `onRow`, the reading must stop. *Scope:* Every query whose rows come from the database.
[^POS-59816]: **POS-59816.** The lifecycle events must not be able to replace a result. *Scope:* Every activity. A middleware supplies a result with the hooks under `intercept`. *Explained in:* [Glossary](../../glossary.md#lifecycle-event)

Codecs convert the rows that `intercept.onQuery` supplies like those from the database, while the result that `intercept.onActivity` supplies for a whole call is returned as it is.[^POS-76163] Two separate hooks answer a statement, because rows and a number are different things. TypeScript refuses a middleware that supplies the one in place of the other.[^POS-54839] If `onExecute` answers an insert whose key the database generates, it also has to supply this key, as `insertId`.[^POS-31226] Otherwise the ORM client can't find the new row on a database that doesn't return it with the insert, and the call fails.

[^POS-76163]: **POS-76163.** Codecs must also convert the values in rows that a middleware has supplied. *Scope:* Statements on every database that `intercept.onQuery` answers. As with rows from the database, a value for which no codec is known stays as it is. If a middleware answers a whole call of the ORM client, its result is returned as it is. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^POS-54839]: **POS-54839.** Rows and the number of changed rows must each be answered in a hook of their own, so that TypeScript refuses a middleware that supplies the one in place of the other. *Scope:* Statements on every database, with `intercept.onQuery` and `intercept.onExecute`.
[^POS-31226]: **POS-31226.** A middleware that answers an insert whose key the database generates has to supply this key as `insertId`. *Scope:* Inserts of one row by the ORM client on a SQL database, if the contract doesn't require `db.returning`. Otherwise the call fails.

## To refuse a statement, use `beforeEncode`, and to log it, `activityEnded`

A middleware that is to refuse a statement uses `beforeEncode`, for example[^POS-474743], and one that is to log it uses `activityEnded`[^POS-53796]:

[^POS-474743]: **POS-474743.** A middleware that is to refuse statements should do so in the hook `beforeEncode`. *Scope:* Every middleware. The hook gets the finished statement with its parameters. It is called on each run of a prepared statement, and also if another middleware then answers the statement. If a whole call of the ORM client is answered, no statement is started, so the hook isn't called (POS-90082). Any other hook that runs before the statement is sent can refuse it, too, by throwing an error.

| A middleware is to | Hook | Because |
| --- | --- | --- |
| change what a SQL query means | `beforeCompile` | there is no SQL yet.[^POS-92282] It can't change raw SQL.[^POS-17697] For a prepared statement it is called only once, so what it adds can't depend on the present request[^POS-39440] |
| refuse a statement | `beforeEncode` | nothing has been sent, and it is called for each statement, also on each run of a prepared one, and if another middleware then answers[^POS-474743] |
| change several parameters together, for example have them encrypted in one call | `beforeEncode` | it gets all parameters of the statement, as the application has written them.[^POS-11009] (On MongoDB, a value that is written directly into a query of the builder or a raw command is no parameter) |
| answer a statement | `intercept.onQuery` or `intercept.onExecute` | the statement is complete, so the hash that a cache needs can be computed[^POS-35400] |
| answer a whole call of the ORM client | `intercept.onActivity` | no statement has been sent for it yet[^POS-52851] |
| measure or log a statement | `activityEnded` | for a statement, it gets the time, and whether the result came from the database[^POS-53796] |
| pass on a change, for example to a cache or another service | `activityFinalized` | a statement that has ended can still be rolled back.[^POS-93954] The hook gets the outcome |

[^POS-17697]: **POS-17697.** Middleware can't rewrite SQL that somebody has written as text. *Scope:* Raw SQL statements, and pieces of raw SQL in a query. A query of the query builder that is put into a raw statement can be rewritten. *Explained in:* [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Runtime and middleware: Middleware alone can't enforce a rule for every query](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query)
[^POS-39440]: **POS-39440.** Middleware must be able to rewrite a prepared query only once, when it is prepared. *Scope:* SQL databases, with the hook `beforeCompile`, because its SQL would change otherwise. A condition that depends on the present request would stay the same in every later run. *Explained in:* [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Runtime and middleware: A prepared statement keeps what middleware added when it was prepared](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Runtime and middleware: Middleware alone can't enforce a rule for every query](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Prepared statements](prepared-statements.md#middleware-can-rewrite-a-prepared-query-only-once)
[^POS-93954]: **POS-93954.** A middleware that acts on a change outside of the database has to do so in `activityFinalized`, and not in `activityEnded`. *Scope:* Every such middleware, because a transaction can still be rolled back after the statement has ended.

Any hook that is called before the statement is sent can refuse it by throwing an error.[^POS-41385] `beforeEncode` is in the table because it gets the finished statement with its parameters, and because it still runs if another middleware then answers.[^POS-474743]

The author also chooses the kind of activity. A rule for every query belongs to statements, because a query of the builder or in raw SQL has no call of the ORM client above it.[^POS-292819] An [annotation](#an-annotation-tells-a-middleware-something-about-one-query) is on what the user has annotated. For a call of the ORM client, this is the call, and not one of its statements.[^POS-42248] A middleware that does the same thing for a call and for the statements beneath it, such as announce a write, does it twice ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).[^POS-607726]

[^POS-292819]: **POS-292819.** A middleware that enforces a rule for every query has to check the statements, and not the calls of the ORM client. *Scope:* Every such middleware on SQL databases, because a query of the query builder or in raw SQL has no call of the ORM client above it. Of raw SQL, it sees only the text (POS-890973). If another middleware answers a call of the ORM client, there are no statements, and the rule isn't checked for it (POS-90082).
[^POS-42248]: **POS-42248.** An annotation must stand on the activity that the user has annotated, and must not be copied to the statements beneath it. *Scope:* Calls of the ORM client on SQL databases. An annotation on a query of the query builder stands on its statement.
[^POS-607726]: **POS-607726.** A middleware must not do the same thing for a call of the ORM client and for the statements beneath it, because it would do it twice. *Scope:* Every middleware on SQL databases that acts on each activity, for example one that announces each write to another service.

## Hooks run in the order in which middleware is listed

Each hook runs for all middleware in the order of the list, before the next hook begins.[^POS-41868] First comes `beforeCompile` of each one, then `beforeEncode` of each one, and so on. In `beforeCompile`, each one gets the query that the one before it has returned.[^POS-16248] If the first adds "not deleted" and the second "published", the query has both conditions at the end. The adapter writes the SQL once, however many middleware there are.[^POS-54347] One that changes nothing returns nothing.[^POS-54149]

[^POS-41868]: **POS-41868.** The hooks of several middleware must run in the order in which the application lists the middleware. *Scope:* Every hook, on every database. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Extending the runtime](extending.md#extending-the-runtime)
[^POS-16248]: **POS-16248.** Each middleware that rewrites a query must get the query that the one before it has returned. *Scope:* Queries on SQL databases, with `beforeCompile`. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-54347]: **POS-54347.** The adapter must write the SQL of a query only once, after all middleware has rewritten it. *Scope:* Every query on SQL databases, each time it is run. The SQL of a prepared statement is written once when it is prepared, and not again for each run. If a middleware asks for the hash of a call of the ORM client, the query is rewritten and its SQL is written once more for the hash.
[^POS-54149]: **POS-54149.** A middleware that doesn't want to change a query must be able to return nothing from `beforeCompile`. *Scope:* Queries on SQL databases. The query then goes on as it is.

When a query is answered, the first answer wins.[^POS-90082] So a cache usually stands first.[^POS-49123]

[^POS-90082]: **POS-90082.** If several middleware could answer a query, the answer of the first one in the list must count, and those after it must not be asked. *Scope:* A statement, and a whole call of the ORM client. The three lifecycle events still run for all middleware, and for a statement, `beforeCompile` and `beforeEncode` have already run for all. `onRow` doesn't run, because no row comes from the database. If a whole call is answered, no statement is started, so the hooks for statements don't run. Only `beforeCompile` can run, if a middleware asks for the hash of the call. *Explained in:* [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-49123]: **POS-49123.** A cache should stand first in the list of middleware. *Scope:* Usually, because the first answer wins.

For a SQL database, the [contract signature](../runtime-and-middleware.md#the-client-only-warns-if-the-database-has-a-different-contract) is compared before a statement can be answered.[^POS-81178] So an answer to a statement doesn't suppress the warning. If a whole call of the ORM client is answered, there is no statement, and nothing is compared for it.

[^POS-81178]: **POS-81178.** The runtime must compare the contract signature before a middleware can answer a statement, so that the answer doesn't suppress the warning. *Scope:* The first statement of a client on a SQL database. If a whole call of the ORM client is answered, there is no statement, and nothing is compared for it.

## Answers from middleware can be wrong in transactions or on dedicated connections

An answer from middleware leaves out the database, so nothing that depends on the connection plays a part in it:

- **In a transaction** (`ctx.inTransaction()`), a read has to see the transaction's own changes, which aren't committed yet.[^POS-85036]
- **On a dedicated connection,** which the application or an extension keeps for certain queries (`ctx.scope` is `'connection'`), settings such as a role can decide which rows a query returns. On Supabase, for example, all queries for a user run on such a connection. An answer that was stored for one user must not reach another.[^POS-66069]

[^POS-85036]: **POS-85036.** A middleware that keeps results must neither answer a read in a transaction from them nor keep the result of such a read. *Scope:* Every middleware like the cache, because the read has to see the transaction's own changes, which others must not see yet. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [The cache](the-cache.md#the-cache-never-answers-a-read-in-a-transaction-or-on-a-dedicated-connection)
[^POS-66069]: **POS-66069.** A result that was stored for one user must not reach another: a middleware that keeps results must leave out reads on a connection that somebody holds, unless it knows that no setting of the connection decides what they return. *Scope:* Every middleware like the cache. On Supabase, all queries for a user run on such a connection. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [The cache](the-cache.md#the-cache-never-answers-a-read-in-a-transaction-or-on-a-dedicated-connection)

A middleware that keeps results neither answers such a read from them nor keeps what it returns. Prisma ORM's cache goes by this.[^POS-91226] The context shows both cases. On a dedicated connection, a middleware may answer from its results and keep new ones if it knows that no setting there decides which rows come back. A key that is computed from a statement contains its parameters, but not who has asked. If the rows depend on the user in a way that the statement doesn't show, the user has to be added to the key. The cache also takes a key that somebody has written into the query, such as `profile`. This one contains no parameters, so it has to name the user whenever the rows depend on the user ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).[^POS-17502]

[^POS-91226]: **POS-91226.** The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results. *Scope:* Every read, also an annotated one. *Explained in:* [Glossary](../../glossary.md#dedicated-connection), [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Extending the runtime](extending.md#no-query-may-run-without-the-user-that-your-extension-sets), [The cache](the-cache.md#the-cache-never-answers-a-read-in-a-transaction-or-on-a-dedicated-connection)
[^POS-17502]: **POS-17502.** If the rows of a cached read depend on the user or the tenant, the key has to name this user or tenant. *Scope:* Every key, whether it is computed or named in the annotation, because one user or tenant (one customer of a multi-tenant application) otherwise gets the rows of another. A computed key contains the parameters, so it is enough if the application itself writes the user or the tenant into the query as a parameter. A condition that middleware adds doesn't protect a cached read: a call of the ORM client is answered before there is a statement, and the computed key may lack the condition. The annotation then has to name a key that contains the user or the tenant. The cache's option `deriveKey` can't replace this: it isn't used for a call of the ORM client, nor if the annotation names a key. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [The cache](the-cache.md#if-rows-depend-on-the-user-the-cache-key-must-name-the-user)

## Put values from outside into parameters when you rewrite a query

If you put a value from outside into the SQL itself, SQL injection is possible.[^POS-24473] You are also responsible for a valid query, because Prisma ORM doesn't check the one that you return.[^POS-45740] A rewritten query is a new tree that a middleware returns from `beforeCompile`.[^POS-58249] The middleware below leaves out deleted users. It is the example only because it is short. For soft delete, Prisma ORM recommends another way: a function that hides deleted rows, which a query of the ORM client applies with [`with`](../queries/orm-client.md#you-can-share-part-of-a-query-as-a-method-or-function) ([ADR 293](../../../architecture%20docs/adrs/ADR%20293%20-%20Validations,%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)).[^POS-71901]

[^POS-24473]: **POS-24473.** A middleware that puts a value from outside into a query must put it there as a parameter, with `ParamRef.of` and the codec, and never as a literal. *Scope:* Queries on SQL databases. `LiteralExpr.of` is for fixed values only, because it writes the value into the SQL itself.
[^POS-45740]: **POS-45740.** The author of a middleware that rewrites a query is responsible for a valid query. *Scope:* Queries on SQL databases.
[^POS-58249]: **POS-58249.** The nodes of a syntax tree must never change, so that whoever wants another query makes a new tree. *Scope:* Every query on SQL databases, also in middleware.
[^POS-71901]: **POS-71901.** For soft delete, an application should use a nullable column such as `deletedAt` and a function that hides the deleted rows, which its queries apply with `with`. *Scope:* The ORM client on every database. Prisma ORM has nothing of its own for it. On SQL databases, a middleware that rewrites queries is possible, too. *Explained in:* [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough)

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

This middleware covers queries that begin at the table `users`. Users that are joined or read in a subquery would need more code.[^POS-511494]

[^POS-511494]: **POS-511494.** A middleware that adds a condition to queries has to add it for each table with such data, also for one that is joined or read in a subquery. *Scope:* Queries on SQL databases, for example a condition for the tenant, such as a customer, or one that leaves out deleted rows. Prisma ORM doesn't report a table that was left out, and the query then returns rows that it must not. A table that is named only in raw SQL, the middleware can't see (POS-824589).

The nodes of the tree can't be changed, so `withWhere` returns a new tree.[^POS-58249] The log says at debug level which middleware has returned one.[^POS-65519] The plan carries no note of it.

[^POS-65519]: **POS-65519.** If a middleware has rewritten a query, the log must say at debug level which one it was, and the plan itself carries no note of it. *Scope:* Every query on SQL databases that `beforeCompile` changes.

Prisma ORM doesn't check the changed query before its SQL is written.[^POS-29580] If it names a table that doesn't exist, this shows only later. Its author is responsible for a valid query.[^POS-45740]

[^POS-29580]: **POS-29580.** Prisma ORM doesn't check a query that a middleware has rewritten before its SQL is written. *Scope:* Queries on SQL databases. A mistake shows only later, when the SQL is written or in the database.

A value that comes from a user goes into the tree as a parameter, together with the codec that converts it: `ParamRef.of(value, { codec: { codecId: 'pg/text@1' } })`.[^POS-24473] It then reaches the database separately from the SQL. `LiteralExpr.of(value)` puts the value into the SQL itself, and is meant for fixed values only. With a value from outside, it would allow SQL injection.

## Middleware alone can't keep the data of tenants apart

Prepared statements, the cache and raw SQL can get past the condition that middleware adds, so a multi-tenant application needs a safeguard in the database as well.[^POS-900513] In such an application, the condition for the *tenant*, the customer to whom the data belongs, has to be in each query, or somebody sees the rows of others. This can go wrong in four places:

[^POS-900513]: **POS-900513.** A rule that nobody may ever get around has to be enforced in the database, and not by middleware alone. *Scope:* Every application, for example a multi-tenant one that keeps the data of its customers apart. Middleware can add nothing to raw SQL, a prepared statement keeps the condition from the moment when it was prepared, the cache can answer before a condition is added, and what an extension sends on the connection itself passes no middleware. An example of a safeguard in the database is row-level security. *Explained in:* [Principles](../../principles.md#high-level-abstractions-must-have-escape-hatches), [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query)


- **Each table with data of customers needs the condition,** also one that is joined or read in a subquery.[^POS-511494]
- **If the middleware finds no customer, it has to stop the query,** and not let it pass without the condition.[^POS-896405]
- **A prepared statement keeps the customer from the moment when it was prepared.** An application therefore sends such a query as an ordinary one.[^POS-413225] If it prepares the query when the server starts, there is no customer yet, and the middleware stops it.
- **The cache looks only at the key.** It answers a call of the ORM client before there is a statement, so the condition isn't added, and a computed key may lack it. For a query of the query builder, it is added, but with a key that the application has written, the cache still returns what it has under this key. So if the rows depend on the customer, the application has to write a key that names them ([The cache](the-cache.md)).[^POS-516026]

[^POS-896405]: **POS-896405.** A middleware that adds a condition for the tenant to each query has to stop a query for which it finds no tenant, and never let it pass without the condition. *Scope:* Queries on SQL databases for data that belongs to tenants, such as the customers of an application. This also stops such a query from being prepared when the server starts, which is right. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Prepared statements](prepared-statements.md#a-prepared-query-has-to-contain-the-tenants-condition-itself)
[^POS-413225]: **POS-413225.** An application must not prepare a query to which middleware is to add a condition that depends on the present request, such as the one for a tenant. *Scope:* SQL databases. The condition would stay as it was when the query was prepared, so a run for another tenant returns the rows of the first, or those of all tenants if there was no tenant yet. The application sends the query as an ordinary one, or its author writes the condition into it, with a parameter that each run supplies. The second doesn't help if a middleware stops every query without a tenant, or adds its own condition for the first one. *Explained in:* [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Runtime and middleware: A prepared statement keeps what middleware added when it was prepared](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Prepared statements](prepared-statements.md#a-prepared-query-has-to-contain-the-tenants-condition-itself)
[^POS-516026]: **POS-516026.** An application whose middleware adds a condition for the tenant should write a key that names the tenant for each cached read, and not rely on the computed key. *Scope:* SQL databases, for example a multi-tenant application that keeps the data of its customers apart. For a call of the ORM client, the computed key may lack a condition or a value that only a middleware adds. For a query of the query builder, the condition is added, but with a key that the application has written, the cache returns what it has under this key. *Explained in:* [The cache](the-cache.md#if-rows-depend-on-the-user-the-cache-key-must-name-the-user)

Middleware can't add the condition to raw SQL at all.[^POS-17697] More on the safeguard is on another page ([Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query)).

## A middleware keeps its state in the activity's context

All hooks of an activity get the same context, `ctx`. `beforeCompile` is an exception: it also runs when a statement is prepared or the hash of a call is computed. It then gets a context of its own, and what it keeps in `ctx.state` isn't there in the later hooks.[^POS-29827] The most important parts of `ctx` are:

[^POS-29827]: **POS-29827.** All hooks of an activity must get the same context. *Scope:* Every activity on every database. The exception is `beforeCompile` when it runs outside of an activity: when a statement is prepared, and when the hash of a call of the ORM client is computed. It then gets a context of its own, and what it keeps in `ctx.state` isn't there in the later hooks. *Explained in:* [Glossary](../../glossary.md#activity)

- **`ctx.state(key)`** is an object for the middleware's own data. It belongs to this activity alone, and is dropped when the activity is finalized.[^POS-88566] So two runs of the same plan at the same time can't mix up their data. If the key is a `Symbol`, no other middleware can reach the object by accident.[^POS-71492]
- **`ctx.parent`** is the context of the activity above. A tracer finds the span there to which its own belongs.[^POS-73758]
- **`ctx.inTransaction()`** says whether there is a transaction above. A transaction for which this is true is a savepoint.[^POS-55806]
- **`ctx.scope`** says whether the activity was started on the client's runtime, on a connection, or on a transaction.[^POS-75971]
- **`ctx.signal`** is the signal with which the application can abort the query. A middleware that calls a service passes it on.[^POS-11928]
- **`ctx.mode`** is `strict` or `permissive`. The application sets it as the option `mode` of the client, and it is the only setting that applies to all middleware.[^POS-99201] One that finds a violation of its rules can use it to decide whether it stops the statement or only warns.[^POS-20552]

[^POS-88566]: **POS-88566.** The state that a middleware keeps with `ctx.state(key)` must belong to one activity alone, and be dropped when the activity is finalized. *Scope:* Every activity on every database, so that two runs of the same plan at the same time can't mix up their data. *Explained in:* [Glossary](../../glossary.md#activity)
[^POS-71492]: **POS-71492.** A middleware that wants its state for itself should use a `Symbol` as the key of `ctx.state`. *Scope:* Every middleware. A string is allowed, too, but two that use the same key share the object.
[^POS-55806]: **POS-55806.** A savepoint must appear to middleware as a transaction beneath another activity, for which `ctx.inTransaction()` is true. *Scope:* SQL databases, also for the savepoint of a write of the ORM client. The statements that open and end it don't appear. *Explained in:* [Glossary](../../glossary.md#activity)
[^POS-75971]: **POS-75971.** Middleware must be able to tell from the context of an activity whether there is a transaction above it, and whether it was started on the client's runtime, on a connection, or on a transaction. *Scope:* Every activity on every database, with `ctx.inTransaction()` and `ctx.scope`.
[^POS-11928]: **POS-11928.** A middleware that calls a service should pass on the signal with which the application can abort the query. *Scope:* Every middleware, if the application has given a signal. It is `ctx.signal`.
[^POS-99201]: **POS-99201.** `mode`, which is `strict` or `permissive`, must be the only setting that applies to all middleware. *Scope:* Every client. Whatever else a middleware can be told is an option of its own.
[^POS-20552]: **POS-20552.** A middleware may use `ctx.mode` to decide whether it stops a statement that breaks its rules or only warns. *Scope:* Every middleware. The runtime itself doesn't act on it.

The context also has the contract, the log, and a hash of a statement, from which a cache can make its key.[^POS-38878]

[^POS-38878]: **POS-38878.** The hash of a statement must be computed from the contract's storage hash, the text and the parameters, and not show in which way the query was written. *Scope:* The hash that can serve as the key of a cached result. On MongoDB, the command takes the place of the text and the parameters. SQL that differs only in spaces or in upper and lower case has another hash. *Explained in:* [Plans, and new ways to write a query](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [The cache](the-cache.md#if-rows-depend-on-the-user-the-cache-key-must-name-the-user)

A middleware that reports queries to another system should leave out the SQL and the values of the parameters, unless its user has asked for them.[^POS-53296] These can contain personal data ([ADR 024](../../../architecture%20docs/adrs/ADR%20024%20-%20Telemetry%20Schema.md)).

[^POS-53296]: **POS-53296.** A middleware that reports queries to another system should by default leave out the SQL text and the values of the parameters, because they can contain personal data. *Scope:* Every such middleware, unless its user has asked for them.

## An error in a hook usually reaches the caller

An error in `activityFinalized` is only logged[^POS-97150], and so is one in `activityEnded` after a failure.[^POS-33190] In the other cases, the caller gets the error:

[^POS-97150]: **POS-97150.** If a middleware throws in `activityFinalized`, its error must only be logged. *Scope:* Every activity on every database, because a caller who got an error now might repeat a write that is already stored. *Explained in:* [Glossary](../../glossary.md#lifecycle-event), [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final), [Creating and closing a client](client.md#the-client-logs-to-the-console-by-default)
[^POS-33190]: **POS-33190.** If a middleware throws in `activityEnded` of an activity that has failed, or of a transaction that was rolled back because its function has thrown, its error must only be logged, and the caller must get the original error. *Scope:* Every activity on every database, and savepoints as well as transactions. If somebody calls `rollback()` by hand and it succeeds, there is no original error, and the call fails with the hook's error. *Explained in:* [Glossary](../../glossary.md#lifecycle-event)

- **In a hook that runs before the statement is sent:** nothing reaches the database, the hooks of the middleware after it aren't called for this step, and the caller gets the error.[^POS-41385] This is how a middleware refuses a statement.
- **In `activityEnded` of an activity that has succeeded:** the caller gets the error.[^POS-39195] Outside of a transaction, a write is stored all the same, and is finalized as committed. Within one, the error makes the function of the transaction throw, unless somebody catches it, and the transaction is then rolled back. If it is the transaction itself that has ended with a commit, the changes stay. The caller also gets the error if the application has stopped reading the rows of a query, unless an error of the application's own has ended the loop.[^POS-34350]
- **In `activityEnded` of an activity that has failed, or of a transaction that was rolled back because its function has thrown:** the error is only logged. The caller gets the original error, which says why.[^POS-33190]
- **In `activityFinalized`:** the error is only logged.[^POS-97150] The work is done, and a caller who got an error now might repeat a write that is already stored.

[^POS-39195]: **POS-39195.** If a middleware throws in `activityEnded` of an activity that has succeeded, the caller must get the error, and what the database has done stays as it is. *Scope:* Every activity, except a transaction or savepoint that was started with a function and rolled back: there, the hook's error is only logged, and the caller gets the original error. If somebody calls `rollback()` by hand, this call fails with the hook's error. Outside of a transaction, a write is stored all the same and is finalized as committed. Within one, the error makes the function throw, unless somebody catches it, and the transaction is then rolled back. *Explained in:* [Glossary](../../glossary.md#lifecycle-event), [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-34350]: **POS-34350.** If a middleware throws in `activityEnded` of a statement whose reading the application has stopped, the caller must get the error. *Scope:* Every query on every database. If an error of the application has ended the loop, the caller gets this error instead. If closing the rows has failed, too, the statement has failed, and the error of the middleware is only logged. *Explained in:* [Glossary](../../glossary.md#lifecycle-event)

All middleware that was told of the start is also told of the end, even if one of them throws there.[^POS-56392] If several throw after an activity has succeeded, or after the application has stopped reading the rows of a query, the caller gets the first of these errors.[^POS-19534]

[^POS-56392]: **POS-56392.** Middleware that was told of the start of an activity must also be told of its end, even if another one throws there. *Scope:* Every activity that ends, on every database.
[^POS-19534]: **POS-19534.** If several middleware throw when an activity has ended, the caller must get the first error. *Scope:* Activities that have succeeded, and statements whose reading the application has stopped, on every database. There are two exceptions, in which the caller gets the original error: a transaction or savepoint that was started with a function and rolled back, and a loop that an error of the application has ended.

A middleware that tells another service of each new order therefore uses `activityFinalized`, so that it doesn't announce an order that is rolled back.[^POS-93954] If it must not miss one, it also sends the message when the outcome is `unknown`, and may then announce an order that wasn't stored.[^POS-56672] And if the service can't be reached, only the log says so. Such a middleware alone doesn't guarantee that each message arrives.[^POS-95375]

[^POS-56672]: **POS-56672.** A middleware that must not miss a change has to treat the outcome "unknown" like "committed". *Scope:* Every middleware that acts on `activityFinalized`, for example one that removes entries of a cache. The price is that it can also act on a change that wasn't stored, for example announce an order that doesn't exist. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)
[^POS-95375]: **POS-95375.** A middleware alone doesn't guarantee that each message about a change arrives at another service. *Scope:* Every middleware that reports changes. If the service can't be reached, only the log says so.

## `activityFinalized` reports whether the changes were committed

The outcome is `committed`, `rolled-back` or `unknown`.[^POS-58291] It follows what the database has reported, and not an error that is thrown in `activityEnded`.[^POS-18241] It can be wrong if a client without a pool sends a query through `db` [while a transaction is open on the client's only connection](transactions.md#in-a-transaction-you-write-queries-on-tx-instead-of-db): the change is then reported as `committed` before the transaction has committed.[^POS-60481] Each activity is finalized at most once.[^POS-48689] One that doesn't end is never finalized, for example because the process stops before, or because somebody reads rows by hand with `next()` and drops the iterator without calling `return()`.

[^POS-18241]: **POS-18241.** The outcome of an activity must follow what the database has reported, and not an error that a hook throws in `activityEnded`. *Scope:* Every activity on every database. A statement that a hook stops before it is sent has failed: outside of a transaction, its outcome is unknown, and so is that of a transaction that commits after it.
[^POS-60481]: **POS-60481.** If a query is sent through `db` while a transaction is open on the only connection of a client without a pool, middleware is told that its change was committed before the transaction has committed. *Scope:* PostgreSQL, on a connection of the serverless client or on a client that was given a single client of the library `pg`. The runtime can't see that the query runs in the transaction. *Explained in:* [Transactions](transactions.md#in-a-transaction-you-write-queries-on-tx-instead-of-db)
[^POS-48689]: **POS-48689.** An activity must be finalized at most once. *Scope:* Every activity on every database. One that doesn't end is never finalized, for example because the process stops before, or because somebody reads rows by hand with `next()` and drops the iterator without calling `return()`.

A middleware reads the outcome in the result of the hook, as in this one, which logs the outcome of each transaction:

```ts
async activityFinalized(activity, result, ctx) {
  if (activity.kind === 'transaction') ctx.log.info({ event: 'transaction', outcome: result.outcome });
}
```

Outside of a transaction, an activity is finalized right after it has ended:[^POS-27225]

[^POS-27225]: **POS-27225.** An activity outside of a transaction must be finalized right after it has ended. *Scope:* Statements, calls of the ORM client and other activities of packages. On MongoDB, this is so for every statement, because the client has no transactions there. *Explained in:* [Glossary](../../glossary.md#finalized), [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)

- **A statement** is `committed` if it succeeded. If it failed, or the caller stopped reading its rows, the outcome is `unknown`, because the database may have carried it out.[^POS-17873] The runtime doesn't look at the reason for the failure. So the outcome is also `unknown` if the statement was never sent.
- **A call of the ORM client** is `committed` if it succeeded and everything beneath it is `committed`. Otherwise it is `unknown`.[^POS-66209]

[^POS-17873]: **POS-17873.** A statement outside of a transaction must be finalized as committed if it succeeded, and as unknown if it failed or the caller stopped reading its rows. *Scope:* Every such statement on every database, whatever the reason for the failure, also if the statement was never sent. If the statement ran in a transaction that the runtime couldn't see, this outcome can be wrong (POS-60481).
[^POS-66209]: **POS-66209.** A call of the ORM client outside of a transaction must be finalized as committed only if it succeeded and everything beneath it is committed, and otherwise as unknown. *Scope:* SQL databases. The same applies to every activity of a package.

In a transaction, all activities are finalized when it ends, with its outcome:[^POS-76154]

[^POS-76154]: **POS-76154.** The activities in a transaction must be finalized when it ends, with the outcome of the transaction. *Scope:* SQL databases. Those in a savepoint that is rolled back are finalized at once. One that is still running when the transaction ends is finalized when it ends itself, with the same outcome, and so is everything beneath it. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)

| What happened | Outcome |
| --- | --- |
| The commit succeeded, and no statement had failed | `committed`[^POS-55631] |
| The commit succeeded, but a statement had failed before | `unknown`[^POS-72537] |
| The commit failed, or PostgreSQL answered it with a rollback | `unknown`[^POS-66461] |
| The transaction was rolled back, could not begin, or ran out of time, and no commit was tried | `rolled-back`[^POS-69978] |

[^POS-55631]: **POS-55631.** A transaction must be finalized as committed if the commit succeeded and no statement in it had failed. *Scope:* SQL databases. A statement that failed in a savepoint that was rolled back doesn't count, and neither does one whose reading was stopped, unless closing its rows has failed.
[^POS-72537]: **POS-72537.** A transaction must be finalized as unknown if the commit succeeded but a statement in it had failed. *Scope:* SQL databases, because it depends on the database and the error which changes were kept. A statement that a middleware has stopped counts, too, and so does one that had started but not reached the driver when the commit was called, if it is refused before the database has answered the commit. A statement that is begun only after the commit was called is refused without an activity, and doesn't count. Neither does one that failed in a savepoint that was rolled back.
[^POS-66461]: **POS-66461.** A transaction whose commit failed must be finalized as unknown. *Scope:* The outermost transaction on SQL databases, also if PostgreSQL has answered the commit with a rollback. A savepoint that can't be released is rolled back, and finalized as rolled back.
[^POS-69978]: **POS-69978.** A transaction must be finalized as rolled back if it was rolled back, could not begin, or ran out of time, and no commit was tried. *Scope:* SQL databases, also if the rollback itself has failed.

The outcome in the second row is `unknown`, because it depends on the database and the error which changes were kept.[^POS-72537]

**A savepoint** that is rolled back is finalized at once, with all that is beneath it, and a statement that failed in it no longer counts.[^POS-70115] One that isn't rolled back is finalized with the outermost transaction.

[^POS-70115]: **POS-70115.** A savepoint that is rolled back must be finalized at once as rolled back, with all that is beneath it, and one that isn't must be finalized with the outermost transaction. *Scope:* SQL databases. If a savepoint around it is rolled back, it is finalized with that one, as rolled back. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)

**A statement whose rows are still being read** when its transaction ends is finalized when the reading ends, also if this is because the next read fails. It gets the outcome of the transaction.[^POS-36340]

[^POS-36340]: **POS-36340.** An activity that is still running when its transaction ends must be finalized when it ends itself, with the outcome of the transaction. *Scope:* SQL databases: a statement whose rows are still being read, also if the reading ends because the next read fails, and an activity that a package hasn't ended yet. *Explained in:* [Glossary](../../glossary.md#finalized)

## `activityFinalized` makes each transaction keep its activities in memory

If a middleware has this hook, the runtime keeps the activities of a transaction, with their plans and parameters, until the transaction ends, because it has to finalize them then.[^POS-89912] The more statements a transaction has, the more memory this takes. If none has it, nothing is kept.[^POS-16104] The cache has it.

[^POS-89912]: **POS-89912.** If a middleware has the hook `activityFinalized`, the runtime must keep the activities of a transaction, with their plans and parameters, until the transaction ends. *Scope:* SQL databases, if the middleware was given to the client when it was created. The cache has this hook. The more statements a transaction has, the more memory this takes.
[^POS-16104]: **POS-16104.** If no middleware has the hook `activityFinalized`, the runtime must not keep the activities of a transaction. *Scope:* SQL databases. It then keeps only whether a statement has failed.

## A hook that waits for a second connection can deadlock

In a transaction, `activityFinalized` must not wait for a second connection from the same pool.[^POS-53187] A hook can send statements itself.[^POS-70271] But this one runs while the transaction still holds its connection, and the commit returns to the caller only when all these hooks have finished.[^POS-63973] All connections can then be held by transactions that wait in this way. A slow hook also holds up the connection.

[^POS-53187]: **POS-53187.** In a transaction, the hook `activityFinalized` must not wait for another connection from the same pool. *Scope:* Every middleware on SQL databases, because all connections can be held by transactions that wait in this way. A query through the same runtime waits for one, too.
[^POS-70271]: **POS-70271.** A hook of a middleware may send statements itself. *Scope:* Every hook, except where it would wait for a connection (POS-53187) or a savepoint (POS-77400) that waits for it. Each such statement is an activity of its own, with its own hooks, so a hook that reacts to writes has to recognize those that it has sent itself.
[^POS-63973]: **POS-63973.** The commit or rollback of a transaction must return to the caller only when the hooks `activityFinalized` have finished for every activity that is finalized with it, and the transaction holds its connection until then. *Scope:* SQL databases, so a slow hook holds up the connection. The commit or rollback doesn't wait for an activity that is still running, such as a statement whose rows are still being read, nor for what has already ended beneath such an activity: their hooks run when it ends. When a savepoint is released, nothing is finalized yet.

For a similar reason, a hook that runs before its statement is answered must not wait for a transaction on the connection that the statement uses. This is a nested transaction on the same `tx`, one that is begun with `connection.transaction()`, or a write of the ORM client with several statements, which opens one.[^POS-77400] The new transaction waits for the statement, and the statement for the hook ([ADR 326](../../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)).

[^POS-77400]: **POS-77400.** A hook that runs before its statement is answered must not wait for a transaction that has to wait for this statement. *Scope:* Every middleware on SQL databases: a nested transaction on the same `tx`, a write of the ORM client with several statements on the same `tx`, and `connection.transaction()` on the connection on which the statement runs.

## An annotation tells a middleware something about one query

An *annotation* is a note that a user attaches to a single query, and that a middleware reads. The middleware defines which annotation there is, and whether it is meant for reads, for writes or for both:[^POS-56412]

[^POS-56412]: **POS-56412.** A middleware must define its own annotations, and say for each whether it is meant for reads, for writes or for both. *Scope:* Every annotation. There are no finer kinds yet, such as "insert", and they can be added without breaking anything. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)

```ts
export const auditAnnotation = defineAnnotation<{ actor: string }>()({
  namespace: 'audit',
  applicableTo: ['write'],
});
```

The `namespace` keeps the annotations of different middleware apart.[^POS-35820] `codecs` and the names of databases, such as `pg`, are reserved for Prisma ORM.[^POS-64016] With this annotation, a user can say for a single write who has made it. The middleware reads it with `auditAnnotation.read(activity)`. TypeScript refuses it on a read, and a check at run time does so for code without types.[^POS-55350]

[^POS-35820]: **POS-35820.** Each annotation must have a namespace, which keeps the annotations of different middleware apart. *Scope:* Every annotation. If a query gets two with the same namespace, the last one counts.
[^POS-64016]: **POS-64016.** The namespaces `codecs` and the names of databases, such as `pg`, must be left to Prisma ORM. *Scope:* The namespaces of annotations. Nothing refuses one that uses such a name, but Prisma ORM makes no promise for it.
[^POS-55350]: **POS-55350.** An annotation must be refused on a kind of query for which it isn't meant, by TypeScript and at run time. *Scope:* Every annotation, such as `cacheAnnotation` on a write. The check at run time is for code without types. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [The cache](the-cache.md#the-cache-keeps-only-the-reads-that-you-mark)

An annotation distinguishes only two kinds of queries, reads and writes.[^POS-56412] Finer ones, such as "insert", can be added later without breaking anything.

In the query builder, `annotate` is a method of its own. In the ORM client, it is called in a function at the end of the call, as in `all((meta) => meta.annotate(…))`.[^POS-61766] This function leaves room for other options that a single call may get later. A query in raw SQL can't have an annotation.[^POS-15760]

[^POS-61766]: **POS-61766.** A call of the ORM client must take its annotations in a function as its last argument, which leaves room for other options of a single call. *Scope:* The ORM client on SQL databases. In the query builder, `annotate` is a method of its own.
[^POS-15760]: **POS-15760.** A query in raw SQL can't have an annotation. *Scope:* Every raw statement on SQL databases. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [The cache](the-cache.md#the-cache-keeps-only-the-reads-that-you-mark)

An annotation belongs to what the user has annotated. On a call of the ORM client, it stands on the activity of the call, and the statements beneath it have none.[^POS-42248] If it were copied to them, it would say that the user had annotated each statement.
