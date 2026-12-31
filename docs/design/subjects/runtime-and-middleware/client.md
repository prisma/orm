---
type: Subject Page
title: "Creating and closing a client"
description: "How a client is told where its database is, when `connect` may be called again, how a serverless client opens a connection for each request, what goes to the log, and what closing waits for and refuses. For example: a client never closes a pool that the application has passed to it. Why a client is created once is explained on Runtime and middleware."
x-presents: [POS-90221]
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Creating and closing a client

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

The client is the object `db` with which an application runs its queries.[^TRM-925116] The application creates it with the contract, tells it where the database is, and closes it at the end. This page explains this life of the client, and how it reports problems. The examples are for PostgreSQL.

[^TRM-925116]: **TRM-925116.** **Client** A client is the object with which an application runs its queries, usually called `db`; older documents and the code also call a package that runs queries for the user a client. *Explained in:* [Glossary](../../glossary.md#client), [Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware)

The package for PostgreSQL has two functions that create a client: `postgres()` for a server that goes on running, and `postgresServerless()` for a platform that runs code for each request.[^TRM-676094] The choice depends on who shares the connection to the database. On a server, many callers share one client, which keeps a pool of connections.[^POS-33961] On the other platforms, each request has a connection of its own. This decides when a connection is opened, whether the order of queries matters, and what closing does.

[^TRM-676094]: **TRM-676094.** **Serverless client** The serverless client is the client that `postgresServerless()` creates, for platforms on which each request opens a database connection of its own. *Explained in:* [Glossary](../../glossary.md#client)
[^POS-33961]: **POS-33961.** An application whose process serves many requests should create its client once and share it between them. *Scope:* Applications on a server that runs for a long time. The driver keeps a pool of connections, except on SQLite, or if the application has passed a single client of `pg`. On a platform that runs code for each request, an application with PostgreSQL uses the serverless client instead. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#one-client-serves-your-whole-application), [Supported platforms](../supported-platforms.md#a-serverless-client-for-postgresql-opens-a-connection-for-each-request)

## The client takes its types from the contract

The contract that a client takes is a value that already has its type: `contractFromJson<Contract>(json)` returns it for an emitted contract, and `defineContract` if the models are written in TypeScript.[^POS-68760] So nobody writes a type at the call `postgres({ contract, … })`.[^POS-27466] If the type had to be written there, TypeScript would no longer infer the types of the other options from their values. An application's own collection classes, for example, would then be missing from the types ([ADR 274](../../../architecture%20docs/adrs/ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value,%20so%20every%20other%20option%20is%20inferred.md)).

[^POS-68760]: **POS-68760.** A client must take its contract as a value that already has its type. *Scope:* Every client: `contractFromJson<Contract>(json)` returns such a value for an emitted contract, and `defineContract` for a contract in TypeScript.
[^POS-27466]: **POS-27466.** The call that creates a client must name no type, so that TypeScript infers the types of the other options from their values. *Scope:* Every client on every database.

An application's own collection classes are an option of the client, and no part of the contract.[^POS-19431] The contract is data that is hashed and compared, and the classes are code of the application.

[^POS-19431]: **POS-19431.** An application's own collection classes must be an option of the client, and no part of the contract. *Scope:* The ORM client on SQL databases, because the contract is data and the classes are code.

A contract is validated once, however many clients are made from it.[^POS-36205] So nobody may change the value afterwards, or the JSON from which it was made.[^POS-11007]

[^POS-36205]: **POS-36205.** A contract must be validated only once, however many clients are made from it. *Scope:* Every contract value. A second installed version of Prisma ORM validates it again.
[^POS-11007]: **POS-11007.** Nobody may change a contract value after it was validated, nor the JSON from which it was made. *Scope:* Every contract value that is given to a client, and the JSON that was passed to `contractFromJson`, because a client that is created later doesn't validate them again.

## Once a client is connected, it can't switch to another database

A client, except the serverless one, takes on its address with the first query, `db.runtime()` or `connect`, and keeps it for its whole life.[^POS-29388] The address is an option of the client, or it is passed to `connect`, as in `db.connect({ url })`.[^POS-43173] On PostgreSQL, it is a URL, or a pool or a client of the library `pg` that the application has already.[^POS-611795] Other databases have forms of their own, such as the path of a file for SQLite.

[^POS-29388]: **POS-29388.** A client can't change its database once it has taken on an address, with the first query, the first `connect` or the first `db.runtime()`. *Scope:* Every client on every database, except the serverless client: it takes on no address itself, and each `connect` opens a connection to the address that it is given. The client for Supabase has neither `connect` nor `runtime()`, and takes on its address with the first query. If the first `connect` has failed, a client for MySQL, MariaDB, SQLite or MongoDB can try again.
[^POS-43173]: **POS-43173.** An application must be able to give a client the address of its database either as an option of the client or to `connect`. *Scope:* Every client on every database, with two exceptions: the serverless client takes the address only with `connect`, and the client for Supabase only as an option, because it has no `connect`.
[^POS-611795]: **POS-611795.** An application must be able to give a client for PostgreSQL, as its database, a URL, or a pool or a client of the library `pg` that it has already. *Scope:* Clients made by `postgres()`. The client then doesn't close what it was given (POS-90221). Clients for other databases have forms of their own, such as the path of a file for SQLite.

Once a client has been given an address, in whichever way, `connect()` without one can be called at any time and any number of times until the client is closed.[^POS-58830] It waits if another call is just connecting the client, and returns the client's runtime.[^POS-81627] This matters because the modules of an application share one client.[^POS-33961] Each can call `connect()` without having to know whether another one has sent a query before. It is no test that the database can be reached: a client for PostgreSQL or MySQL opens its first connection with the first query.[^POS-58952]

[^POS-58830]: **POS-58830.** `connect()` without an address must be callable at any time and any number of times, until the client is closed. *Scope:* Every client that has `connect` and was given an address, so not the client for Supabase. If a client for PostgreSQL has failed to take on its address, every later call fails with the same error. The serverless client opens a new connection with each `connect`, which always needs an address.
[^POS-81627]: **POS-81627.** `connect` must return the client's runtime, after waiting for another call that is just connecting the client. *Scope:* Every client that has `connect`, so not the client for Supabase. The `connect` of the serverless client returns a new connection instead.
[^POS-58952]: **POS-58952.** A successful `connect()` doesn't show that the database can be reached. *Scope:* Every client that has `connect`, if it has already taken on its address. Clients made by `postgres()` and clients for MySQL and MariaDB also at the first call, because they open their first connection with the first query. `connect` of the serverless client does show it.

`connect` with an address fails if the client has already taken on one or is just doing so, even if both are the same.[^POS-61680] If it succeeded with another address, the caller would believe that they are using the new database, while every query goes to the first one. And whether two addresses mean the same database can't be told reliably ([ADR 311](../../../architecture%20docs/adrs/ADR%20311%20-%20connect%28%29%20on%20a%20client%20is%20safe%20to%20call%20again.md)).

[^POS-61680]: **POS-61680.** `connect` with an address must fail if the client has already taken on one or is just doing so, even if both are the same. *Scope:* Every client that has `connect`, so not the client for Supabase, because whether two addresses mean the same database can't be told reliably. The serverless client opens a new connection each time.

Prisma 8 never gets a built-in router that sends reads to *replicas*, copies of the main database, and writes to the main one.[^POS-91910] An application that has replicas creates a client for each, and chooses the right one itself ([ADR 303](../../../architecture%20docs/adrs/ADR%20303%20-%20Prisma%208%20has%20no%20read%20replicas%20in%20the%20core.md)).[^POS-10556]

[^POS-91910]: **POS-91910.** Prisma 8 must have no built-in router that sends reads to replicas and writes to the main database. *Scope:* Every database.
[^POS-10556]: **POS-10556.** An application that has replicas has to create a client for each and choose the right one itself. *Scope:* Every application whose database has copies for reading.

## A serverless client opens a connection for each request

`postgresServerless({ contract })` creates a client that holds no connection, because a connection that is kept beyond a request fails on serverless platforms.[^POS-56561] Such platforms, for example Cloudflare Workers, AWS Lambda and Vercel functions, run code for each request, and may discard a running instance between two requests.[^ASM-218821] A connection that is kept there fails in four ways: it goes stale unnoticed, requests that run at the same time share it, nobody closes it, and Cloudflare forbids its use in another request.[^ASM-317453]

[^POS-56561]: **POS-56561.** The serverless client must hold no database connection itself, and each request that sends a query must open its own. *Scope:* PostgreSQL, with `postgresServerless`, for platforms that run code for each request, such as Cloudflare Workers. *Explained in:* [Glossary](../../glossary.md#client), [Runtime and middleware](../runtime-and-middleware.md#one-client-serves-your-whole-application), [Supported platforms](../supported-platforms.md#a-serverless-client-for-postgresql-opens-a-connection-for-each-request)
[^ASM-218821]: **ASM-218821.** A platform that runs code for each request may discard an application between two requests, so nobody can rely on a connection that was kept from an earlier one. *Explained in:* [Supported platforms](../supported-platforms.md#a-serverless-client-for-postgresql-opens-a-connection-for-each-request)
[^ASM-317453]: **ASM-317453.** Cloudflare Workers don't let a request use a connection that another request has opened.

Each request opens a connection, and closes it when it ends:[^POS-58723]

[^POS-58723]: **POS-58723.** Each request must close the connection that it has opened with the serverless client when it ends. *Scope:* PostgreSQL. `await using` does this when the block ends.

```ts
const postgres = postgresServerless({ contract });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
    const users = await db.orm.public.User.all();
    return Response.json(users);
  },
};
```

`db` has here everything that a client has, except `connect`.[^POS-90064] So code that was written for one also works with the other. `await using` shows, at the place where the connection is opened, how long it lives.

[^POS-90064]: **POS-90064.** A connection of the serverless client must have everything that the client made by `postgres()` has, except `connect`. *Scope:* PostgreSQL. Code that was written for `db` of the one then also works with the other, if it sends every query in a transaction through `tx`, ends a loop over rows before the next query if `cursor` is set, and awaits every query before the connection is closed. A function for both types its parameter as `PostgresServerlessConnection<Contract>`, because `PostgresClient<Contract>` refuses a connection. *Explained in:* [Glossary](../../glossary.md#client), [Supported platforms](../supported-platforms.md#a-serverless-client-for-postgresql-opens-a-connection-for-each-request)

This `connect` opens the connection to the database before it returns.[^POS-95993] If the database can't be reached, the request learns it here, and not in the middle of its first query. The price is that a request which needs no query should be answered before.[^POS-63999]

[^POS-95993]: **POS-95993.** `connect` of the serverless client must open the connection to the database before it returns, and fail if the database can't be reached. *Scope:* PostgreSQL. A client made by `postgres()` opens its first connection with the first query.
[^POS-63999]: **POS-63999.** A request that needs no query should be answered before `connect` of the serverless client is called. *Scope:* PostgreSQL, because `connect` opens a database connection even if no query follows.

`postgresServerless` is one function for all these platforms, and there is none for each.[^POS-65566] They all give the application a URL, so a function for each would save almost nothing. And there is no variant without the ORM client, because code that was written for `db` would then work with the one and fail with the other ([ADR 263](../../../architecture%20docs/adrs/ADR%20263%20-%20A%20serverless%20Postgres%20connection%20has%20the%20same%20query%20interface%20as%20a%20postgres%20client.md)).[^POS-81714]

[^POS-65566]: **POS-65566.** There must be one function that creates a serverless client for all platforms, and none for each platform. *Scope:* PostgreSQL. All these platforms give the application a URL.
[^POS-81714]: **POS-81714.** The serverless client must have no variant without the ORM client. *Scope:* PostgreSQL.

**With a single connection, the order of queries matters.** Prisma ORM doesn't notice a mistake here, and the request may wait forever:[^POS-64144]

[^POS-64144]: **POS-64144.** Prisma ORM doesn't detect it if code on a connection of the serverless client sends a query through `db` inside a transaction, or during a loop over rows that are fetched in batches, so the application has to avoid both. *Scope:* PostgreSQL. The connection has only one database connection, so the query can end up in the transaction, or the request waits forever.

- While a transaction is open, all queries have to go through `tx`.[^POS-27620] One that is sent through `db` ends up in the transaction or waits forever ([Transactions](transactions.md#in-a-transaction-you-write-queries-on-tx-instead-of-db)).
- If `cursor` is set, a loop over rows has to end before the next query.[^POS-14417]

[^POS-27620]: **POS-27620.** Inside the function passed to `db.transaction`, all queries have to go through `tx`. *Scope:* SQL databases. A query sent through `db` runs outside of the transaction if the client's pool has another connection. If the pool has only one, it waits for it and fails. On SQLite, where the driver opens a connection of its own for each transaction, it also runs outside, and a write can fail because the open transaction keeps the database locked. On a PostgreSQL client with a single connection and no pool, which is a connection of the serverless client or a client that was given a single client of the library `pg`, it runs inside the transaction, or waits forever if it needs a connection of its own. *Explained in:* [Transactions](transactions.md#in-a-transaction-you-write-queries-on-tx-instead-of-db), [Supported platforms](../supported-platforms.md#a-serverless-client-for-postgresql-opens-a-connection-for-each-request)
[^POS-14417]: **POS-14417.** If the driver fetches the rows of a query while the application reads them, a loop over them must not await another statement or a nested transaction on the same connection. *Scope:* PostgreSQL with the option `cursor`, and MySQL and MariaDB with the option `stream`, in a transaction and on a connection that somebody holds. On PostgreSQL also on a connection of the serverless client, and on a client that was given a single client of the library `pg`. The other statement waits for the loop, and the loop for the statement, so neither ends. If it isn't awaited in the loop, it runs after the loop. The commit or rollback of a transaction that was begun by hand doesn't wait: the driver closes the query first. Elsewhere, a client with a pool takes a second connection, if its pool allows more than one. If it allows only one, the other statement fails when the time limit for getting a connection has passed.

A client with a pool takes a second connection for a query in such a loop, if its pool allows more than one. Otherwise the query waits, and fails when the time limit for getting a connection has passed.[^POS-14417]

## On PostgreSQL, a read fetches all rows at once by default

With the option `cursor`, the driver uses a cursor of the database, and fetches the rows of a read in batches.[^POS-96924][^POS-99621] A loop over the rows is written in the same way with and without it: there is no second method for large results.[^POS-12073] The option is off by default, for both kinds of clients, because reading with a cursor never comes to an end behind Hyperdrive, the usual way from a Cloudflare Worker to a PostgreSQL database other than Prisma Postgres.[^ASM-341324][^POS-96924] A default that hangs there without an error would be worse than one that needs more memory ([ADR 263](../../../architecture%20docs/adrs/ADR%20263%20-%20A%20serverless%20Postgres%20connection%20has%20the%20same%20query%20interface%20as%20a%20postgres%20client.md)).

[^POS-96924]: **POS-96924.** On PostgreSQL, a read must fetch its whole result at once, unless the application sets the option `cursor`, with which the driver fetches the rows in batches. *Scope:* Clients made by `postgres()` and `postgresServerless()`, and the client for Supabase. A batch has 100 rows if the application names no size. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#without-await-a-query-may-never-be-sent)
[^POS-99621]: **POS-99621.** Whether rows are fetched in batches must be decided by the driver and its options, and never by the runtime. *Scope:* Every query that returns rows, on every database.
[^POS-12073]: **POS-12073.** There must be no second method for reading large results, and no choice of a mode at the call. *Scope:* Every query that can return many rows, on every database.
[^ASM-341324]: **ASM-341324.** Behind Cloudflare Hyperdrive, a read of PostgreSQL with a cursor never comes to an end, and gives no error.

## An application can abort a query with an `AbortSignal`

An application can pass the signal with a plan, as in `db.query(plan, { signal })`, and with a run of a prepared statement. It can then abort the query, for example when the user has closed the browser.[^POS-23267] The query then fails at the next moment at which the runtime looks at the signal. While the runtime waits for the database, it doesn't look, so an `execute` that was already sent still gives its result.[^POS-49006]

[^POS-23267]: **POS-23267.** An application must be able to abort a query by an `AbortSignal` that it passes with the plan. *Scope:* Every plan that is run with `query` or `execute`, and every run of a prepared statement, on every database: `db.query(plan, { signal })`, or the same functions of the client's runtime. On MongoDB, where `db.query` is the query builder, only those of the runtime. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#without-await-a-query-may-never-be-sent)
[^POS-49006]: **POS-49006.** If a query is aborted by its `AbortSignal`, it must fail for the application at the next moment at which the runtime looks at the signal. *Scope:* Every query to which a signal was given. On SQL databases, these moments are before any work, while the hook `beforeEncode` is working, while codecs convert values, and between two rows. On MongoDB, they are before any work, while `beforeEncode` is working, and while codecs convert the parameters. While the runtime waits for the database, it doesn't look, so an `execute` that was already sent still gives its result. *Explained in:* [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-be-asynchronous)

A statement that was sent goes on in the database.[^POS-64488] The exception is a read whose rows the driver fetches while the application reads them, as with `cursor`.

[^POS-64488]: **POS-64488.** Aborting a query by its `AbortSignal` doesn't cancel a statement that was already sent to the database. *Scope:* Every query to which a signal was given, on every database. So a write that was aborted may still be stored, even if the application gets an error. The exception is a read whose rows the driver fetches while the application reads them, as with `cursor` on PostgreSQL or `stream` on MySQL and MariaDB: if it is aborted between two rows, the driver ends it, as when the application leaves the loop early. An `INSERT`, `UPDATE` or `DELETE` that returns rows still runs to its end. *Explained in:* [Adding a type](../types-and-values/adding-a-type.md#a-codec-can-be-asynchronous)

## The driver checks an idle connection before it uses it

Before a driver for a SQL database sends a statement on a connection of its pool that was idle for a while, it checks that the connection is alive.[^POS-13288] If it is dead, the driver takes another one.[^POS-45783] MongoDB's driver has another way: it may send a read or a write again, by a protocol of MongoDB with which the server makes this safe.[^POS-93181] What happens if a connection breaks after a statement was sent is on [Runtime and middleware](../runtime-and-middleware.md#if-a-connection-breaks-you-decide-whether-to-try-again).

[^POS-13288]: **POS-13288.** A SQL driver must check that a connection of a pool is alive before it sends a statement on it, if the connection was idle for a while. *Scope:* Drivers with a pool. Each driver decides after how long, for example after a second on PostgreSQL. No option turns the check off.
[^POS-45783]: **POS-45783.** If the check finds that a connection of a pool is dead, the driver must take another one. *Scope:* Drivers for SQL databases with a pool. Nothing of the application has been sent by then.
[^POS-93181]: **POS-93181.** MongoDB's driver may send a read or a write again, by MongoDB's own protocol. *Scope:* Retryable reads and retryable writes on MongoDB, because the server makes them safe. The ORM client doesn't send an `upsert` again after a duplicate key.

## The client logs to the console by default

A client without the option `log` writes errors, warnings and information to the console.[^POS-55053] Otherwise, nobody would learn of problems that don't stop a query:

[^POS-55053]: **POS-55053.** If the application passes no logger, the client must write errors, warnings and information to the console. *Scope:* Every client on every database. Debug events are dropped, because they come with every statement. An application that wants silence passes a logger whose methods do nothing. *Explained in:* [Errors](../errors.md#a-warning-gives-only-advice-that-you-can-carry-out)

- The contract signature is missing, differs or can't be read.[^POS-35519] The codes of these warnings begin with `CONTRACT.SIGNATURE_`.[^POS-48319]
- The connection lacks a [capability](../databases/capabilities.md) that the contract requires.[^POS-61587]
- A middleware has failed at a moment when the query could no longer fail.[^POS-97150]
- `db.close()` is waiting for something that somebody has started and never ended.[^POS-37272]

[^POS-35519]: **POS-35519.** When an application first uses a SQL database, the runtime must compare the contract signature with its own contract, and only warn if they differ. *Scope:* Every client on a SQL database, unless the application turns it off with `verifyContractSignature: false`. This also turns off the warning about a capability that the connection lacks (POS-61587). *Explained in:* [Glossary](../../glossary.md#contract-signature), [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](../data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Errors](../errors.md#a-warning-gives-only-advice-that-you-can-carry-out), [Migrations](../migrations.md#the-signature-says-which-contract-a-database-was-checked-against), [Verifying and signing a database: Verifying and signing a database](../migrations/verifying.md#verifying-and-signing-a-database), [Verifying and signing a database: `db verify` compares the database with the contract of the code](../migrations/verifying.md#db-verify-compares-the-database-with-the-contract-of-the-code), [Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware)
[^POS-48319]: **POS-48319.** If the contract signature is missing or can't be read, the client must write one warning to its log and run the query, as for a signature that names another contract. *Scope:* Every client on a SQL database, also if the server has answered the attempt to read it with an error. With the serverless client, each connection warns once. If the database can't be reached, the query fails instead, and nothing is logged. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#the-client-only-warns-if-the-database-has-a-different-contract)
[^POS-61587]: **POS-61587.** The client must check the capabilities of its connection against the contract: if one is missing, creating the client is a type error, and at run time it logs a warning. *Scope:* Keys that begin with `conn.`, on SQL databases, when the client is first used. The type error needs TypeScript to know the type of the contract. The application can turn the warning off with `verifyContractSignature: false`, which also turns off the comparison of the contract signature (POS-35519). *Explained in:* [Glossary](../../glossary.md#capability), [Data contract](../data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](../databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities: Capabilities](../databases/capabilities.md#capabilities), [Capabilities: The commands refuse a missing capability, and the client only warns](../databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Runtime and middleware: Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware), [Runtime and middleware: The client only warns if the database has a different contract](../runtime-and-middleware.md#the-client-only-warns-if-the-database-has-a-different-contract)
[^POS-97150]: **POS-97150.** If a middleware throws in `activityFinalized`, its error must only be logged. *Scope:* Every activity on every database, because a caller who got an error now might repeat a write that is already stored. *Explained in:* [Glossary](../../glossary.md#lifecycle-event), [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final), [Writing a middleware](writing-middleware.md), [Writing a middleware: An error in a hook usually reaches the caller](writing-middleware.md#an-error-in-a-hook-usually-reaches-the-caller)
[^POS-37272]: **POS-37272.** If `db.close()` is waiting only for transactions or activities that somebody has started and not ended, the client must log a warning. *Scope:* Every client on a SQL database, once for each close.

Messages at debug level are left out, because at least one comes with every statement.[^POS-11107] Each message is an object with fields, such as a code, and not only a line of text.[^POS-33995]

[^POS-11107]: **POS-11107.** Without a logger of the application, the client must leave out messages at debug level. *Scope:* Every client on every database. A logger that the application passes gets them, too, if it has a method for them.
[^POS-33995]: **POS-33995.** Each message that the client logs must be an object with fields, and not only a line of text. *Scope:* Every message, on the console and to the application's own logger.

An application that wants something else passes its own logger.[^POS-86986] If a logger throws, no query fails because of it, since this says nothing about the query.[^POS-13568] Which levels go to the console stays the same in all versions 8.x ([ADR 340](../../../architecture%20docs/adrs/ADR%20340%20-%20The%20client%20logs%20to%20the%20console%20when%20given%20no%20log.md)).[^POS-64120]

[^POS-86986]: **POS-86986.** An application may pass its own logger, which then gets the messages in place of the console. *Scope:* Every client on every database, with the option `log`. One that wants no messages passes a logger that does nothing.
[^POS-13568]: **POS-13568.** If a logger throws, neither a query nor the creation of a client may fail because of it. *Scope:* The console and every logger that an application passes.
[^POS-64120]: **POS-64120.** Which levels the client writes to the console, and with which of its methods, must stay the same in all versions 8.x. *Scope:* Every client to which no logger was passed.

## `db.close()` refuses new work and waits for work that has started

On SQL databases, `db.close()` waits for the queries, transactions and calls of the ORM client that have started[^POS-58351], and refuses those that begin later. When it begins to refuse them depends on who uses the client:

[^POS-58351]: **POS-58351.** `db.close()` must wait for the queries, transactions and calls of the ORM client that have started. *Scope:* Every client on a SQL database. The client also waits until every activity that a package has started is ended, and until every connection that somebody holds is given back, so it can wait forever. It doesn't wait for a held connection from a pool that the application has passed.

- **A client made by `postgres()` refuses new work at once.**[^POS-76795] Many callers share it, and if they went on querying, it would never close. It waits for the queries, transactions and calls of the ORM client that have started.[^POS-58351] Those may still send the statements that they need.[^POS-36758]
- **A connection of a serverless client first waits until it is idle.**[^POS-89130] All its work belongs to one request. A chain of queries, such as a write of the ORM client that then reads what it has written, runs to its end. The connection refuses what begins after a moment without work.

[^POS-76795]: **POS-76795.** After `db.close()`, a client must refuse new work at once. *Scope:* Every client on a SQL database that many callers share, such as one made by `postgres()`. The statements of a transaction or a call of the ORM client that has started, and work on a connection that somebody holds, aren't new work. A connection of the serverless client is the exception (POS-89130).
[^POS-36758]: **POS-36758.** Work that has started before `db.close()` may still send the statements that it needs. *Scope:* Transactions, calls of the ORM client and other activities that a package has started, on SQL databases.
[^POS-89130]: **POS-89130.** A connection of the serverless client must, when it is closed, still accept new queries until nothing has been running for a moment, and refuse what begins after that. *Scope:* PostgreSQL, because all work on such a connection belongs to one request, and a chain of queries can then finish. Nobody should rely on how long the moment is.

On a connection of a serverless client, a forgotten `await` can therefore stay hidden. If somebody forgets an `await` before the end of the request, `first()` still works, because it starts when it is called. `all()` fails, because it starts only when it is read.[^POS-91005] So every query has to be awaited before the end of the request.

[^POS-91005]: **POS-91005.** Every query on a connection of the serverless client has to be awaited before the block that closes the connection ends. *Scope:* PostgreSQL. A result that is read only later, such as that of `all()`, is refused then. Calls that start at once, such as `first()`, still finish, so the mistake can stay hidden.

**`db.close()` never cuts off an open transaction.** This is also true of a *dedicated connection*, which your code or an extension keeps for certain queries[^TRM-598056], as the one for Supabase does for those of one user: work on it isn't refused.[^POS-18690]

[^TRM-598056]: **TRM-598056.** **Dedicated connection** A dedicated connection is one that the application or an extension keeps for certain queries, such as those of one user, until their work is done. *Explained in:* [Glossary](../../glossary.md#dedicated-connection), [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query)
[^POS-18690]: **POS-18690.** Closing a client must never cut off an open transaction, nor refuse work on a connection that somebody holds. *Scope:* Every client on a SQL database.

**A client closes only what it has opened.** If the application has passed a pool of its own, this one stays open.[^POS-90221]

[^POS-90221]: **POS-90221.** A client must close only what it has opened, and leave open a pool that the application has passed to it. *Scope:* Every client. The same applies to a single client of the library `pg` on PostgreSQL, and to a `MongoClient` on MongoDB, that the application has passed.

**Only the client closes its runtime.** `db.runtime()` gives other code the runtime, to run queries on it. Its type has no method to close it.[^POS-84300]

[^POS-84300]: **POS-84300.** The runtime that `db.runtime()` returns must have no method in its type to close it, because only the client closes it. *Scope:* Every client on a SQL database. On MongoDB, the runtime has such a method. *Explained in:* [Glossary](../../glossary.md#runtime-types-sql)

A closed client can't be opened again.[^POS-86417] The application creates a new one.

[^POS-86417]: **POS-86417.** A closed client can't be opened again. *Scope:* Every client on every database. The application creates a new one. The serverless client itself can open any number of connections.

**On every database, a query on a closed client fails through its promise.** The same applies if the client isn't connected, or if a transaction has ended. A method that returns a promise or a result reports this through it: the promise rejects, and so does the result when it is read.[^POS-84094] So whoever handles errors with `.catch` sees this one, too. A method that returns a plain value throws, such as `db.runtime()` on a SQL database.

[^POS-84094]: **POS-84094.** If a client is closed or not connected, or its transaction has ended, a method that returns a promise or a result must report this through it, and not throw at the call. *Scope:* Every client on every database. A method that returns a plain value throws, such as `db.runtime()` on a SQL database. On MongoDB, `db.runtime()` returns a promise, which rejects.

**On SQL databases, a wrong call normally throws at once,** such as a query that needs a capability which isn't in the contract.[^POS-79272] `connect`, `db.transaction` and `db.prepare` are exceptions: the promise that they return rejects, for example because of a wrong option. And that a plan is for another contract shows only when it runs.

[^POS-79272]: **POS-79272.** A mistake in the call itself must throw at the call, and not only when the result is read. *Scope:* Every client on a SQL database, for example a query of the ORM client that needs a capability which isn't in the contract, or a prepared statement that is given something other than a runtime, a connection or a transaction. There are exceptions. `connect`, `db.transaction` and `db.prepare` reject their promise, for example for a wrong address, for wrong options, for a capability that isn't in the contract, or for a declared parameter that isn't used. A plan that was built for another contract, and a missing or `undefined` value for a prepared statement, are reported when the statement runs.
