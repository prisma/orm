---
type: Subject Page
title: "Runtime and middleware"
description: "How Prisma ORM runs a query inside the application, from the creation of the client to the result: the check of the contract signature, the steps that each plan goes through, reading rows, middleware, transactions, prepared statements, broken connections and closing. For example: a contract signature that differs only gives a warning, and never stops the application. What a query means belongs to \"Queries\", and what the adapter and the driver do to \"Databases\"."
x-presents: [POS-35519]
x-belongs-to: /design/overview.md
---

# Runtime and middleware

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The *runtime* is the part of Prisma ORM that runs queries, inside the application. It gets each query as a *[plan](../glossary.md#plan)*, a value that describes one statement. The *[adapter](../glossary.md#adapter)* writes the plan in the language of the database, the *[driver](../glossary.md#driver)* sends it, and the runtime returns the result. An application uses the runtime through its *client*, the object `db`. The client is created from the *[contract](../glossary.md#contract)*, the description of the data that the application needs.

The runtime brings queries, transactions and prepared statements to the database, and their results back.[^POS-71751] Whatever else an application wants, such as a log of slow queries or a cache, is left to *[middleware](../glossary.md#middleware)*: code that the runtime calls while it works. A middleware can observe a query, change it, stop it, or answer it in place of the database.[^POS-85076]

[^POS-71751]: **POS-71751.** The runtime must only bring queries, transactions and prepared statements to the database and their results back, and leave everything else that an application wants to middleware. *Applies to:* Every runtime. A log of slow queries and a cache are examples of what is left to middleware. On SQL databases, the runtime also compares the contract signature and checks the capabilities of the connection, and warns.
[^POS-85076]: **POS-85076.** A middleware must be able to observe a query, change it, stop it, or answer it in place of the database. *Applies to:* Every query on every database, with two limits. The query itself can be changed only on SQL databases, and not where it is raw SQL. On MongoDB, values that are written directly into a query of the query builder or into a raw command can't be changed.

The example on this page is a web server with a PostgreSQL database. Its contract has the models `User` and `Post`, and each user has an email and a country. The application does four things:

- It shows the ten newest users of a country on a web page that is opened often, so it caches this query.
- On every request, it looks up the user who is signed in.
- If somebody has signed up twice, it merges the two users: the posts move to the one that stays, and the other one is deleted.
- Every night, a script exports all users to a file.

[Queries](queries.md) explains how such queries are written.

## An application creates its client once, and the client connects when it is first used

The client gets the contract, the address of the database, and options such as the list of middleware:

```ts
import { createCacheMiddleware } from '@prisma/orm-extension-middleware-cache';
import postgres from '@prisma/orm-postgres/runtime';
import { contract } from './contract';
import { slowQueryWarning } from './slow-query-warning';

export const db = postgres({
  contract,
  url: process.env['DATABASE_URL']!,
  middleware: [createCacheMiddleware(), slowQueryWarning],
});
```

Creating the client opens no connection, and doesn't even need a URL.[^POS-22104] So a test or a tool can import this file, build a query and look at its plan, with no database within reach. The first query connects ([ADR 274](../../architecture%20docs/adrs/ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value,%20so%20every%20other%20option%20is%20inferred.md)).[^POS-16826]

[^POS-22104]: **POS-22104.** Creating a client must open no connection to the database and need no address. *Applies to:* Every client on every database, so that a test or a tool can import the file that creates it, and build plans without a database.
[^POS-16826]: **POS-16826.** The first query must connect the client by itself, so that nobody has to call `connect` before. *Applies to:* Every client that was created with the address of its database. The serverless client is the exception: each request opens a connection with `connect`.

On a server, all requests share this one client, and its driver keeps a pool of connections.[^POS-33961] Some platforms run code for each request instead, such as Cloudflare Workers. There, a connection that is kept from one request to the next can go stale, or be used by two requests at once. For such platforms, there is a *serverless client*. It holds no connection itself, and each request opens its own, on which queries are written in the same way ([Creating and closing a client](runtime-and-middleware/client.md)).[^POS-56561][^POS-90064]

[^POS-33961]: **POS-33961.** An application whose process serves many requests should create its client once and share it between them. *Applies to:* Applications on a server that runs for a long time. The driver keeps a pool of connections, except on SQLite, or if the application has passed a single client of `pg`. On a platform that runs code for each request, an application with PostgreSQL uses the serverless client instead.
[^POS-56561]: **POS-56561.** The serverless client must hold no database connection itself, and each request that sends a query must open its own. *Applies to:* PostgreSQL, with `postgresServerless`, for platforms that run code for each request, such as Cloudflare Workers. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request), [Supported platforms](supported-platforms.md#the-serverless-client-for-postgresql-opens-a-connection-for-each-request)
[^POS-90064]: **POS-90064.** A connection of the serverless client must have everything that the client made by `postgres()` has, except `connect`. *Applies to:* PostgreSQL. Code that was written for `db` of the one then also works with the other, if it sends every query in a transaction through `tx`, ends a loop over rows before the next query if `cursor` is set, and awaits every query before the connection is closed. A function for both types its parameter as `PostgresServerlessConnection<Contract>`, because `PostgresClient<Contract>` refuses a connection. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#a-serverless-client-opens-a-new-database-connection-for-each-web-request), [Supported platforms](supported-platforms.md#the-serverless-client-for-postgresql-opens-a-connection-for-each-request)

## The client warns if a SQL database was last signed for another contract, and runs the query all the same

When Prisma ORM *signs* a database, it records there which contract the database satisfies. This record is the *[contract signature](../glossary.md#contract-signature)*. A client for a SQL database reads it once, before it sends its first statement or takes a connection for a transaction.[^POS-35519][^POS-64409] If it is missing, can't be read, or names another contract than the application's, the client writes one warning to its log, which is the console if the application has set no other.[^POS-48319]

[^POS-35519]: **POS-35519.** When an application first uses a SQL database, the runtime must compare the contract signature with its own contract, and only warn if they differ. *Applies to:* Every client on a SQL database, unless the application turns it off with `verifyContractSignature: false`. *Why:* [Data contract](data-contract.md#hashes-identify-a-contract-and-db-verify-compares-the-databases-schema-with-it), [Errors](errors.md#prisma-orm-warns-about-a-problem-that-neednt-stop-the-work)
[^POS-64409]: **POS-64409.** The runtime must read the contract signature only once, before its first statement or before it takes a connection to hold, whichever comes first. *Applies to:* Every runtime for a SQL database, unless the application has turned the check off with `verifyContractSignature: false`. A client such as `db` has one runtime. With the serverless client, each connection has its own, so each reads the signature once. The runtime with which the Supabase extension queries Supabase's own tables doesn't read it. If the database can't be reached, this doesn't count, and the next use makes the check.
[^POS-48319]: **POS-48319.** If the contract signature is missing or can't be read, the client must write one warning to its log and run the query, as for a signature that names another contract. *Applies to:* Every client on a SQL database, also if the server has answered the attempt to read it with an error. With the serverless client, each connection warns once. If the database can't be reached, the query fails instead, and nothing is logged.

Suppose that a new version of the server has the additional field `bio` in `User`, and starts a minute before the migration has added the column. The client warns. The query for the newest users fails during this minute, because it asks for `bio`, and the database reports that there is no such column. A query that counts the posts works as before.

If the client refused to run, the counting would fail, too. The signature is only a record that Prisma ORM keeps for itself, and an application must never stop serving its users because of it.[^POS-20659] To stop a deploy in such a case, there is the command `db verify` ([Migrations](migrations.md)).[^POS-42937]

[^POS-20659]: **POS-20659.** An application must never stop serving queries because of the contract signature. *Applies to:* Every client. The commands are another matter: `db verify`, `db sign` and `db migrate` stop if they can't read the signature. *Why:* [Errors](errors.md#prisma-orm-warns-about-a-problem-that-neednt-stop-the-work)
[^POS-42937]: **POS-42937.** To stop a deploy to a database that doesn't satisfy the contract, a team must run `db verify`, because the runtime only warns. *Applies to:* Every team that wants a deploy to stop in this case. The runtime has no strict mode for it.

If the database can't be reached at all, nothing has been compared. The query then fails with the error of the connection, and the next one makes the check.[^POS-58195] A client for MongoDB doesn't compare the signature at all ([ADR 333](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime's%20contract%20signature%20check%20only%20warns.md)).[^POS-10800]

[^POS-58195]: **POS-58195.** If the runtime can't reach the database to read the contract signature, the query must fail with the error of the connection, and the next one must make the check. *Applies to:* Every client on a SQL database, if there is no connection, if it breaks while the signature is read, or if a SQLite database is busy or locked. A server that answers with an error, for example because the sign-in is refused, has been reached: the client warns, and doesn't check again.
[^POS-10800]: **POS-10800.** A client for MongoDB doesn't compare the contract signature. *Applies to:* Every client on MongoDB. The commands do.

## The runtime takes each plan through the same steps, and sends at most one statement for it

The runtime accepts a plan only if it was built for the application's contract.[^POS-11784] The steps from the plan to the result are the same whether it comes from the ORM client, the query builder or raw SQL:[^POS-38564]

[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Applies to:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Why:* [Queries](queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-38564]: **POS-38564.** The runtime must take every plan through the same steps, whether it comes from the ORM client, the query builder or raw SQL. *Applies to:* Every plan. Middleware can't rewrite the text of raw SQL. The first two steps of a prepared statement, rewriting the query and writing its SQL, happen only once, when it is prepared.

1. On SQL databases, middleware can rewrite the query.[^POS-92282]
2. The adapter writes the plan as a statement in the language of the database.[^POS-25954]
3. Middleware can change the values of the parameters.
4. *[Codecs](../glossary.md#codec)* convert these values into the form that the database takes.[^POS-23866]
5. Middleware can supply the result.[^POS-35400][^POS-45169] The next step is then left out.
6. The driver sends the statement.[^POS-25855]
7. Middleware sees each row that comes from the database.[^POS-93570] Codecs convert the values of all rows for the application.[^POS-76163]
8. Middleware is told how the statement has ended.[^POS-23088]

[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Applies to:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Why:* [Queries](queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Plans, and new ways to write a query](queries/plans.md#a-query-plan-says-what-a-query-means-and-an-execution-plan-has-the-sql-text), [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Applies to:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Why:* [Command line](command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves), [Databases](databases.md), [Databases: A database target consists of a target descriptor, an adapter and a driver](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [The ORM client](queries/orm-client.md#the-orm-client), [Plans, and new ways to write a query](queries/plans.md), [Plans, and new ways to write a query: A new way to write queries is free in its form, but its plans follow the rules of all plans](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-23866]: **POS-23866.** Codecs must convert the values between the application and the database, in both directions. *Applies to:* Every query on SQL databases, and on MongoDB the ORM client, the parameters of prepared statements, and those results of the query builder whose fields come unchanged from the contract. A computed field, and a row after a stage that reshapes it, such as `group`, reach the application as MongoDB's driver gives them, and so does the result of a raw command. Values that are written directly into MongoDB's query builder or a raw command are sent as they are, unless the author wraps them in a `MongoParamRef` with a codec. On SQL databases, a result column without a codec, such as some computed ones, reaches the application as the driver gives it, on PostgreSQL as the database's text. *Why:* [Databases](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Types and values: Types and values](types-and-values.md#types-and-values), [Types and values: The codec converts each value on its way to the database and back](types-and-values.md#the-codec-converts-each-value-on-its-way-to-the-database-and-back)
[^POS-35400]: **POS-35400.** A middleware must be able to answer a statement before it is sent, with the rows or with the number of changed rows. *Applies to:* Every statement on every database, with `intercept.onQuery` and `intercept.onExecute`. The driver then sends nothing. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)
[^POS-45169]: **POS-45169.** A middleware must be asked for an answer to a statement only after all middleware could change the parameters and codecs have converted them. *Applies to:* Every statement on SQL databases and on MongoDB, so that a cache sees what would really be sent, and a check in `beforeEncode` also runs for a statement that is then answered. A whole call of the ORM client is answered before there is any statement.
[^POS-25855]: **POS-25855.** Only the driver may connect to the database, send statements, and begin, commit or roll back transactions. *Applies to:* Every target. An application may give the driver a pool or a client of the database library that it has created itself, if this driver accepts one. Others can hold a connection, such as the runtime, an extension that extends it, or an application with `db.runtime().connection()`. But it is always one that the driver has given out, and everything that is sent on it goes through the driver. There are two exceptions: on MongoDB, the adapter for the commands works directly with the `Db` that the driver holds, and `prisma orm init --probe-db` reads the version of the server through a connection of its own. *Why:* [Databases: A database target consists of a target descriptor, an adapter and a driver](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Databases: The driver manages connections and transactions](databases.md#the-driver-manages-connections-and-transactions), [Supported platforms](supported-platforms.md#the-driver-connects-to-the-database-and-declares-the-connections-capabilities)
[^POS-93570]: **POS-93570.** Middleware must see each row that comes from the database, and none that a middleware has supplied. *Applies to:* Every query that is run for its rows, on every database. The hook is `onRow`. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)
[^POS-76163]: **POS-76163.** Codecs must also convert the values in rows that a middleware has supplied. *Applies to:* Statements on every database that `intercept.onQuery` answers. As with rows from the database, a value for which no codec is known stays as it is. If a middleware answers a whole call of the ORM client, its result is returned as it is.
[^POS-23088]: **POS-23088.** Middleware must be told how a statement has ended: that it succeeded, that it failed, or that the application stopped reading. *Applies to:* Every statement on every database, with the hook `activityEnded`. If the application has stopped reading and the rows then can't be closed, the statement has failed. For a call of the ORM client and other activities of packages, middleware is told the same, and for a transaction, that it succeeded or failed. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)

Middleware is also told of the start, before step 1, and later whether the changes were [committed](#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed).[^POS-55785]

[^POS-55785]: **POS-55785.** Middleware must be told of each activity that it has started, that it has ended, and that it is finalized. *Applies to:* Every activity on every database: a statement, a transaction, and a call of the ORM client on SQL databases. If the hook of another middleware has thrown at the start, those after it aren't told of the start, and then neither of the end nor that the activity is finalized. An activity that never ends is never finalized. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)

The query for the newest users is one plan, with the country as its parameter. If the cache has no answer in step 5, the driver sends the statement, and the database returns up to ten rows.

The runtime never opens a transaction by itself.[^POS-80294] It doesn't collect changes in order to write them later, and runs no migrations.[^POS-27368][^POS-45892] It doesn't parse SQL, and doesn't ask the database what it can do: this stands in the contract ([Capabilities](databases/capabilities.md)).[^POS-26979][^POS-72110] And since a plan is one statement, it is clear which one is concerned if something fails ([ADR 003](../../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)).[^POS-90169][^POS-24785]

[^POS-80294]: **POS-80294.** The runtime must never add a transaction by itself. *Applies to:* Every query. The ORM client asks for one if a write takes several statements. *Why:* [Databases](databases.md#the-driver-manages-connections-and-transactions)
[^POS-27368]: **POS-27368.** The runtime must not collect changes in order to write them later. *Applies to:* Every write on every database.
[^POS-45892]: **POS-45892.** The runtime must run no migrations. *Applies to:* Every application. The commands run them.
[^POS-26979]: **POS-26979.** Neither the runtime nor a middleware may ever have to parse SQL. *Applies to:* Every plan on SQL databases, also one with raw SQL. What they need to know is in the syntax tree. Of SQL that was written as text, the tree has only the text, the parameters and the declared result, so it doesn't say, for example, which tables the text uses. A query of the query builder that is put into a raw statement keeps its own tree there. *Why:* [Plans, and new ways to write a query](queries/plans.md#the-syntax-tree-is-the-only-place-that-says-what-a-sql-query-means)
[^POS-72110]: **POS-72110.** The client must not check the capabilities of the database. *Applies to:* Every client on a SQL database. The contract signature says that a command has checked them. *Why:* [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)
[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Applies to:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Why:* [Databases](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries: Queries](queries.md#queries), [Queries: On MongoDB, the ORM client is used in the same way, and the query builder builds pipelines](queries.md#on-mongodb-the-orm-client-is-used-in-the-same-way-and-the-query-builder-builds-pipelines), [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb)
[^POS-24785]: **POS-24785.** The runtime must have at most one statement sent for a plan, and none if a middleware has answered it. *Applies to:* Every plan on every database. What is sent for other purposes doesn't count: a check whether a connection is alive, a `COMMIT`, or the reading of the contract signature. There are two exceptions. A driver for a SQL database can send a prepared statement a second time if the database no longer has it or its plan is out of date. MongoDB's driver can send a retryable read or write again.

On a SQL database, a plan is run for its rows with `db.query(plan)`, or for the number of changed rows with `db.execute(plan)`. On MongoDB, where `db.query` is the query builder, the client's runtime has these two functions.[^POS-46719] The number of changed rows is passed on as the database reports it. PostgreSQL counts every row that an `UPDATE` has matched, even if its values stay the same, and MongoDB only those that it has really changed. Prisma ORM doesn't turn these into one definition.[^POS-85965]

[^POS-46719]: **POS-46719.** A plan must be run either for its rows, with `query`, or for the number of changed rows, with `execute`. *Applies to:* Every plan. On SQL databases, both are functions of the client. On MongoDB, they are functions of the client's runtime, and `execute` works only for updates and deletes.
[^POS-85965]: **POS-85965.** Prisma ORM must pass on the number of changed rows as the database reports it, and not turn the definitions of the databases into one. *Applies to:* Every `execute`, and every method of the ORM client that returns a number of changed rows. PostgreSQL counts every row that an `UPDATE` has matched, and so do MySQL and MariaDB, because the driver sets their library to do so. MongoDB counts only those that it has really changed.

These steps have to be cheap enough to leave on.[^POS-72663] The aim is a median of less than a millisecond for the calls of middleware with Prisma ORM's own.[^POS-95822] Without any, the runtime is to add a median of about 0.2 to 0.4 milliseconds, measured locally.[^POS-68635]

[^POS-72663]: **POS-72663.** The check of the contract signature and the calls of middleware must be cheap enough to leave on. *Applies to:* Every application.
[^POS-95822]: **POS-95822.** The calls of middleware are meant to take a median of less than one millisecond. *Applies to:* A client with Prisma ORM's own middleware, the cache.
[^POS-68635]: **POS-68635.** Without middleware, the runtime is meant to add a median of about 0.2 to 0.4 milliseconds. *Applies to:* Measured with a database on the same machine.

## The application reads the rows of a result one by one, or all at once

A query that can return many rows normally gives a result that can be read in two ways. `await` makes an array of it, and `for await` goes through it row by row, as in the script that exports the users:[^POS-94251]

[^POS-94251]: **POS-94251.** The rows of a query must come back in the same way however it is written: `await` gives all of them as a list, and `for await` one after the other. *Applies to:* Every query that can return many rows, from the ORM client, the query builder or raw SQL. `first()` gives a promise of a single record, and `groupBy(…).aggregate(…)` a promise of a list. If the ORM client loads relations with queries of their own, the rows arrive only when the last statement is finished. *Why:* [Queries](queries.md#every-plan-passes-the-same-check-and-the-same-middleware)

```ts
for await (const user of db.orm.public.User.select('id', 'email').all()) {
  await file.write(`${user.id},${user.email}\n`);
}
```

There is no second method for large results.[^POS-12073] Middleware, for example, would otherwise be written for complete arrays, and the other method would have gaps ([ADR 124](../../architecture%20docs/adrs/ADR%20124%20-%20Unified%20Async%20Iterable%20Execution%20Surface.md)).

[^POS-12073]: **POS-12073.** There must be no second method for reading large results, and no choice of a mode at the call. *Applies to:* Every query that can return many rows, on every database.

Such a query is sent when the application begins to read, and its rows can be looped over once.[^POS-85409][^POS-62705] Whether they arrive in batches is up to the driver and its options, and never to the runtime.[^POS-99621] On PostgreSQL, this is the option `cursor` of the client.[^POS-96924] The script creates a client of its own with `cursor: { batchSize: 100 }`, so that the driver fetches 100 rows at a time and the loop never needs more of them in memory. Without the option, the driver has read the whole result before the loop gets its first row.

[^POS-85409]: **POS-85409.** A call whose result can be looped over must be sent only when the application begins to read this result. *Applies to:* Every such call on every database: `all()`, `query` with a plan, and the writes `createAll`, `updateAll` and `deleteAll` of the ORM client. So such a write changes nothing until its result is awaited or looped over. Calls that return a promise of a record, a number or a list, such as `first()`, `updateAndCount`, `execute` and `groupBy(…).aggregate(…)`, start at once.
[^POS-62705]: **POS-62705.** The rows of a result can be looped over only once. *Applies to:* Every query whose result can be both awaited and looped over, such as `all()` and `query` with a plan. A second loop, a loop after an `await`, or an `await` after a loop fails with an error that says what to do. A second `await` gives the same array again. A list that a call has returned by a promise, as `groupBy(…).aggregate(…)` does, is an ordinary array.
[^POS-99621]: **POS-99621.** Whether rows are fetched in batches must be decided by the driver and its options, and never by the runtime. *Applies to:* Every query that returns rows, on every database.
[^POS-96924]: **POS-96924.** On PostgreSQL, a read must fetch its whole result at once, unless the application sets the option `cursor`, with which the driver fetches the rows in batches. *Applies to:* Clients made by `postgres()` and `postgresServerless()`, and the client for Supabase. A batch has 100 rows if the application names no size. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#on-postgresql-a-read-fetches-its-whole-result-at-once-unless-the-application-asks-for-batches)

If the application leaves the loop early, the driver stops reading, and middleware is told that it was stopped.[^POS-89659][^POS-52182] An application can also abort a query from outside, for example when the user has closed the browser. For this, it passes an `AbortSignal` with the plan: `db.query(plan, { signal })`.[^POS-23267] If the signal is aborted, the query fails for the application before it starts, while middleware changes its parameters, while codecs convert values, or between two rows.[^POS-49006] A statement that was already sent isn't cancelled in the database, unless it is a read whose rows the driver is still fetching while the application reads them ([ADR 207](../../architecture%20docs/adrs/ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md)).[^POS-64488]

[^POS-89659]: **POS-89659.** If an application leaves the loop over the rows of a result early, the driver must end the query, and give back the connection if it had taken one for it. *Applies to:* Every driver, if the application leaves the loop, also by an error, or calls `return()`. An `INSERT`, `UPDATE` or `DELETE`, and a write on MongoDB, still runs to its end. A `SELECT` that writes through a function doesn't: with `stream`, MySQL and MariaDB cancel it, and its writes are undone. If the application only stops asking for rows, nobody notices. *Why:* [Databases](databases.md#the-driver-manages-connections-and-transactions), [Target descriptor, adapter and driver in detail](databases/parts.md#in-an-application-the-driver-is-created-without-a-url-and-connected-later-with-connect)
[^POS-52182]: **POS-52182.** If an application leaves the loop over the rows of a result early, middleware must be told that the statement was stopped. *Applies to:* Every query of which at least one row was asked for. If closing the rows then fails, middleware is told that the statement failed. One whose result is dropped before the first row was asked for has never started.
[^POS-23267]: **POS-23267.** An application must be able to abort a query by an `AbortSignal` that it passes with the plan. *Applies to:* Every plan that is run with `query` or `execute`, and every run of a prepared statement, on every database: `db.query(plan, { signal })`, or the same functions of the client's runtime. On MongoDB, where `db.query` is the query builder, only those of the runtime.
[^POS-49006]: **POS-49006.** If a query is aborted by its `AbortSignal`, it must fail for the application at the next moment at which the runtime looks at the signal. *Applies to:* Every query to which a signal was given. On SQL databases, these moments are before any work, while the hook `beforeEncode` is working, while codecs convert values, and between two rows. On MongoDB, they are before any work, while `beforeEncode` is working, and while codecs convert the parameters. While the runtime waits for the database, it doesn't look, so an `execute` that was already sent still gives its result. *Why:* [Adding a type](types-and-values/adding-a-type.md#a-codec-can-be-asynchronous-for-example-to-fetch-an-encryption-key)
[^POS-64488]: **POS-64488.** Aborting a query by its `AbortSignal` doesn't cancel a statement that was already sent to the database. *Applies to:* Every query to which a signal was given, on every database. So a write that was aborted may still be stored, even if the application gets an error. The exception is a read whose rows the driver fetches while the application reads them, as with `cursor` on PostgreSQL or `stream` on MySQL and MariaDB: if it is aborted between two rows, the driver ends it, as when the application leaves the loop early. An `INSERT`, `UPDATE` or `DELETE` that returns rows still runs to its end. *Why:* [Adding a type](types-and-values/adding-a-type.md#a-codec-can-be-asynchronous-for-example-to-fetch-an-encryption-key)

## An application adds middleware for what the runtime doesn't do itself, such as logging and caching

A middleware is an object with *hooks*, functions that the runtime calls while it runs a query. This one warns of slow queries:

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

`activityEnded` is one of three *[lifecycle events](../glossary.md#lifecycle-event)*. They tell a middleware that something has started, has ended, or is *finalized*, which is explained [below](#middleware-is-told-that-a-statement-has-ended-and-later-whether-its-changes-were-committed). The hook gets the statement as an *activity*, a term that is explained there, too. The other hooks are *[interceptors](../glossary.md#interceptor)*, with which a middleware acts on a query before it has ended.

Every plan is presented to middleware, whichever way the query was written.[^POS-91269] So a rule for all queries is written once, as code that can be tested. Prisma ORM brings only one middleware, the cache.[^POS-45532] The runtime reports queries to nobody.[^POS-24381] Whoever wants such reports adds a middleware, which by default should leave out the SQL and the values of parameters ([ADR 024](../../architecture%20docs/adrs/ADR%20024%20-%20Telemetry%20Schema.md)).[^POS-53296]

[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Applies to:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Why:* [Queries](queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-45532]: **POS-45532.** The cache is the only middleware that Prisma ORM brings. *Applies to:* Every other one is written by an application or an extension.
[^POS-24381]: **POS-24381.** The runtime must report queries to nobody. *Applies to:* Every application. Whoever wants reports adds a middleware.
[^POS-53296]: **POS-53296.** A middleware that reports queries to another system should by default leave out the SQL text and the values of the parameters, because they can contain personal data. *Applies to:* Every such middleware, unless its user has asked for them. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#each-activity-has-a-context-in-which-a-middleware-keeps-its-state)

The hooks run in the order in which the application lists the middleware.[^POS-41868] A middleware can be written for all databases, for one *[family](../glossary.md#family)* of databases, such as SQL, or for a single database.[^POS-22207] If one doesn't fit the client's database, this is an error as soon as the client creates its runtime ([Writing a middleware](runtime-and-middleware/writing-middleware.md)).[^POS-60862]

[^POS-41868]: **POS-41868.** The hooks of several middleware must run in the order in which the application lists the middleware. *Applies to:* Every hook, on every database. *Why:* [Extensions](extensions.md#an-extensions-codecs-convert-values-and-its-middleware-sees-every-query), [Writing a middleware](runtime-and-middleware/writing-middleware.md#the-hooks-run-in-the-order-in-which-the-application-lists-the-middleware)
[^POS-22207]: **POS-22207.** A middleware may be written for all databases, for one family, or for a single database. *Applies to:* Every middleware. One for a family names the family, one for a single database names the family and the database, and one for all databases names neither.
[^POS-60862]: **POS-60862.** A middleware that is written for another family or database than the client's must be refused when the client creates its runtime. *Applies to:* Every client on every database.

## Middleware can rewrite a query, change its parameters, answer it or stop it

**It rewrites a query before there is any SQL.** On SQL databases, the plan contains the query as a tree, in which each condition is a node, and an interceptor returns a changed tree. This is how an application can add *tenant isolation*, which keeps the data of its customers apart: the interceptor adds a condition for the customer to each query. If a second middleware also adds a condition, it gets the query with that of the first.[^POS-16248] The plan itself is never changed, because plans are immutable.[^POS-90397]

[^POS-16248]: **POS-16248.** Each middleware that rewrites a query must get the query that the one before it has returned. *Applies to:* Queries on SQL databases, with `beforeCompile`. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#the-hooks-run-in-the-order-in-which-the-application-lists-the-middleware)
[^POS-90397]: **POS-90397.** A plan must never change once it is built. *Applies to:* Every plan on every database, also in a runtime that somebody else has written. Whoever wants another query makes a new plan. *Why:* [Queries](queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)

SQL that somebody has written as text can't be rewritten, because Prisma ORM doesn't parse it.[^POS-47896][^POS-17697] So tenant isolation for every query also needs a safeguard in the database, such as row-level security ([Queries](queries.md#every-plan-passes-the-same-check-and-the-same-middleware)).[^POS-79508]

[^POS-47896]: **POS-47896.** Prisma ORM must not parse the text of raw SQL. *Applies to:* Every raw statement on SQL databases. What Prisma ORM knows about its result is what the author has declared. *Why:* [Queries: Raw SQL is for statements that are clearest in SQL, or that the builder can't express](queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql-or-that-the-builder-cant-express), [Queries: Every plan passes the same check and the same middleware](queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Plans, and new ways to write a query](queries/plans.md#typedsql-is-the-design-of-a-tool-that-would-turn-sql-files-into-plans)
[^POS-17697]: **POS-17697.** Middleware can't rewrite SQL that somebody has written as text. *Applies to:* Raw SQL statements, and pieces of raw SQL in a query. A query of the query builder that is put into a raw statement can be rewritten.
[^POS-79508]: **POS-79508.** An application that needs a condition for every query, such as one that keeps the data of customers apart, needs a safeguard in the database as well as middleware. *Applies to:* Every application on a SQL database, because middleware can't rewrite raw SQL. An example of such a safeguard is row-level security. *Why:* [Queries](queries.md#every-plan-passes-the-same-check-and-the-same-middleware)

**It changes parameters before codecs convert them.** So it gets the values as the application has written them, and all those of a statement together.[^POS-11009] An encryption service, for example, can then encrypt them in a single call ([ADR 215](../../architecture%20docs/adrs/ADR%20215%20-%20Runtime%20middleware%20lifecycle%20beforeExecute%20before%20encodeParams.md)).

[^POS-11009]: **POS-11009.** Middleware must get the parameters before codecs convert them, and all those of a statement together, and be able to change their values. *Applies to:* Every statement on SQL databases and on MongoDB, with the hook `beforeEncode`. On MongoDB, values that are written directly into a query of the query builder or into a raw command are no parameters, so middleware doesn't get them there. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)

**It answers a query, and the database isn't asked.** The first middleware that has an answer wins, and the ones after it aren't asked.[^POS-90082] A middleware can also answer a whole call of the ORM client, and the client then sends no statement at all.[^POS-52851] The cache works in this way.

[^POS-90082]: **POS-90082.** If several middleware could answer a query, the answer of the first one in the list must count, and those after it must not be asked. *Applies to:* A statement, and a whole call of the ORM client. The three lifecycle events still run for all middleware, and for a statement, `beforeCompile` and `beforeEncode` have already run for all. `onRow` doesn't run, because no row comes from the database. If a whole call is answered, no statement is started, so the hooks for statements don't run. Only `beforeCompile` can run, if a middleware asks for the hash of the call. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#the-hooks-run-in-the-order-in-which-the-application-lists-the-middleware)
[^POS-52851]: **POS-52851.** A middleware must be able to answer a whole call of the ORM client, and the client must then send no statement for it. *Applies to:* The ORM client on SQL databases, with the hook `intercept.onActivity`. On MongoDB, a middleware answers a single statement. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)

A cache shouldn't answer every query, so the user says for a single one what the cache may do with it.[^POS-85980] This is an *annotation*. A query in raw SQL can't have one.[^POS-61125][^POS-15760] The query for the newest users has it in the last call:

[^POS-85980]: **POS-85980.** The cache must answer and store only reads that carry `cacheAnnotation`. *Applies to:* Every read. One with `cacheAnnotation({ bypass: true })` neither uses the cache nor fills it.
[^POS-61125]: **POS-61125.** A user must be able to tell a middleware something about a single query, with an annotation. *Applies to:* Queries of the query builder and calls of the ORM client on SQL databases. On MongoDB, neither the ORM client nor the query builder takes one.
[^POS-15760]: **POS-15760.** A query in raw SQL can't have an annotation. *Applies to:* Every raw statement on SQL databases. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#with-an-annotation-a-user-tells-a-middleware-something-about-a-single-query)

```ts
const users = await db.orm.public.User
  .where({ country })
  .orderBy((user) => user.createdAt.desc())
  .limit(10)
  .all((meta) => meta.annotate(cacheAnnotation({ key: `newest-users-${country}` })));
```

`cacheAnnotation` comes from the package of the cache. Each middleware defines its annotations, and also whether they are meant for reads, for writes or for both.[^POS-56412] TypeScript refuses `cacheAnnotation` on a write, and so does Prisma ORM at run time.[^POS-55350]

[^POS-56412]: **POS-56412.** A middleware must define its own annotations, and say for each whether it is meant for reads, for writes or for both. *Applies to:* Every annotation. There are no finer kinds yet, such as "insert", and they can be added without breaking anything. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#with-an-annotation-a-user-tells-a-middleware-something-about-a-single-query)
[^POS-55350]: **POS-55350.** An annotation must be refused on a kind of query for which it isn't meant, by TypeScript and at run time. *Applies to:* Every annotation, such as `cacheAnnotation` on a write. The check at run time is for code without types. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#with-an-annotation-a-user-tells-a-middleware-something-about-a-single-query)

**It stops a query by throwing an error.** If it does so before the statement is sent, nothing reaches the database, and the caller gets the error.[^POS-41385] If it throws only in `activityEnded`, after a write has succeeded, the caller gets the error, too. Outside of a transaction, the write is then stored all the same ([Writing a middleware](runtime-and-middleware/writing-middleware.md#an-error-in-activityfinalized-is-only-logged-and-in-the-other-hooks-it-usually-reaches-the-caller)).[^POS-39195]

[^POS-41385]: **POS-41385.** If a middleware throws an error before the statement is sent, nothing of the statement may reach the database, and the caller must get the error. *Applies to:* Every hook that runs before the statement is sent, on every database. The hooks of the middleware after it aren't called for this step. *Why:* [Writing a middleware: A middleware has three hooks that observe every activity, and others that change a statement or answer it](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it), [Writing a middleware: An error in `activityFinalized` is only logged, and in the other hooks it usually reaches the caller](runtime-and-middleware/writing-middleware.md#an-error-in-activityfinalized-is-only-logged-and-in-the-other-hooks-it-usually-reaches-the-caller)
[^POS-39195]: **POS-39195.** If a middleware throws in `activityEnded` of an activity that has succeeded, the caller must get the error, and what the database has done stays as it is. *Applies to:* Every activity, except a transaction or savepoint that was started with a function and rolled back: there, the hook's error is only logged, and the caller gets the original error. If somebody calls `rollback()` by hand, this call fails with the hook's error. Outside of a transaction, a write is stored all the same and is finalized as committed. Within one, the error makes the function throw, unless somebody catches it, and the transaction is then rolled back. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#an-error-in-activityfinalized-is-only-logged-and-in-the-other-hooks-it-usually-reaches-the-caller)

## A transaction commits when the function passed to it has finished, and rolls back when the function throws

On a SQL database, `db.transaction` takes a function and passes it `tx`, on which queries are written as on `db`.[^POS-81385] They all run on the connection of the transaction.[^POS-85025] This merges two users of the same country:

[^POS-81385]: **POS-81385.** What `tx` offers for queries must have the same types as on `db`, so that a function that takes `tx` is written like any other. *Applies to:* Every transaction that is started with `db.transaction`, on SQL databases. *Why:* [Transactions](runtime-and-middleware/transactions.md#in-a-transaction-queries-are-written-on-tx-in-the-same-way-as-on-db)
[^POS-85025]: **POS-85025.** Everything that is sent through `tx` must run on the connection of the transaction. *Applies to:* Every transaction that is started with `db.transaction`, on SQL databases. A prepared statement runs there if it is given `tx`.

```ts
await db.transaction(async (tx) => {
  await tx.orm.public.Post.where({ userId: oldId }).updateAll({ userId: newId });
  await tx.orm.public.User.where({ id: oldId }).deleteFirst((meta) =>
    meta.annotate(invalidateAnnotation({ keys: [`newest-users-${country}`] })),
  );
});
```

When the function has finished, and its promise is resolved, the transaction commits, and `db.transaction` returns the same value.[^POS-66097] When it throws, the transaction is rolled back, and the caller gets the original error.[^POS-18470] So if the old user can't be deleted, the posts are back where they were.

[^POS-66097]: **POS-66097.** When the function passed to `db.transaction` has finished, the transaction must commit, and the caller must get the value that the function has returned. *Applies to:* SQL databases. If the timeout has run out before, or a savepoint is still open, the transaction doesn't commit, and `db.transaction` fails. The commit itself can fail, too. If a middleware throws after the commit, the caller gets its error, and the changes stay.
[^POS-18470]: **POS-18470.** When the function passed to `db.transaction` throws, the transaction must be rolled back, and the caller must get the original error. *Applies to:* SQL databases. If the rollback fails, or can't be sent because a savepoint is still open, the caller gets an error that says so and has the original one as its cause. If the timeout has run out before, the caller gets the error of the timeout, and the connection is destroyed instead.

A result has to be read inside the function. If somebody returns one that is still unread, for example inside an object, and reads it later, they get an error that says so.[^POS-46608] By then, another request may be using the connection ([ADR 187](../../architecture%20docs/adrs/ADR%20187%20-%20Transaction-scoped%20streams%20use%20invalidation%20not%20buffering.md)).

[^POS-46608]: **POS-46608.** If a result is read after its transaction has ended, reading must fail with an error that says to do it inside the function. *Applies to:* SQL databases, for transactions that are started with a function, and results whose rows are read on demand. A result that has been read, or that nobody reads, is no error. After a transaction that was begun on a connection by hand, rows that had already arrived may still be readable. *Why:* [Transactions](runtime-and-middleware/transactions.md#after-a-transaction-has-ended-its-results-cant-be-read-and-its-waiting-statements-arent-sent)

`tx` has a method `transaction`, too. It runs its function in a *savepoint* of the open transaction.[^POS-10959] If this function throws, only its own changes are undone, and the outer transaction can normally go on.[^POS-52538] So a function that needs several steps to be applied together can take `tx`, and run them with `tx.transaction`. It then keeps this promise in every transaction from which it is called ([ADR 326](../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)).

[^POS-10959]: **POS-10959.** A transaction that is started in another one, with `tx.transaction`, must always run in a savepoint, and never join the outer one. *Applies to:* SQL databases, to any depth. There is no option to choose otherwise. *Why:* [Transactions](runtime-and-middleware/transactions.md), [Transactions: A nested transaction is always a savepoint](runtime-and-middleware/transactions.md#a-nested-transaction-is-always-a-savepoint)
[^POS-52538]: **POS-52538.** If the function of a nested transaction throws, only its own changes must be undone, the caller must get the error, and the outer transaction can go on. *Applies to:* SQL databases. If undoing them fails, for example because the database has ended the whole transaction, the whole transaction is closed. *Why:* [Transactions](runtime-and-middleware/transactions.md#a-nested-transaction-is-always-a-savepoint)

The ORM client opens a transaction by itself for a write that takes several statements, or a savepoint if a transaction is already open.[^POS-91882][^POS-58876] For a read, it opens none ([Transactions](runtime-and-middleware/transactions.md)).[^POS-83936]

[^POS-91882]: **POS-91882.** The ORM client must run all statements of one write in one transaction, together with the reads for its result. *Applies to:* Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left. *Why:* [Databases](databases.md#the-driver-manages-connections-and-transactions), [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client](queries/orm-client.md#a-write-that-takes-several-statements-runs-in-one-transaction)
[^POS-58876]: **POS-58876.** If the application has already opened a transaction, the ORM client must run a write that takes several statements in a savepoint of it. *Applies to:* Every such write on SQL databases. If it fails, the application's transaction can go on, unless the database has ended the whole transaction, as MySQL does after a deadlock. *Why:* [The ORM client](queries/orm-client.md#a-write-that-takes-several-statements-runs-in-one-transaction), [Transactions](runtime-and-middleware/transactions.md#a-nested-transaction-is-always-a-savepoint)
[^POS-83936]: **POS-83936.** A read of the ORM client that takes several statements must open no transaction of its own, so each statement sees what is stored at its moment. *Applies to:* Reads with `include` that load each relation with a query of its own. If the application has opened a transaction, the statements run in it. An application that needs one state for all of them opens one at the level *repeatable read*, or on SQLite, which has only the level *serializable*, any transaction. *Why:* [The ORM client](queries/orm-client.md#a-read-is-one-statement-wherever-the-database-can-load-related-records-in-it)

## Middleware is told that a statement has ended, and later whether its changes were committed

When two users are merged, the cache may still hold a list of the newest users with the deleted one. The deletion therefore carries `invalidateAnnotation`, which tells the cache to remove this entry. But the cache must not do it as soon as the deletion has ended, because the transaction is still open. Another request could read the old users in this moment, and store them in the cache again.

So there are two events. A statement has *ended* when its result has been read or its changes are counted, when it has failed, or when the application has stopped reading.[^POS-23088] It is *[finalized](../glossary.md#finalized)* when its effects are final: nothing can undo its changes any more, or they have been undone.[^POS-21269] In a transaction, this is when the transaction ends, or when the savepoint is rolled back that contains the statement.[^POS-72684] Outside of one, it is right after the statement has ended.[^POS-27225] The cache waits until the deletion is finalized.[^POS-70532]

[^POS-21269]: **POS-21269.** Middleware must be told separately that a statement has ended and that its effects are final. *Applies to:* Every statement on every database, because the changes of a statement in a transaction can still be undone after it has ended.
[^POS-72684]: **POS-72684.** A statement in a transaction must be finalized when the transaction ends, or when a savepoint that contains it is rolled back. *Applies to:* SQL databases. A statement whose rows are still being read at that moment is finalized when the reading ends.
[^POS-27225]: **POS-27225.** An activity outside of a transaction must be finalized right after it has ended. *Applies to:* Statements, calls of the ORM client and other activities of packages. On MongoDB, this is so for every statement, because the client has no transactions there. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#activityfinalized-reports-whether-the-changes-were-committed-were-rolled-back-or-whether-this-is-unknown)
[^POS-70532]: **POS-70532.** The cache must remove the entries that a write names only when the write is finalized, and not if it was rolled back. *Applies to:* Every write that carries `invalidateAnnotation`. If the outcome is unknown, it removes them, too.

The event has one of three outcomes: the changes were committed, they were rolled back, or this is *unknown*.[^POS-58291] If the connection breaks during the commit, for example, the runtime can't tell whether the database has carried it out. A middleware that must not miss a change treats "unknown" like "committed".[^POS-56672] For the cache, this costs one needless read at most.

[^POS-58291]: **POS-58291.** When an activity is finalized, middleware must be told one of three outcomes: committed, rolled back, or unknown. *Applies to:* Every activity on every database. The outcome is unknown if the runtime can't tell whether the changes were kept. *Why:* [Writing a middleware: A middleware has three hooks that observe every activity, and others that change a statement or answer it](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it), [Writing a middleware: `activityFinalized` reports whether the changes were committed, were rolled back, or whether this is unknown](runtime-and-middleware/writing-middleware.md#activityfinalized-reports-whether-the-changes-were-committed-were-rolled-back-or-whether-this-is-unknown)
[^POS-56672]: **POS-56672.** A middleware that must not miss a change has to treat the outcome "unknown" like "committed". *Applies to:* Every middleware that acts on `activityFinalized`, for example one that removes entries of a cache. *Why:* [Writing a middleware](runtime-and-middleware/writing-middleware.md#an-error-in-activityfinalized-is-only-logged-and-in-the-other-hooks-it-usually-reaches-the-caller)

A transaction and a call of the ORM client start, end and are finalized, too.[^POS-55785] Each of the three is an *[activity](../glossary.md#activity)*. A middleware can see which statements belong to which call or transaction, so it can show them together in a trace ([ADR 271](../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).[^POS-73758]

[^POS-73758]: **POS-73758.** Middleware must see the activities as a tree, so that it can tell which statements belong to which transaction or call. *Applies to:* Every activity. A statement in a transaction lies beneath it, and one that a call of the ORM client sends lies beneath the call. The ORM client reports its calls on SQL databases only, and on MongoDB, each statement stands alone. *Why:* [Writing a middleware: Middleware sees statements, transactions and calls of the ORM client as a tree of activities](runtime-and-middleware/writing-middleware.md#middleware-sees-statements-transactions-and-calls-of-the-orm-client-as-a-tree-of-activities), [Writing a middleware: Each activity has a context, in which a middleware keeps its state](runtime-and-middleware/writing-middleware.md#each-activity-has-a-context-in-which-a-middleware-keeps-its-state)

## If the connection to a SQL database breaks, the application gets an error, and decides itself whether to retry

If the connection breaks after a statement was sent, the driver can't tell whether the database has run it. The same applies if only the answer takes too long. A second attempt could store a post twice. So a driver for a SQL database doesn't send the statement again, and only the application can know whether a retry is safe.[^POS-15191] MongoDB's driver does retry, by MongoDB's own protocol for *retryable reads* and *retryable writes*, which the server makes safe.[^POS-93181]

[^POS-15191]: **POS-15191.** A driver for a SQL database must not send a statement again after its connection has failed or the answer has taken too long: the application gets the error and decides itself whether to retry. *Applies to:* Every statement, read or write, inside or outside of a transaction. A driver repeats only a prepared statement that has failed because the database no longer has it or because its plan is out of date, and only if the first attempt can't have stored anything. *Why:* [Errors](errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database), [Prepared statements](runtime-and-middleware/prepared-statements.md#if-the-database-no-longer-has-a-prepared-statement-the-driver-prepares-it-again-and-retries-once)
[^POS-93181]: **POS-93181.** MongoDB's driver may send a read or a write again, by MongoDB's own protocol. *Applies to:* Retryable reads and retryable writes on MongoDB, because the server makes them safe. The ORM client doesn't send an `upsert` again after a duplicate key.

If a connection of a pool was idle for a while, a SQL driver always checks that it is alive before it sends a statement on it.[^POS-13288] If it is dead, the driver takes another one ([ADR 337](../../architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)).[^POS-45783]

[^POS-13288]: **POS-13288.** A SQL driver must check that a connection of a pool is alive before it sends a statement on it, if the connection was idle for a while. *Applies to:* Drivers with a pool. Each driver decides after how long, for example after a second on PostgreSQL. No option turns the check off.
[^POS-45783]: **POS-45783.** If the check finds that a connection of a pool is dead, the driver must take another one. *Applies to:* Drivers for SQL databases with a pool. Nothing of the application has been sent by then.

Suppose that the connection breaks while the two users are being merged. `db.transaction` fails. If this happened before the commit was sent, nothing is stored. If it happened during the commit, the merge may be stored. The application can find out by looking for the old user, once the database has finished the commit.

## A prepared statement has its SQL written once, and is run with different values

The query for the user who is signed in is the same on every request, except for the id. So the server prepares it when it starts:

```ts
const userById = await db.prepare({ id: 'pg/int4@1' }, (params) =>
  db.sql.public.users
    .select('id', 'email', 'country')
    .where((f, fns) => fns.eq(f.id, params.id))
    .build(),
);

const [user] = await userById.query(db.runtime(), { id: userId });
```

`db.prepare` takes the parameters, each with the codec that converts it, and a function that builds the query. It has the adapter write the SQL, and sends nothing.[^POS-64711] Each run then supplies the values and says where the statement is to run: on the client's runtime, on a connection, or in a transaction.[^POS-86603]

[^POS-64711]: **POS-64711.** `db.prepare` must send nothing to the database. *Applies to:* Every call of `db.prepare`, on every database. If the driver has the database keep the statement, the database learns of it on the first run on each connection. MongoDB keeps none, and neither does a SQL database with `preparedStatements: false`. *Why:* [Prepared statements](runtime-and-middleware/prepared-statements.md#the-sql-is-kept-as-long-as-the-application-keeps-the-prepared-statement)
[^POS-86603]: **POS-86603.** Each run of a prepared statement must name where it is to run: on the client's runtime, on a connection, or in a transaction. *Applies to:* Every run, with `query` and with `execute`. On Supabase, the client for a role takes the place of the runtime. On MongoDB, only the runtime. *Why:* [Prepared statements](runtime-and-middleware/prepared-statements.md#for-each-run-the-caller-names-the-connection-or-transaction-in-which-the-statement-is-to-run)

The SQL belongs to the prepared statement in the application, so whoever holds this value decides how long it lives.[^POS-93985] In addition, the driver can have the database keep the parsed statement, for as long as the connection lives.[^POS-80864]

[^POS-93985]: **POS-93985.** The SQL of a prepared statement must be kept as long as the application keeps the value that `db.prepare` has returned, and no longer. *Applies to:* Every prepared statement on SQL databases. *Why:* [Prepared statements](runtime-and-middleware/prepared-statements.md#the-sql-is-kept-as-long-as-the-application-keeps-the-prepared-statement)
[^POS-80864]: **POS-80864.** The driver may have the database keep the parsed statement of a prepared statement, for as long as the connection lives. *Applies to:* SQL databases. Each driver decides how, and the application can turn it off with `preparedStatements: false`. *Why:* [Prepared statements](runtime-and-middleware/prepared-statements.md#the-sql-is-kept-as-long-as-the-application-keeps-the-prepared-statement)

Middleware can rewrite the query only once, when it is prepared.[^POS-39440] All steps that concern the values and the rows happen on each run ([Prepared statements](runtime-and-middleware/prepared-statements.md), [ADR 210](../../architecture%20docs/adrs/ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md)).[^POS-46533]

[^POS-39440]: **POS-39440.** Middleware must be able to rewrite a prepared query only once, when it is prepared. *Applies to:* SQL databases, with the hook `beforeCompile`, because its SQL would change otherwise. A condition that depends on the present request would stay the same in every later run. *Why:* [Prepared statements](runtime-and-middleware/prepared-statements.md#middleware-can-rewrite-a-prepared-query-only-once-and-sees-the-values-and-rows-of-every-run)
[^POS-46533]: **POS-46533.** All hooks of middleware except the one that rewrites a query must run on each run of a prepared statement. *Applies to:* Every prepared statement. *Why:* [Prepared statements](runtime-and-middleware/prepared-statements.md#middleware-can-rewrite-a-prepared-query-only-once-and-sees-the-values-and-rows-of-every-run)

## Closing the client lets running work finish and refuses new work

A script that has done its work, such as the export of the users, calls `await db.close()`.[^POS-16266] Without this, its process would go on running, because the pool of connections is still there.

[^POS-16266]: **POS-16266.** A script has to close its client when its work is done, because its process otherwise goes on running. *Applies to:* Programs that are meant to end, with a client that has opened its own connections, for example on PostgreSQL or MongoDB. `await using` at the top of the script does it, too. A server keeps its client open.

The client of a SQL database then waits for the queries and transactions that have started.[^POS-58351] It refuses new ones at once, because a client is shared by many callers, and steady traffic could otherwise keep it open forever.[^POS-76795] On a serverless client, each request closes its own connection, which has no other callers. Closing one still admits new queries until nothing has been running for a moment, so that a chain of queries can finish.[^POS-89130]

[^POS-58351]: **POS-58351.** `db.close()` must wait for the queries, transactions and calls of the ORM client that have started. *Applies to:* Every client on a SQL database. The client also waits until every activity that a package has started is ended, and until every connection that somebody holds is given back, so it can wait forever. It doesn't wait for a held connection from a pool that the application has passed. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#dbclose-refuses-new-work-and-waits-for-work-that-has-started)
[^POS-76795]: **POS-76795.** After `db.close()`, a client must refuse new work at once. *Applies to:* Every client on a SQL database that many callers share, such as one made by `postgres()`. The statements of a transaction or a call of the ORM client that has started, and work on a connection that somebody holds, aren't new work. A connection of the serverless client is the exception. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#dbclose-refuses-new-work-and-waits-for-work-that-has-started)
[^POS-89130]: **POS-89130.** A connection of the serverless client must, when it is closed, still accept new queries until nothing has been running for a moment, and refuse what begins after that. *Applies to:* PostgreSQL, because all work on such a connection belongs to one request, and a chain of queries can then finish. Nobody should rely on how long the moment is. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#dbclose-refuses-new-work-and-waits-for-work-that-has-started)

If the application has passed its own pool to the client, `db.close()` leaves the pool open ([Creating and closing a client](runtime-and-middleware/client.md#dbclose-refuses-new-work-and-waits-for-work-that-has-started)).[^POS-90221]

[^POS-90221]: **POS-90221.** A client must close only what it has opened, and leave open a pool that the application has passed to it. *Applies to:* Every client. The same applies to a single client of the library `pg` on PostgreSQL, and to a `MongoClient` on MongoDB, that the application has passed. *Why:* [Creating and closing a client](runtime-and-middleware/client.md), [Creating and closing a client: `db.close()` refuses new work and waits for work that has started](runtime-and-middleware/client.md#dbclose-refuses-new-work-and-waits-for-work-that-has-started)

## The same code runs the queries for every database, so one middleware can serve them all

The calls of middleware, the events and their outcomes are written once, in the *framework*, the code that serves all databases.[^POS-52858] A family, such as SQL, adds how its plans become statements, when their parameters are converted, and how its drivers are called.[^POS-75268] The *[target](../glossary.md#target)*, which is the support for one database, adds what only this database needs.[^POS-39243]

[^POS-52858]: **POS-52858.** The calls of middleware, the events and their outcomes must be written once, in the framework, and not again in each family. *Applies to:* Every family and every target.
[^POS-75268]: **POS-75268.** The runtime of a family must extend that of the framework, and supply how a plan becomes what the driver takes, how the driver runs it for its rows and for the number of changed rows, and how everything is closed. *Applies to:* Every family. *Why:* [Extending the runtime](runtime-and-middleware/extending.md#a-family-of-databases-defines-how-its-plans-become-statements-and-how-its-drivers-run-them)
[^POS-39243]: **POS-39243.** The runtime of a target must extend that of its family, and add only what its database needs. *Applies to:* Every target of the SQL family. MongoDB has only the runtime of its family. *Why:* [Extending the runtime](runtime-and-middleware/extending.md#a-family-of-databases-defines-how-its-plans-become-statements-and-how-its-drivers-run-them)

So a middleware that was written for all families, as the cache was, works on PostgreSQL as well as on MongoDB.[^POS-30076] One that rewrites queries is written for SQL, because the form of a query differs between families ([Extending the runtime](runtime-and-middleware/extending.md), [ADR 204](../../architecture%20docs/adrs/ADR%20204%20-%20Single-tier%20runtime.md)).[^POS-92282]

[^POS-30076]: **POS-30076.** A middleware that uses only what the framework offers must work with every family. *Applies to:* Every middleware that names no family and no database, such as the cache. *Why:* [Extending the runtime](runtime-and-middleware/extending.md#a-family-of-databases-defines-how-its-plans-become-statements-and-how-its-drivers-run-them)

## An extension can set up a connection so that no middleware can undo it

Some things must not depend on middleware. On Supabase, for example, row-level security decides which rows a query gets, by the role and the user that are set on the connection. The extension for Supabase sets both, and only then runs the application's queries. The statements that do this don't pass through middleware. So no middleware can observe, move or remove them ([ADR 230](../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).[^POS-82572]

[^POS-82572]: **POS-82572.** What an extension sends directly on a connection to set it up must not pass through middleware, so that no middleware can observe, move or remove it. *Applies to:* Extensions that extend the runtime of a SQL database, such as the one for Supabase. *Why:* [Extensions](extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [The extension for Supabase](extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards), [Extending the runtime](runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Creating and closing a client](runtime-and-middleware/client.md): How a client is told where its database is, when `connect` may be called again, how a serverless client opens a connection for each request, what goes to the log, and what closing waits for and refuses. For example: a client never closes a pool that the application has passed to it. Why a client is created once is explained on Runtime and middleware.
- [Extending the runtime](runtime-and-middleware/extending.md): What the runtime of a new family or target has to supply, how an extension sets up a connection that no middleware can interfere with, and how a package reports what it does for the user as one call. For example: the ORM client reports its calls with the same functions that any other package can use. For authors of families, targets and extensions.
- [Prepared statements](runtime-and-middleware/prepared-statements.md): What a prepared statement saves, how its parameters are declared, where it runs and how long it lives, and what happens if the database no longer knows it. For example: two calls of `db.prepare` with the same query give two independent statements. The first example is on Runtime and middleware.
- [Transactions](runtime-and-middleware/transactions.md): What a transaction of the application can be told, what its savepoints do, and what happens to it and its connection if a commit, a rollback or a timeout goes wrong. For example: a nested transaction is always a savepoint, and never joins the outer one. When a transaction commits and rolls back is explained on Runtime and middleware.
- [Writing a middleware](runtime-and-middleware/writing-middleware.md): Which hooks a middleware has and when each runs, what it gets and may do there, what an error in it causes, which outcome it is told, how an annotation is defined, and how the cache is built from this. For example: an error in the hook `activityFinalized` is only logged. What middleware is for is explained on Runtime and middleware.

**ADR**

- [ADR 024: Telemetry schema & privacy](../../architecture%20docs/adrs/ADR%20024%20-%20Telemetry%20Schema.md)
- [ADR 025: Plan caching & memoization in runtime](../../architecture%20docs/adrs/ADR%20025%20-%20Plan%20Caching%20Memoization.md)
- [ADR 124: Unified Async Iterable Execution Surface](../../architecture%20docs/adrs/ADR%20124%20-%20Unified%20Async%20Iterable%20Execution%20Surface.md)
- [ADR 125: Execution Mode Selection & Streaming Semantics](../../architecture%20docs/adrs/ADR%20125%20-%20Execution%20Mode%20Selection%20%26%20Streaming%20Semantics.md)
- [ADR 187: Transaction-scoped streams use invalidation, not buffering](../../architecture%20docs/adrs/ADR%20187%20-%20Transaction-scoped%20streams%20use%20invalidation%20not%20buffering.md)
- [ADR 204: Single-tier runtime: collapse `runtime-executor` into `framework-components`](../../architecture%20docs/adrs/ADR%20204%20-%20Single-tier%20runtime.md)
- [ADR 210: Prepared Statements: Author Surface and Driver SPI](../../architecture%20docs/adrs/ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md)
- [ADR 215: Runtime middleware lifecycle: operation-specific query and execute hooks](../../architecture%20docs/adrs/ADR%20215%20-%20Runtime%20middleware%20lifecycle%20beforeExecute%20before%20encodeParams.md)
- [ADR 230: Runtime target layer: session-coupled connections](../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)
- [ADR 263: A serverless Postgres connection has the same query interface as a `postgres()` client](../../architecture%20docs/adrs/ADR%20263%20-%20A%20serverless%20Postgres%20connection%20has%20the%20same%20query%20interface%20as%20a%20postgres%20client.md)
- [ADR 266: The cache middleware passes data to its store, and the store decides how to cache](../../architecture%20docs/adrs/ADR%20266%20-%20The%20cache%20middleware%20passes%20data%20to%20its%20store%2C%20and%20the%20store%20decides%20how%20to%20cache.md)
- [ADR 271: The runtime middleware observes a tree of activities, each started, ended and finalized](../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md)
- [ADR 274: A client takes a typed contract value, so every other option is inferred](../../architecture%20docs/adrs/ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value%2C%20so%20every%20other%20option%20is%20inferred.md)
- [ADR 289: Prisma 8 has no `$extends` client extensions](../../architecture%20docs/adrs/ADR%20289%20-%20Prisma%208%20has%20no%20%24extends%20client%20extensions.md)
- [ADR 291: Prisma 8 has no `$on` events](../../architecture%20docs/adrs/ADR%20291%20-%20Prisma%208%20has%20no%20%24on%20events.md)
- [ADR 293: Validations, soft delete and lifecycle hooks are not in the core](../../architecture%20docs/adrs/ADR%20293%20-%20Validations%2C%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)
- [ADR 303: Prisma 8 has no read replicas in the core](../../architecture%20docs/adrs/ADR%20303%20-%20Prisma%208%20has%20no%20read%20replicas%20in%20the%20core.md)
- [ADR 311: `connect()` on a client is safe to call again](../../architecture%20docs/adrs/ADR%20311%20-%20connect%28%29%20on%20a%20client%20is%20safe%20to%20call%20again.md)
- [ADR 318: MongoDB prepared statements](../../architecture%20docs/adrs/ADR%20318%20-%20MongoDB%20prepared%20statements.md)
- [ADR 326: A nested transaction is a savepoint](../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)
- [ADR 333: The runtime's contract signature check only warns](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)
- [ADR 337: A SQL driver does not resend a statement after its connection fails](../../architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)
- [ADR 340: The client logs to the console when given no log](../../architecture%20docs/adrs/ADR%20340%20-%20The%20client%20logs%20to%20the%20console%20when%20given%20no%20log.md)

**Design Doc**

- [Runtime & Middleware Framework](../../architecture%20docs/subsystems/4.%20Runtime%20%26%20Middleware%20Framework.md): Decides when a runtime refuses work and what it waits for when it closes, how a subclass gets a connection, what transactions leave out, and what a middleware may do. Explains the classes of the runtime, the steps from a query to its result, activities and interceptors, annotations, when the contract signature is checked, and what the count of affected rows means on each database.

**Pages of other subjects that concern this one**

- [ADR 152: Execution Plane Descriptors and Instances](../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md) (Databases): At run time, each target, adapter, driver and extension is an immutable descriptor with a `create()` function, exported as default from `./runtime`. Importing one has no side effects. SQL descriptors state codecs and operations themselves, so queries can be built without creating an instance. The family isn't part of the stack. A wrong combination of family or target doesn't compile.
- [ADR 204: Single-Path Async Codec Runtime](../../architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md) (Types and values): Every codec's methods for reading and writing a value return a promise, so that a codec can wait, for example for a key. The interface has no mark for codecs that wait. Methods used to build a contract are synchronous, and so is creating a client. SQL codecs that never wait are now called without a promise (ADR 362). Nothing limits how many calls run at once.
- [ADR 205: Execution metadata lives on AST](../../architecture%20docs/adrs/ADR%20205%20-%20Execution%20metadata%20lives%20on%20AST.md) (Queries): The syntax tree of a query is the only source for encoding its parameters and decoding its rows. The plan holds no second list of tables, parameters or codecs beside it, so a middleware can rewrite the tree without correcting anything else. What the record says of raw SQL no longer holds: it has a tree now, and its results are decoded (ADR 247).
- [ADR 207: Codec call context: per-query `AbortSignal` and column metadata](../../architecture%20docs/adrs/ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md) (Types and values): Each call of a codec for a query gets a context with the caller's `AbortSignal`. In SQL, it also names the column when a value is read, but not when one is written. If the signal aborts, the query fails promptly with `RUNTIME.ABORTED`. A codec that calls a service passes the signal on, and nothing stops one that doesn't. The statement in the database isn't cancelled.
- [ADR 335: A contract lists the capabilities it requires](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) (Data contract): The author of a SQL contract lists every capability it requires, from lists such as `postgres17` and `postgresDriver`. Nothing is added, and there is no default. `db sign` and the migration commands refuse a database that lacks one. The client checks only its connection, and warns. A feature whose capability isn't listed is unavailable. A published list doesn't change within a major version.
- [ADR 362: A SQL codec that never waits is used without a promise](../../architecture%20docs/adrs/ADR%20362%20-%20A%20SQL%20codec%20that%20never%20waits%20is%20used%20without%20a%20promise.md) (Types and values): A SQL codec that only calculates extends `SyncCodecImpl`, and its values are read and written without a promise. One that has to wait, for example for a key, extends `CodecImpl`. An overridden asynchronous method is always called. The choice is made for each column and parameter. Lists are always awaited, and promises in a middleware's rows come first. MongoDB's codecs are always awaited.

**Pages that aren't binding**

- [Serverless Deployment Guide](../../Serverless%20Deployment%20Guide.md): How to run Prisma 8 where code runs per request, such as Cloudflare Workers with Hyperdrive, AWS Lambda and Vercel: one serverless client per isolate, one connection per request, streaming with a cursor, migrations from Node.js, and the known limits, such as cursors that hang behind Hyperdrive.
- [Freeing the memory of a finished query](../../reference/freeing-query-memory.md): How to write code that runs for every query, statement or row, so that the rows of a finished query are freed soon: which five patterns to avoid, such as a getter in an object literal, what to write instead, and why the JavaScript engine otherwise keeps the rows in memory.
- [SQL transaction options](../../reference/transaction-options.md): Which isolation levels and timeouts `transaction(callback, options?)` accepts on each SQL database, how the defaults of the client and the options of a call combine, and what happens when the time runs out. It leaves out MariaDB, whose client is MySQL's (ADR 325).

<!-- recall:end -->
