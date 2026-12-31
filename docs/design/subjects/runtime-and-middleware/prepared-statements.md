---
type: Subject Page
title: "Prepared statements"
description: "What a prepared statement saves, how its parameters are declared, where it runs and how long it lives, and what happens if the database no longer knows it. For example: two calls of `db.prepare` with the same query give two independent statements. The first example is on Runtime and middleware."
x-presents: [POS-94449]
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Prepared statements

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

A *prepared statement* is a query whose SQL is written only once, by `db.prepare`, and which an application then runs again and again with different values.[^POS-74518] It saves work on each run. An ordinary query has its SQL written anew each time, its parameters converted, and the database parses the SQL and plans its work. A prepared statement saves the first of these. It can also save the parsing: most SQL databases can keep a parsed statement under a name for as long as the connection lives.[^POS-80864] This page speaks of SQL databases ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md)).

[^POS-74518]: **POS-74518.** A query that is run many times must need its SQL written only once, if the application prepares it with `db.prepare`. *Scope:* SQL databases. `db.prepare` itself needs no capability. A list as a parameter needs `db.scalarList`, and a read of the ORM client with `include` needs those with which related records are loaded in the same statement. On MongoDB, it is the command that is written only once. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared)
[^POS-80864]: **POS-80864.** The driver may have the database keep the parsed statement of a prepared statement, for as long as the connection lives. *Scope:* SQL databases. Each driver decides how, and the application can turn it off with `preparedStatements: false`.

## `db.prepare` takes the parameter types and a function for the query

```ts
const userById = await db.prepare({ id: 'pg/int4@1' }, (params) =>
  db.sql.public.users
    .select('id', 'email', 'country')
    .where((f, fns) => fns.eq(f.id, params.id))
    .build(),
);
```

The first argument of `db.prepare` gives the type of each parameter: `pg/int4@1` names the *codec* that converts the value. TypeScript derives from it what a run has to supply, and takes the type of the rows from the query.[^POS-14124] The function runs once.[^POS-18763] A value that it takes from anywhere else than `params` is therefore the same in every run. If a declared parameter isn't used, that is an error.[^POS-76906]

[^POS-14124]: **POS-14124.** The types of a prepared statement must follow from its declaration and its query: the values that a run has to supply from the codecs of the parameters, and the rows from the query. *Scope:* Every prepared statement.
[^POS-18763]: **POS-18763.** The function passed to `db.prepare` must run only once, so a value that it takes from anywhere else than its parameters is the same in every run. *Scope:* Every prepared statement.
[^POS-76906]: **POS-76906.** A declared parameter that the prepared query doesn't use must be an error. *Scope:* Every prepared statement, when it is prepared.

The query can come from the builder, from raw SQL, or be a read of the ORM client that takes only one statement.[^POS-60470] Writes of the ORM client can't be prepared.[^POS-29874]

[^POS-60470]: **POS-60470.** A prepared query may come from the query builder, from raw SQL, or be a read of the ORM client. *Scope:* SQL databases. A read of the ORM client with `include` can be prepared only if the contract lists the capabilities with which related records are loaded in the same statement.
[^POS-29874]: **POS-29874.** A write of the ORM client can't be prepared. *Scope:* Every write of the ORM client. A write in the query builder or in raw SQL can.

`undefined` as a value is refused, because it has no meaning in SQL. For no value, there is `null`.[^POS-45888]

[^POS-45888]: **POS-45888.** A parameter of a prepared statement whose value is missing or `undefined` must be refused before anything is sent. *Scope:* Every run of a prepared statement. For no value, there is `null`.

**On PostgreSQL, one parameter can be a list.**[^POS-86405] A query for several ids then has the same SQL for any number of them, so one prepared statement is enough. The database needs arrays for this, so the contract has to list the [capability](../databases/capabilities.md) `db.scalarList`.[^POS-85567] The price is that PostgreSQL may plan the query without regard to the length of the list, which can be slower.

[^POS-86405]: **POS-86405.** A parameter of a prepared statement may be a list, so that one statement serves any number of values. *Scope:* PostgreSQL. In the query builder: in filters with `in` and `notIn`, compared with a list column by `eq` and `ne`, and as the value of a list column in an update, but not in an insert. In the ORM client: only with `in` and `notIn` on a field with a single value, if neither the list nor its elements may be `null`. In raw SQL: anywhere. The price is that PostgreSQL may plan the query without regard to the length of the list, which can be slower.
[^POS-85567]: **POS-85567.** A list as a parameter of a prepared statement must need the capability `db.scalarList` in the contract. *Scope:* SQL databases. Only PostgreSQL provides it.

## You pass each run its connection or transaction

The first argument of `query` is `tx`, a connection, the client's runtime, which takes any free connection, or on Supabase the client for a role, which runs the statement in this role.[^POS-86603] A statement that returns only the number of changed rows is run with `execute` in place of `query`, in the same way. So a statement that was prepared when the server started can run in any transaction.[^POS-44758] It then sees what the transaction has written.

[^POS-86603]: **POS-86603.** Each run of a prepared statement must name where it is to run: on the client's runtime, on a connection, or in a transaction. *Scope:* Every run, with `query` and with `execute`. On Supabase, the client for a role takes the place of the runtime. On MongoDB, only the runtime.
[^POS-44758]: **POS-44758.** A prepared statement must be able to run in any transaction and on any connection of the application, wherever it was prepared. *Scope:* SQL databases, for the same contract. It then sees what the transaction has written.

If the argument could be left out, the statement would run on the client that has prepared it.[^POS-86603] Somebody who forgets it in a transaction would then get a query outside of it, and nothing would show this.

## The SQL is kept as long as the prepared statement

The SQL belongs to the value that `db.prepare` has returned.[^POS-93985] If the application drops this value, the SQL is gone. What the database keeps belongs to the connection, and ends with it.[^POS-80864] So there is no method to dispose of a prepared statement: it would have nothing left to do.[^POS-82215]

[^POS-93985]: **POS-93985.** The SQL of a prepared statement must be kept as long as the application keeps the value that `db.prepare` has returned, and no longer. *Scope:* Every prepared statement on SQL databases.
[^POS-82215]: **POS-82215.** A prepared statement must have no method to dispose of it. *Scope:* Every prepared statement.

Two calls of `db.prepare` with the same query give two independent statements.[^POS-94449] If Prisma ORM shared one between them, it would also have to decide how long to keep it, and the user couldn't tell any more what is reused.

[^POS-94449]: **POS-94449.** Two calls of `db.prepare` with the same query must give two independent statements. *Scope:* Every call of `db.prepare`. Prisma ORM shares nothing between them, because the user couldn't tell any more what is reused.

`db.prepare` itself sends nothing.[^POS-64711] The database learns of the statement on the first run on each connection.

[^POS-64711]: **POS-64711.** `db.prepare` must send nothing to the database. *Scope:* Every call of `db.prepare`, on every database. If the driver has the database keep the statement, the database learns of it on the first run on each connection. MongoDB keeps none, and neither does a SQL database with `preparedStatements: false`.

## Middleware can rewrite a prepared query only once

An interceptor that rewrites a query changes its SQL. So it can run only when the statement is prepared.[^POS-39440] If it added a condition for the customer of the present request, this condition would stay the same in every later run.

[^POS-39440]: **POS-39440.** Middleware must be able to rewrite a prepared query only once, when it is prepared. *Scope:* SQL databases, with the hook `beforeCompile`, because its SQL would change otherwise. A condition that depends on the present request would stay the same in every later run. *Explained in:* [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Runtime and middleware: A prepared statement keeps what middleware added when it was prepared](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Runtime and middleware: Middleware alone can't enforce a rule for every query](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Writing a middleware](writing-middleware.md#to-refuse-a-statement-use-beforeencode-and-to-log-it-activityended)

All other hooks run each time, as for any other statement: those that change parameters, answer the query or look at its rows, and the events for its beginning and end.[^POS-46533]

[^POS-46533]: **POS-46533.** All hooks of middleware except the one that rewrites a query must run on each run of a prepared statement. *Scope:* Every prepared statement. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared)

## A prepared query has to contain the tenant's condition itself

Middleware can't be relied on for a condition that depends on the present request, such as the one for a *tenant*, a customer whose data is kept apart from that of others, because a prepared query is rewritten only once. If the rows depend on the customer, the query either isn't prepared, or its author writes the condition into it, with a parameter that each run supplies[^POS-413225]:

[^POS-413225]: **POS-413225.** An application must not prepare a query to which middleware is to add a condition that depends on the present request, such as the one for a tenant. *Scope:* SQL databases. The condition would stay as it was when the query was prepared, so a run for another tenant returns the rows of the first, or those of all tenants if there was no tenant yet. The application sends the query as an ordinary one, or its author writes the condition into it, with a parameter that each run supplies. The second doesn't help if a middleware stops every query without a tenant, or adds its own condition for the first one. *Explained in:* [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Runtime and middleware: A prepared statement keeps what middleware added when it was prepared](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Writing a middleware](writing-middleware.md#middleware-alone-cant-keep-the-data-of-tenants-apart)

```ts
const ordersOf = await db.prepare({ customerId: 'pg/int4@1' }, (params) =>
  db.sql.public.orders
    .select('id', 'total')
    .where((f, fns) => fns.eq(f.customerId, params.customerId))
    .build(),
);

const orders = await ordersOf.query(db.runtime(), { customerId });
```

A middleware that stops every query for which it finds no customer also stops this one, if it is prepared when the server starts.[^POS-896405] To prepare it only during a request doesn't help either: the middleware then adds its condition for the first customer, which stays in the statement, so for everybody else the query returns nothing. Such an application sends the query as an ordinary one ([Runtime and middleware](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared)).[^POS-413225]

[^POS-896405]: **POS-896405.** A middleware that adds a condition for the tenant to each query has to stop a query for which it finds no tenant, and never let it pass without the condition. *Scope:* Queries on SQL databases for data that belongs to tenants, such as the customers of an application. This also stops such a query from being prepared when the server starts, which is right. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Writing a middleware](writing-middleware.md#middleware-alone-cant-keep-the-data-of-tenants-apart)

## The driver prepares a statement again if the database has lost it

The database may no longer have a prepared statement, for example after somebody has reset the session. The same applies if what the database has prepared is out of date, for example because a migration has changed the type of a column. The driver then prepares the statement again and repeats it once.[^POS-35814] If this fails, too, the application gets an error with a [code of its own](../../../reference/error-reference.md).[^POS-21876]

[^POS-35814]: **POS-35814.** If the database no longer has a prepared statement, or its plan is out of date, the driver must prepare it again and repeat it once. *Scope:* SQL databases, for drivers that have the database keep it. The driver doesn't repeat it if the first attempt may have stored something, or if its transaction or savepoint has begun to end. How a driver recognizes the case is different for each database.
[^POS-21876]: **POS-21876.** If a prepared statement fails again after the driver has prepared it anew, the application must get an error with a code of its own. *Scope:* SQL databases. The code is `DRIVER.PREPARE_FAILED`.

This differs from a [broken connection](../runtime-and-middleware.md#if-a-connection-breaks-you-decide-whether-to-try-again), after which nothing is sent again: here the database has answered.[^POS-15191] The driver repeats a statement only if it can tell that the first attempt has stored nothing.[^POS-53161] It also doesn't repeat it if its transaction has begun to end, because the second attempt would then run outside of the transaction. How a driver recognizes the case is different for each database.

[^POS-15191]: **POS-15191.** A driver for a SQL database must not send a statement again after its connection has failed or the answer has taken too long: the application gets the error and decides itself whether to retry. *Scope:* Every statement, read or write, inside or outside of a transaction. A driver repeats only a prepared statement that has failed because the database no longer has it or because its plan is out of date, and only if the first attempt can't have stored anything. *Explained in:* [Adding a database](../databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection), [Errors](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database), [Runtime and middleware](../runtime-and-middleware.md#if-a-connection-breaks-you-decide-whether-to-try-again)
[^POS-53161]: **POS-53161.** The driver may repeat a prepared statement only if it can tell that the first attempt has stored nothing, and not if its transaction or savepoint has begun to end. *Scope:* SQL databases. Otherwise the application gets the original error.

## Some connection poolers need prepared statements turned off

A *pooler* is a program that shares a few connections to the database among many clients. Some can give each statement another connection, and the prepared statement isn't known there. The application then sets the driver's option `preparedStatements` to `false`.[^POS-12470] The SQL is still written only once, but the database parses it on each run.

[^POS-12470]: **POS-12470.** Behind a pooler that can give each statement another connection, the application has to set the driver's option `preparedStatements` to `false`. *Scope:* SQL databases whose driver has the database keep prepared statements. The SQL is still written only once.

The driver doesn't try to find out by itself whether there is such a pooler.[^POS-78154] This can't be told reliably, and a wrong guess would cause errors in the middle of the work.

[^POS-78154]: **POS-78154.** A driver must not try to find out by itself whether a pooler stands before the database. *Scope:* The choice whether the database keeps prepared statements, on SQL databases, because it can't be told reliably.
