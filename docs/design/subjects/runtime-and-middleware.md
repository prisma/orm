---
type: Subject Page
title: "Runtime and middleware"
description: "What happens between a call in your application and the database: the steps that every query goes through, reading its rows, and where middleware can check, change, answer or stop it. Also transactions, what middleware learns about their outcome, a broken connection, and the client. For example: middleware alone can't enforce a rule for every query."
x-belongs-to: /design/overview.md
---

# Runtime and middleware

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The *runtime* is the part of Prisma ORM that runs queries, inside your application. *[Middleware](../glossary.md#middleware)* is code that you add to it: the runtime calls it for every query that your application sends, and it can observe the query, change it, answer it, or stop it before it does harm.

You use the runtime through the *client*, the object `db` with which you write your queries. A client is made for one *[contract](../glossary.md#contract)*.

The runtime takes every query through the same steps, whichever way you have written it, so there is one place where you can step in. It works with *[plans](../glossary.md#plan)*. A plan describes a single statement, and a call of the ORM client can need several. The runtime refuses a plan for another contract than the client's.

By itself, the runtime makes only two comparisons beside your queries, when it first uses a SQL database. It compares the contract with which the database was last signed with your application's, and the *[capabilities](../glossary.md#capability)* of the connection with those that your contract lists. If the contracts differ, or a capability is missing, it writes a warning to the log ([below](#if-a-sql-database-is-signed-with-another-contract-than-the-applications-the-client-only-logs-a-warning)). Everything else that you want to happen with a query is middleware.

The example on this page is a web server with PostgreSQL, whose contract lists the models `User` and `Post`. It uses the runtime for four things:

- It shows the ten newest users of a country. Many visitors open this page, so the server caches the query.
- On every request, it looks up the user who is signed in.
- If somebody has signed up twice, it merges the two users: the posts move to the one that stays, and the other one is deleted.
- Every night, a script exports all users to a file.

## The runtime takes every plan through the same steps, and sends at most one statement for it

However you have written a query, the runtime takes each of its plans through these steps:

1. Middleware is told that the statement begins.
2. On SQL databases, middleware can rewrite the query.
3. The *[adapter](../glossary.md#adapter)*, the part of Prisma ORM that knows the language of your database, writes the statement.
4. Middleware can change the values of the parameters.
5. *[Codecs](../glossary.md#codec)* convert these values into the form that the database takes.
6. Middleware can supply the result. The next step is then left out.
7. The *[driver](../glossary.md#driver)*, which holds the connection, sends the statement.
8. Middleware sees each row that comes from the database, and codecs convert its values for your application.
9. Middleware is told how the statement has ended, and then with which outcome.

If middleware supplies the result in step 6, nothing is sent. In this way, the cache answers a query of the query builder that it has kept. On SQL databases, middleware can also answer a whole call of the ORM client, such as the one for the newest users. This happens before step 1: there is no statement then, so step 2, in which middleware could add a condition, isn't reached.

If a plan fails, you know which statement is concerned, because there is only one.

You can also hand the runtime a plan yourself, for example from the query builder. On SQL databases, `db.query(plan)` gives you its rows, and `db.execute(plan)` the number of changed rows ([Queries](queries.md)).

These steps have to be cheap enough to leave on. Without middleware, they are meant to take about 0.2 to 0.4 milliseconds for a query, as a median with a database on the same machine.

## You read several rows at once or one by one, and the query is sent only when you read them

You get the rows of a result as an array with `await`, or one after the other with `for await`, as in the export of the users:

```ts
for await (const user of db.orm.public.User.select('id', 'email').all()) {
  await file.write(`${user.id},${user.email}\n`);
}
```

A call whose result you can loop over is sent only when you begin to read this result. This is also true of writes such as `updateAll`, so without `await`, such a write changes nothing. You can loop over the rows only once.

On PostgreSQL, a loop saves no memory by itself, because the driver reads the whole result before the loop gets its first row. With the option `cursor`, the rows arrive in batches: the export creates a client of its own with `cursor: { batchSize: 100 }`, and never has many more than 100 rows in memory ([Creating and closing a client](runtime-and-middleware/client.md)).

If you leave the loop of a read early, the driver stops reading. A plan that you run yourself can also be aborted from outside ([Creating and closing a client](runtime-and-middleware/client.md#an-application-can-abort-a-plan-or-a-prepared-statement-with-an-abortsignal)).

## A prepared statement keeps what middleware added when it was prepared

If you prepare a statement, its SQL is written once, middleware rewrites it once, and you can run it again and again with different values. The server does this for the lookup of the signed-in user, which is the same on every request, except for the id. It prepares the statement when it starts:

```ts
const userById = await db.prepare({ id: 'pg/int4@1' }, (params) =>
  db.sql.public.users
    .select('id', 'email', 'country')
    .where((f, fns) => fns.eq(f.id, params.id))
    .build(),
);

const [user] = await userById.query(db.runtime(), { id: userId });
```

Steps 2 and 3 concern only the SQL, so they happen once, in `db.prepare`, and all others happen on each run. (`pg/int4@1` names the codec for the id.)

What middleware adds while a statement is prepared stays in it, with the value from that moment. If this is a condition for the present customer, a later run for another customer returns the rows of the first. If the server prepares the statement when it starts, there is no customer yet, and if middleware then adds nothing, each run returns the rows of all customers.

So if the rows of a query depend on the customer and middleware is to add the condition, don't prepare the query. Send it as an ordinary one, and middleware adds the condition each time. A middleware that stops queries without a customer also stops such a statement from being prepared when the server starts. This is right, and no reason to let queries without a customer pass. How you can write the condition yourself is on [Prepared statements](runtime-and-middleware/prepared-statements.md#in-a-multi-tenant-application-a-prepared-query-has-to-contain-the-condition-for-the-tenant-itself).

## The runtime opens no transaction and runs no migration by itself

You can predict what a query will do, because the runtime opens no transaction and runs no migration by itself, and doesn't collect changes in order to write them later. It doesn't parse SQL. And which capabilities of the database a query may use, it takes from the contract, and doesn't ask the database ([Capabilities](databases/capabilities.md)).

A transaction is opened by your code. On SQL databases, the ORM client, which builds on the runtime, also opens one if a write takes several statements, so that never only half of it is stored. For a read, it opens none.

## You add middleware to check, log or cache your queries

A middleware is an object with *hooks*, functions that the runtime calls during the steps above. This one warns of slow queries:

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

The hook `activityEnded` belongs to step 9, and is called whenever an *[activity](../glossary.md#activity)* has ended. This is a common name for a statement, a transaction and, on SQL databases, a call of the ORM client, because all three begin, end and have an outcome.

You list your middleware when you create the client. The hooks are called in this order:

```ts
export const db = postgres({
  contract,
  url: process.env['DATABASE_URL']!,
  middleware: [createCacheMiddleware(), slowQueryWarning],
});
```

A middleware can also be a guardrail: a rule that you keep in one place, instead of thinking of it at each query. One that refuses to read a whole table without a limit, for example, stops the mistake before the statement is sent, and its error can say what to change. In raw SQL, it can't see that a limit is missing. The nightly export does read a whole table, and can say so with an *annotation*, a note on a single query that your middleware defines.

Prisma ORM comes with only one middleware, [the cache](runtime-and-middleware/the-cache.md). The runtime reports your queries to nobody.

A middleware can be written for all databases, for a *[family](../glossary.md#family)* such as the SQL databases, or for a single one. Not every hook exists on each: a query can be rewritten only on SQL databases, for example. If a middleware doesn't fit your database, the client refuses it.

What you can do with middleware or a package isn't built into the core a second time, and there is no switch for it there. So Prisma 8 has neither `$on` nor `$extends` from Prisma 7: middleware sees every query, and packages and your own collection classes add methods. Nor does the core have functions that a model calls before it is saved, validation or soft delete ([ADR 289](../../architecture%20docs/adrs/ADR%20289%20-%20Prisma%208%20has%20no%20$extends%20client%20extensions.md), [ADR 291](../../architecture%20docs/adrs/ADR%20291%20-%20Prisma%208%20has%20no%20$on%20events.md), [ADR 293](../../architecture%20docs/adrs/ADR%20293%20-%20Validations,%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)).

## Middleware can stop a query, rewrite it, change its parameters or answer it

**A middleware stops a query by throwing an error.** If it does so before the statement is sent, nothing reaches the database, and your code gets the error. If it throws in `activityEnded` after a write has succeeded, your code gets the error, too, but the write is stored, unless it was in a transaction that is then rolled back.

**It rewrites a query before there is any SQL.** This is possible on SQL databases, and only for queries that Prisma ORM puts together. A middleware can add a condition, for example, so that nobody forgets it. If a second one also adds a condition, the query has both. A condition that depends on the present customer needs more care ([Writing a middleware](runtime-and-middleware/writing-middleware.md#a-rewritten-query-has-to-be-valid-and-values-from-outside-belong-into-parameters)), and doesn't suit a prepared statement.

**It changes parameters before they are converted.** It gets all parameters of a statement at once. So it can have them encrypted with a single request to an encryption service.

**It answers a query, and the database isn't asked.** On SQL databases, it can also answer a whole call of the ORM client. If several could answer, the first in your list does. The cache answers only queries that ask for it, by an annotation at the end of the call. The query for the newest users has one:

```ts
const users = await db.orm.public.User
  .where({ country })
  .orderBy((user) => user.createdAt.desc())
  .limit(10)
  .all((meta) => meta.annotate(cacheAnnotation({ key: `newest-users-${country}` })));
```

Each middleware defines its annotations, and says whether they are for reads, for writes or for both. TypeScript refuses `cacheAnnotation` on a write. A query in raw SQL can't have an annotation, and neither can one on MongoDB ([Writing a middleware](runtime-and-middleware/writing-middleware.md), with all hooks).

## Middleware can't add a condition to raw SQL, so it can't enforce a rule for every query

A rule that nobody may ever get around belongs to the database. For any other rule, ask whether it concerns every query. If so, write a middleware. If it concerns only some, write a function in your own code that these queries use. Four cases show what a rule in middleware misses:

- **Raw SQL.** Middleware is called for it, too, but can neither add a condition nor see that one is missing, because Prisma ORM doesn't parse it.
- **A prepared statement.** It keeps the condition from the moment when it was prepared.
- **An answer from the cache.** The cache answers a call of the ORM client before there is a statement, so middleware adds no condition for the present customer to it. So if the rows depend on the customer or the user, write a key that names them. Otherwise, one gets the rows of another ([The cache](runtime-and-middleware/the-cache.md)).
- **Statements that an extension sends itself on the connection.** No middleware is called for them, and none can prevent them. In this way, the extension for Supabase tells the database for which user the queries on a connection run ([The extension for Supabase](extensions/supabase.md)).

A multi-tenant application, which keeps the data of its customers apart, therefore needs a safeguard in the database as well, such as row-level security. It can catch a mistake in middleware if the database knows for which customer each query runs. If middleware answers, the database isn't asked, and checks nothing. So on a *dedicated connection*, which your code or an extension keeps for certain queries, as the one for Supabase does for those of one user, the cache neither answers a query nor keeps its result. It leaves out transactions, too, because a read there has to see changes that others must not see yet.

## A transaction commits when your function has finished, and rolls back when it throws

On a SQL database, `db.transaction` runs your function in a transaction, and commits when it has finished. The function gets `tx`, on which you write queries as on `db`. This merges two users of the same `country`:

```ts
await db.transaction(async (tx) => {
  await tx.orm.public.Post.where({ userId: oldId }).updateAll({ userId: newId });
  await tx.orm.public.User.where({ id: oldId }).deleteFirst((meta) =>
    meta.annotate(invalidateAnnotation({ keys: [`newest-users-${country}`] })),
  );
});
```

If the function throws, everything is rolled back, and you get the original error. If the function finishes, `db.transaction` returns what it has returned. The rows of a result have to be read inside the function. [Transactions](runtime-and-middleware/transactions.md) explains how one transaction can contain another, and what can be set.

## Middleware is told when a statement has ended, and again when it is committed, rolled back, or its outcome is unknown

Middleware is told of each activity, such as a statement, when it begins, when it has ended, and when its outcome is final. An activity has *ended* when its work is done or has failed, or when you have stopped reading its rows. It is *[finalized](../glossary.md#finalized)* when nothing can undo its changes any more, or when they have been undone. For a statement in a transaction, that is when the transaction ends, or when the database goes back to a *savepoint* before the statement, a point in the transaction to which it can return. Outside of a transaction, it is directly after the end.

The cache waits until the outcome is final before it drops a result. The deletion above carries `invalidateAnnotation`, which tells the cache to drop the list of the newest users, because the deleted user may be in it. When the deletion has ended, the transaction is still open. If the cache dropped the list then, another request could read the old users at this moment, and put them back into the cache.

When the outcome is final, middleware learns what it is. Either the changes were committed, or they were rolled back, or the runtime can't know. A middleware that mustn't miss a change treats the third like the first. An error that a middleware throws here is only logged, because your code might otherwise repeat a write that is stored. Middleware also sees which statements belong to which transaction and call ([ADR 271](../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).

## If the connection to a SQL database breaks, you decide whether to try again

If the connection to a SQL database breaks after a statement was sent, you get an error, and the driver doesn't send the statement again. The driver can't tell whether the database has run it. The same is true if the answer takes too long. A second attempt could store a post twice, and only you know whether that would do harm.

In a transaction, the moment decides what you know. If the connection breaks before the commit, while the two users are being merged, nothing is stored. If it breaks during the commit, the merge may be stored, and you get an error with the code `RUNTIME.TRANSACTION_COMMIT_FAILED`. You can find out by looking whether the old user is still there, once the database has finished.

## One client serves your whole application, and needs no connection until its first query

You create one client for your application, when it starts. This opens no connection, and doesn't even need an address. The first query connects by itself. On a server, all requests share the client, and its driver keeps a pool of connections.

A script has to close its client at the end with `await db.close()`, or its process would go on running. For platforms that can't keep a connection from one request to the next, such as Cloudflare Workers, there is a *serverless client* for PostgreSQL ([Creating and closing a client](runtime-and-middleware/client.md)).

## If a SQL database is signed with another contract than the application's, the client only logs a warning

Before a client uses a SQL database for the first time, it compares the *[contract signature](../glossary.md#contract-signature)* with its own contract. Prisma ORM *signs* a database when it has checked that the database satisfies a contract: it records there which contract this was. A check with `db verify` writes no signature. If the signature names another contract, is missing or can't be read, the client writes a warning to its log and goes on. It doesn't look at the tables. If the database can't be reached at all, the query fails, and the next one makes the comparison.

The client doesn't refuse to run: an application must never stop serving its users because of a record that Prisma ORM keeps for itself. A new version of the server, for example, needs a column `bio` for its users, and the deploy starts it a minute before the migration has added it, which is the wrong order. During this minute, the query for the newest users fails with the database's own error. A query that counts the posts works as before. If the client refused to run, this query would fail, too.

To stop a deploy in such a case, you run `db verify` in it ([Migrations](migrations.md)).

The client also compares the capabilities of the connection with those that your contract lists, and writes a warning if one is missing. A client for MongoDB makes neither comparison.

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Creating and closing a client](runtime-and-middleware/client.md): How a client is told where its database is, when `connect` may be called again, how a serverless client opens a connection for each request, what goes to the log, and what closing waits for and refuses. For example: a client never closes a pool that the application has passed to it. Why a client is created once is explained on Runtime and middleware.
- [Extending the runtime](runtime-and-middleware/extending.md): Where code of yours can extend the runtime: how the runtime of a family or target turns a plan into a statement and sends it, how an extension prepares a connection before queries run there, and how a package reports several statements as one call. Also what a runtime of your own has to keep. For example: the ORM client sends its statements by way of an activity, so an extension that sets a user on a connection needs an activity source of its own. For authors of families, targets, extensions and packages that send queries. How you write a middleware is on Writing a middleware.
- [Prepared statements](runtime-and-middleware/prepared-statements.md): What a prepared statement saves, how its parameters are declared, where it runs and how long it lives, and what happens if the database no longer knows it. For example: two calls of `db.prepare` with the same query give two independent statements. The first example is on Runtime and middleware.
- [The cache](runtime-and-middleware/the-cache.md): How you cache a read, what its key has to name, when the cache doesn't answer, how an entry is removed after a write, and what the store decides. For example: the key doesn't know who has asked, so if the rows depend on the user, the user has to be in the key. How such a middleware is built is explained on Writing a middleware.
- [Transactions](runtime-and-middleware/transactions.md): What a transaction of the application can be told, what its savepoints do, and what happens to it and its connection if a commit, a rollback or a timeout goes wrong. For example: a nested transaction is always a savepoint, and never joins the outer one. When a transaction commits and rolls back is explained on Runtime and middleware.
- [Writing a middleware](runtime-and-middleware/writing-middleware.md): Which hooks a middleware has and when each runs, what it gets and may do there, what an error in it causes, which outcome it is told, how an annotation is defined, and what a condition that keeps the data of customers apart needs. For example: an error in the hook `activityFinalized` is only logged. What middleware is for is explained on Runtime and middleware.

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
