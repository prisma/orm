---
type: Subject Page
title: "Queries"
description: "The three ways to write a query with Prisma ORM, which are the ORM client, the query builder and raw SQL, what each can express, and the plan that results. For example: a query in the builder or in raw SQL is always one statement, while a call of the ORM client can run several. How a plan is run belongs to \"Runtime and middleware\"."
x-presents: [POS-46643, POS-39847]
x-belongs-to: /design/overview.md
---

# Queries

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

A query reads or changes data in the application's database. With Prisma ORM, it can be written in three ways.[^POS-52397] The *ORM client* works with the application's models and the relations between them. The *query builder* puts together a single SQL statement from tables and columns. And in *raw SQL*, the user writes the statement as text. There are three because no single interface is good for every query, and a team can write each one in the way in which it is easiest to read and review.

[^POS-52397]: **POS-52397.** Prisma ORM must offer three ways to write a query: the ORM client, the query builder and a raw query that the user writes out. *Applies to:* Every database. On SQL databases, the raw query is SQL, and on MongoDB, it is a command of MongoDB. The team chooses for each query the one in which it is easiest to read and review. *Why:* [Queries on MongoDB: Queries on MongoDB](queries/mongodb.md#queries-on-mongodb), [Queries on MongoDB: The ORM client works with models, and the query builder with one MongoDB collection](queries/mongodb.md#the-orm-client-works-with-models-and-the-query-builder-with-one-mongodb-collection)

All three work from the *contract*, the file that describes the data that the application needs ([Data contract](data-contract.md)).[^POS-71620] And with all three, a query becomes a *plan* before it runs: a value that describes exactly one statement.[^POS-23945][^POS-90169] A query in the builder or in raw SQL is one plan.[^POS-46643] A call of the ORM client runs one plan or more, as its result needs.[^POS-39847]

[^POS-71620]: **POS-71620.** The ORM client, the query builder and raw queries must all work from the application's contract. *Applies to:* Every query, on every database.
[^POS-23945]: **POS-23945.** A query must become a plan before it runs. *Applies to:* Every query on every database, from the ORM client, the query builder or a raw query, and from a way to write queries that a package adds. *Why:* [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb)
[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Applies to:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Why:* [Databases](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-46643]: **POS-46643.** A query in the query builder, or a raw query, must be exactly one plan. *Applies to:* Every query in the query builder and every raw query, on every database. Work that needs several statements is written as several plans. Only a call of the ORM client can run several. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-query-builder-and-raw-sql)
[^POS-39847]: **POS-39847.** The ORM client may run several plans for one call, and must coordinate them so that the call has its result. *Applies to:* Every call of the ORM client. A query in the query builder and a raw query are always one plan. *Why:* [The ORM client](queries/orm-client.md#the-orm-client)

This page speaks of SQL databases first, and of [MongoDB](#on-mongodb-the-orm-client-is-used-in-the-same-way-and-the-query-builder-builds-pipelines) at the end. [Runtime and middleware](runtime-and-middleware.md) explains how a plan is run.

One application serves as the example. Its users have an email and a country, and write posts. These are its models, from which the contract is made:

```prisma
model User {
  id        Int      @id @default(autoincrement())
  email     String
  country   String
  createdAt DateTime @default(now())
  posts     Post[]

  @@map("users")
}

model Post {
  id        Int      @id @default(autoincrement())
  title     String
  createdAt DateTime @default(now())
  userId    Int      @map("user_id")
  user      User     @relation(fields: [userId], references: [id])

  @@map("posts")
}
```

The models are called `User` and `Post`, and `@@map` names their tables `users` and `posts`. The team builds a page that shows the ten newest users of one country, each with their three latest posts. Later, it needs a report on how much is written in each country.

## The ORM client queries models and their relations

For each model, the client has a *collection*, such as `db.orm.public.User`: an object with the methods that read and write the records of this model.[^POS-50157] `public` is the PostgreSQL schema. A query is a chain of calls on the collection.[^POS-81114] This is the page with the newest users:

[^POS-50157]: **POS-50157.** The ORM client must offer the methods that read and write the records of a model on an object for this model, its collection. *Applies to:* Every model, on SQL databases, also a variant. On MongoDB, a variant has no collection of its own in the client and is reached through its base.
[^POS-81114]: **POS-81114.** A query in the ORM client must be written as a chain of calls on the collection of a model. *Applies to:* Every query in the ORM client, on every database. *Why:* [Queries on MongoDB](queries/mongodb.md#the-orm-client-works-with-models-and-the-query-builder-with-one-mongodb-collection)

```ts
const users = await db.orm.public.User
  .where({ country })
  .orderBy((user) => user.createdAt.desc())
  .limit(10)
  .include('posts', (posts) => posts.orderBy((post) => post.createdAt.desc()).limit(3))
  .all();
```

Each call returns a new collection and sends nothing.[^POS-89530] Only a *terminal method*, such as `all()` or `first()`, runs the query.[^POS-10490] So a part of a query can be kept, given a name and used in several others ([The ORM client](queries/orm-client.md#a-filter-that-several-queries-need-is-written-once-as-a-function)).

[^POS-89530]: **POS-89530.** A call that adds something to a query in the ORM client must return a new collection. *Applies to:* Every call that isn't a terminal method, such as `where`, `orderBy`, `limit` and `include`, on every database.
[^POS-10490]: **POS-10490.** The ORM client must send nothing to the database until a terminal method is called. *Applies to:* Every query in the ORM client, on every database. Terminal methods are those that run the query, such as `all()` and `first()`.

The query names models, fields and relations, as the user has declared them.[^POS-88367] Which tables and columns they are stored in, and how these are joined, the client reads from the contract.[^POS-88367] `include` loads related records, and can filter, sort and limit them for each user.[^POS-21656] On PostgreSQL, the whole query is one statement, in which a subquery collects the three posts of each user.

[^POS-88367]: **POS-88367.** A query in the ORM client must name models, fields and relations as the user has declared them, and the client must take the tables, columns and joins from the contract. *Applies to:* Every query in the ORM client on SQL databases. The query builder uses the names of tables and columns.
[^POS-21656]: **POS-21656.** With `include`, the user must be able to filter, sort and limit the related records for each parent record. *Applies to:* The ORM client on SQL databases, whether it loads the relation in the same statement or with a query of its own.

## The query builder writes one SQL statement from tables and columns

The report counts the posts for each country. Its rows are countries, and no model has those. So the author writes it with the builder:

```ts
const { users, posts } = db.sql.public;

const plan = users
  .innerJoin(posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
  .select('country')
  .select('postCount', (_f, fns) => fns.count())
  .groupBy('country')
  .build();

const report = await db.query(plan);
```

The builder has the vocabulary of SQL: joins, grouping, computed columns. The inner join leaves out users without a post, so a country in which nobody has written isn't in the report. The builder uses the names of tables and columns, so the author writes `users` and `user_id`, and not `User` and `userId`.[^POS-14255] TypeScript checks these names against the contract, and also that a column is compared only with a value of a fitting type.[^POS-95194][^POS-13787] `build()` returns the plan, and `db.query(plan)` runs it.[^POS-38110]

[^POS-14255]: **POS-14255.** The query builder must use the names of tables and columns, and not those of models and fields. *Applies to:* The query builder for SQL databases. The one for MongoDB names the fields as they are stored in the documents.
[^POS-95194]: **POS-95194.** TypeScript must check every name in a query against the contract. *Applies to:* Queries in the ORM client and the query builder on SQL databases. In raw SQL, a wrong name shows only when the statement runs. *Why:* [Errors](errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)
[^POS-13787]: **POS-13787.** TypeScript must allow a column to be compared only with a value of a fitting type. *Applies to:* Comparisons in the query builder for SQL databases.
[^POS-38110]: **POS-38110.** `build()` must return the plan of a query without running it, and `db.query(plan)` must run it. *Applies to:* Queries in the query builder and in raw SQL that return rows, on SQL databases.

A view, or another source that can only be read, looks like a table in a query, and can't be written to.[^POS-96901][^POS-70158] The *adapter*, the part of Prisma ORM that writes the SQL, may name a view of the database there or write out its definition.[^POS-46545] Both mean the same.[^POS-46545]

[^POS-96901]: **POS-96901.** A query must be able to read a view, or another source that can only be read, in the same way as a table. *Applies to:* Queries on SQL databases.
[^POS-70158]: **POS-70158.** Prisma ORM must offer no way to write to a view, or to another source that can only be read. *Applies to:* The ORM client and the query builder on SQL databases.
[^POS-46545]: **POS-46545.** The adapter may name a view of the database in the SQL or write out the view's definition, and both must mean the same. *Applies to:* Every query on a SQL database that reads a view.

One query in the builder is always one statement.[^POS-46643] The builder has no models, relations or includes, because what only an ORM needs would make it larger, and harder to keep the same for all databases.[^POS-78513] The ORM client is a layer of its own, and an application can do without.[^POS-35435] Both describe their statements in the same form.[^POS-79202] So whoever finds the ORM client awkward for one query writes that one with the builder, and it runs in the same way ([ADR 015](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)).

[^POS-78513]: **POS-78513.** The query builder must have no models, no relations and no includes. *Applies to:* The query builder for SQL databases. What only an ORM needs belongs to the ORM client.
[^POS-35435]: **POS-35435.** An application must be able to query without using the ORM client. *Applies to:* Every application on a SQL database, with the query builder or raw SQL. The facade contains the ORM client all the same. *Why:* [Packages and layering](packages-and-layering.md#code-belongs-to-a-domain-the-framework-a-family-the-targets-or-the-extensions)
[^POS-79202]: **POS-79202.** The ORM client and the query builder must describe their statements in the same form, the syntax tree. *Applies to:* Every statement of the two on SQL databases, so a query runs in the same way if somebody writes it with the builder instead. *Why:* [The ORM client](queries/orm-client.md#the-orm-client)

## Raw SQL is for statements that are clearest in SQL, or that the builder can't express

The report should also rank the users within their country by the number of their posts. That takes a window function, which the builder doesn't have. So the author writes the statement in SQL, with `db.raw.sql`:

```ts
const ranking = db.raw.sql`
  SELECT u.email, u.country,
    rank() OVER (PARTITION BY u.country ORDER BY count(p.id) DESC) AS "rank"
  FROM "users" u
  JOIN "posts" p ON p.user_id = u.id
  GROUP BY u.id
  HAVING count(p.id) >= ${minPosts}
`
  .returnsRow({
    email: users.columns.email,
    country: users.columns.country,
    rank: 'pg/int8@1',
  })
  .build();
```

The value `minPosts` becomes a parameter, and never a part of the SQL text.[^POS-59472] What the builder could express, but less clearly than plain SQL, belongs here, too.[^POS-96814]

[^POS-59472]: **POS-59472.** A value in a raw SQL statement must become a parameter, and never a part of the SQL text. *Applies to:* Every value that the author puts into `db.raw.sql`, or into a piece of raw SQL in a query of the builder or the ORM client. A whole query that is put in becomes a part of the statement, and its values are parameters, too.
[^POS-96814]: **POS-96814.** A user may write a statement in raw SQL not only if the query builder can't express it, but also if it is clearer in SQL. *Applies to:* Every statement on a SQL database.

Prisma ORM doesn't parse this text.[^POS-47896] A parser would have to know the SQL of every database, and would fail on exactly the unusual statements for which people need raw SQL. So Prisma ORM knows less about such a query, and relies on what its author declares. `returnsRow` names each column that comes back, and its type.[^POS-23014] `email` has the type that the column has in the contract. The contract has no column for the rank, so here the author names a *codec*, which converts one type of value between the database and the application.[^POS-59202] `pg/int8@1` reads PostgreSQL's `bigint` as a `bigint` of JavaScript. If the result lacks a declared column, that is an error.[^POS-74657] A statement that returns no rows ends with `affectedCount()`, and gives the number of changed rows.[^POS-23014]

[^POS-47896]: **POS-47896.** Prisma ORM must not parse the text of raw SQL. *Applies to:* Every raw statement on SQL databases. What Prisma ORM knows about its result is what the author has declared. *Why:* [Plans, and new ways to write a query](queries/plans.md#typedsql-is-the-design-of-a-tool-that-would-turn-sql-files-into-plans), [Runtime and middleware](runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-23014]: **POS-23014.** The author of a raw SQL statement must declare what it returns: with `returnsRow` the columns, or with `affectedCount` that only the number of changed rows is wanted. *Applies to:* Every raw statement with `db.raw.sql`. It isn't finished before. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-author-of-raw-sql-declares-which-columns-come-back)
[^POS-59202]: **POS-59202.** The author of a raw SQL statement must declare a returned column of a table with the table's column, and a computed one with the codec that reads it. *Applies to:* Every column in `returnsRow`. A column of a table brings its type and whether it can be `NULL`. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-author-of-raw-sql-declares-which-columns-come-back)
[^POS-74657]: **POS-74657.** If the result of a raw SQL statement lacks a declared column, Prisma ORM must report an error. *Applies to:* Every raw statement with `returnsRow`. A column that comes back without being declared is no error. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-author-of-raw-sql-declares-which-columns-come-back)

Raw SQL and the builder can be mixed, so that only the part that needs SQL is written in it. A query from the builder can be put into a raw statement, and a piece of SQL into a query of the builder ([The query builder and raw SQL](queries/query-builder-and-raw-sql.md), [ADR 247](../../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)).[^POS-17009][^POS-25803]

[^POS-17009]: **POS-17009.** A raw SQL statement may contain a whole query, from the query builder or in raw SQL. *Applies to:* Every query that returns rows, on SQL databases. An `UPDATE`, for example, can be put in only if it has a `RETURNING`. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#a-piece-of-sql-can-stand-in-a-query-of-the-builder-and-a-query-of-the-builder-in-raw-sql)
[^POS-25803]: **POS-25803.** A query in the query builder may contain a piece of raw SQL, whose author says which type it returns. *Applies to:* The query builder for SQL databases. The piece is then used like any other expression. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#a-piece-of-sql-can-stand-in-a-query-of-the-builder-and-a-query-of-the-builder-in-raw-sql)

## A plan describes exactly one statement, and can be read before it runs

A plan describes the statement, and also has its parameters and the hash of the contract for which it was built.[^POS-88755] The adapter writes the SQL text from it, as the application's database wants it.[^POS-25954] What the statement does, and that it is only one, is fixed by the plan ([Databases](databases.md), [ADR 016](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)).[^POS-83517] Here is a plan for the users of a country, the newest first and without their posts:

[^POS-88755]: **POS-88755.** A plan must name the contract for which it was built, by its hash. *Applies to:* Every plan on every database, whatever builds it. *Why:* [Data contract](data-contract.md#hashes-identify-a-contract-and-db-verify-compares-the-databases-schema-with-it), [Plans, and new ways to write a query: A query plan says what a query means, and an execution plan has the SQL text](queries/plans.md#a-query-plan-says-what-a-query-means-and-an-execution-plan-has-the-sql-text), [Plans, and new ways to write a query: SQL and MongoDB each have their own kind of plan](queries/plans.md#sql-and-mongodb-each-have-their-own-kind-of-plan), [Plans, and new ways to write a query: A new way to write queries is free in its form, but its plans follow the rules of all plans](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Applies to:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Why:* [Command line](command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves), [Databases](databases.md), [Databases: A database target consists of a target descriptor, an adapter and a driver](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [The ORM client](queries/orm-client.md#the-orm-client), [Plans, and new ways to write a query](queries/plans.md), [Plans, and new ways to write a query: A new way to write queries is free in its form, but its plans follow the rules of all plans](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-83517]: **POS-83517.** The adapter must neither change what the statement in a plan does nor make several statements of it. *Applies to:* Every plan on every database. *Why:* [Databases](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Target descriptor, adapter and driver in detail](databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract)

```ts
const plan = db.sql.public.users
  .select('id', 'email')
  .where((f, fns) => fns.eq(f.country, country))
  .orderBy('createdAt', { direction: 'desc' })
  .build();

console.log(db.toSql(plan));
```

`db.toSql` has the adapter write the SQL without running it.[^POS-66981] The value of `country` stands beside it, as a parameter:[^POS-66981]

[^POS-66981]: **POS-66981.** A user must be able to see the SQL text of a plan, with the values of its parameters beside it, without running the plan. *Applies to:* Plans on SQL databases, with `db.toSql(plan)`.

```sql
SELECT "id" AS "id", "email" AS "email" FROM "public"."users"
WHERE "users"."country" = $1 ORDER BY "createdAt" DESC
```

Building a plan sends nothing, so a test can look at one without a database.[^POS-99491] And a plan never changes: whoever wants another query makes a new plan.[^POS-90397] Otherwise nobody could rely on what they had read in one, or on a hash of it ([ADR 002](../../architecture%20docs/adrs/ADR%20002%20-%20Plans%20are%20Immutable.md)).

[^POS-99491]: **POS-99491.** Building a plan must send nothing to the database. *Applies to:* Every plan on every database, whatever builds it. A test can look at a plan without a database. *Why:* [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-90397]: **POS-90397.** A plan must never change once it is built. *Applies to:* Every plan on every database, also in a runtime that somebody else has written. Whoever wants another query makes a new plan. *Why:* [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans), [Runtime and middleware](runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)

A plan has nothing behind its statement: no second query that loads the rest, and no filtering, sorting or paging in the application after too many rows were read.[^POS-52130] So whoever reads a plan knows what it will do to the database, as long as no middleware replaces it.[^POS-52130] And if it fails, it is clear which statement failed. Work that needs several statements is written as several plans, in one transaction if they belong together ([ADR 003](../../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)).[^POS-12617]

[^POS-52130]: **POS-52130.** Running a plan must bring no second query and no filtering, sorting or paging in the application. *Applies to:* Every plan. The exception is a middleware that replaces the plan with another one. A call of the ORM client can run several plans and put their results together.
[^POS-12617]: **POS-12617.** Work that needs several statements must be written as several plans, in one transaction if they belong together. *Applies to:* Work that the user writes in the query builder or in raw SQL, on SQL databases. The ORM client coordinates the statements of its calls itself.

## One call of the ORM client can run several plans

The ORM client promises the result of a call, and coordinates the statements that this takes, while a query in the builder is always one statement.[^POS-46643][^POS-39847] For the page with the newest users, the client needs only one. But somebody can also sign up and write a first post on the same form. One call then stores both, and `include` asks for the new user together with the posts:

```ts
const user = await db.orm.public.User.include('posts').create({
  email,
  country,
  posts: (posts) => posts.create({ title }),
});
```

A statement that writes to `users` can't return rows of `posts`. So the client first writes, and then reads the user with the posts. It runs all of this in one transaction, so either everything is stored or nothing.[^POS-91882] Where the database can do everything in one statement, the client prefers that.[^POS-38730] When it reads related records, it loads them together with their parents if the contract lists the [capabilities](#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it) for this, and otherwise with a query for each relation.[^POS-64745][^POS-85905]

[^POS-91882]: **POS-91882.** The ORM client must run all statements of one write in one transaction, together with the reads for its result. *Applies to:* Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left. *Why:* [Databases](databases.md#the-driver-manages-connections-and-transactions), [The ORM client](queries/orm-client.md#a-write-that-takes-several-statements-runs-in-one-transaction), [Runtime and middleware](runtime-and-middleware.md#a-transaction-commits-when-the-function-passed-to-it-has-finished-and-rolls-back-when-the-function-throws)
[^POS-38730]: **POS-38730.** The ORM client must prefer one statement for everything that a call asks for, where the database can do that. *Applies to:* Every read and write of the ORM client on SQL databases.
[^POS-64745]: **POS-64745.** The ORM client must load related records in the same statement as their parents if the contract lists the capabilities `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. *Applies to:* Every read with `include` on SQL databases. A subquery for each relation collects the related rows as JSON. If the contract lacks one of the three, there is one query for each relation. *Why:* [The ORM client](queries/orm-client.md#a-read-is-one-statement-wherever-the-database-can-load-related-records-in-it)
[^POS-85905]: **POS-85905.** If the ORM client can't load related records in the same statement, it must load each relation with a query of its own, for all parents together. *Applies to:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement. If there are very many parents, a relation takes several statements. A prepared read with `include` is refused instead, because it is one statement. *Why:* [The contents of contract.json](data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it), [The ORM client](queries/orm-client.md#a-read-is-one-statement-wherever-the-database-can-load-related-records-in-it)

How the client goes about a call follows from the call and the contract alone, and it tries nothing out in the database.[^POS-16049] Each statement is a plan of its own, and middleware sees them all.[^POS-37071] Which statements a read and a write send is explained on [The ORM client](queries/orm-client.md) ([ADR 164](../../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)).

[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Applies to:* Every read and write of the ORM client on SQL databases. *Why:* [Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [The ORM client](queries/orm-client.md#a-read-is-one-statement-wherever-the-database-can-load-related-records-in-it)
[^POS-37071]: **POS-37071.** Each statement that the ORM client sends must be a plan of its own, so that middleware sees every one. *Applies to:* Every call of the ORM client, also one that takes several statements.

The client doesn't combine what the user has written apart.[^POS-84220] Ten separate lookups are ten queries, even if they start at the same moment ([ADR 304](../../architecture%20docs/adrs/ADR%20304%20-%20Prisma%208%20has%20no%20automatic%20batching.md)).[^POS-84220]

[^POS-84220]: **POS-84220.** The ORM client must not combine calls that the user has written separately into one query. *Applies to:* Every call of the ORM client, also if several start at the same moment, as with `findUnique` in Prisma 7. *Why:* [The ORM client](queries/orm-client.md#prisma-8-deliberately-leaves-out-some-query-features-of-prisma-7)

## Every plan passes the same check and the same middleware

Two things are the same for every plan, whether it comes from the ORM client, the builder or raw SQL. The runtime compares the hash in the plan with the application's contract, and doesn't run a plan that was built for another one.[^POS-11784] And each plan passes through the application's *middleware*, which can log queries, answer them from a cache, or stop them.[^POS-91269] If raw SQL went past these two, it would be a loophole. A middleware that reports slow queries thus also sees the ranking in raw SQL.

[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Applies to:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Why:* [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Applies to:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Why:* [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans), [Runtime and middleware](runtime-and-middleware.md#an-application-adds-middleware-for-what-the-runtime-doesnt-do-itself-such-as-logging-and-caching)

Middleware can also rewrite a query, for example add a condition that keeps the data of customers apart.[^POS-92282] But it can't rewrite SQL that the user has written as text, because Prisma ORM doesn't parse it.[^POS-47896][^POS-92282] Whoever needs such a condition for every query needs a safeguard in the database as well, such as row-level security ([Runtime and middleware](runtime-and-middleware.md)).[^POS-79508]

[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Applies to:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Why:* [Plans, and new ways to write a query](queries/plans.md#a-query-plan-says-what-a-query-means-and-an-execution-plan-has-the-sql-text), [Runtime and middleware: The runtime takes each plan through the same steps, and sends at most one statement for it](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it), [Runtime and middleware: The same code runs the queries for every database, so one middleware can serve them all](runtime-and-middleware.md#the-same-code-runs-the-queries-for-every-database-so-one-middleware-can-serve-them-all), [Writing a middleware](runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)
[^POS-79508]: **POS-79508.** An application that needs a condition for every query, such as one that keeps the data of customers apart, needs a safeguard in the database as well as middleware. *Applies to:* Every application on a SQL database, because middleware can't rewrite raw SQL. An example of such a safeguard is row-level security. *Why:* [Runtime and middleware](runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)

The rows come back in the same way, too: `await` gives all of them as a list, and `for await` one after the other.[^POS-94251]

[^POS-94251]: **POS-94251.** The rows of a query must come back in the same way however it is written: `await` gives all of them as a list, and `for await` one after the other. *Applies to:* Every query that can return many rows, from the ORM client, the query builder or raw SQL. `first()` gives a promise of a single record, and `groupBy(…).aggregate(…)` a promise of a list. If the ORM client loads relations with queries of their own, the rows arrive only when the last statement is finished. *Why:* [Runtime and middleware](runtime-and-middleware.md#the-application-reads-the-rows-of-a-result-one-by-one-or-all-at-once)

What differs is what is checked while a query is written. In the ORM client and the builder, TypeScript compares every name with the contract.[^POS-95194] In raw SQL, a wrong name shows only when the statement runs.[^POS-95194] And the ORM client [refuses a filter](#the-orm-client-refuses-a-filter-that-could-match-more-rows-than-its-author-meant) that lacks a value.

The ORM client and the builder don't decide for themselves how a certain database is to be treated.[^POS-35685] If each of them did, the same query could mean different things, depending on how it was written.

[^POS-35685]: **POS-35685.** The ORM client and the query builder must not decide for themselves how a certain database is to be treated. *Applies to:* Every query on every database. What builds a query doesn't have to know how a database wants its SQL. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#not-every-difference-between-databases-gets-an-adapter-method), [Plans, and new ways to write a query](queries/plans.md#a-query-plan-says-what-a-query-means-and-an-execution-plan-has-the-sql-text)

## TypeScript knows the type of a result before the query runs

In the ORM client and the builder, the type of a row follows from what the query selects, and the type of each field from the contract.[^POS-75071] In the report, a row is `{ country: string; postCount: number }`. In raw SQL, the author has declared it.[^POS-75071]

[^POS-75071]: **POS-75071.** TypeScript must know the type of a row before the query runs: which fields it has from what the query selects, and the type of each field from the contract. *Applies to:* Queries in the ORM client on every database, and in the query builder on SQL databases. In raw SQL, the author declares the type. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-query-builder-and-raw-sql)

A join can leave one side empty. If the team wants to see users without a post as well, it uses a left join. The title of a post is then `string | null`, although the column itself never contains `NULL`.[^POS-90526]

[^POS-90526]: **POS-90526.** If a join can leave a side without a row, the type of the result must let every column of this side be `null`, also one that is never `NULL` in its table. *Applies to:* Joins in the query builder for SQL databases. An inner join adds `null` to neither side, a left join to the right one, a right join to the left one, and a full join to both. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#a-join-decides-which-columns-can-be-null)

`count` returns a `number`, and so does `sum` over the usual integer columns, because that is what JavaScript developers expect.[^POS-11326] A `number` can't hold every large integer exactly. So a total that is too large for it is an error, and is never rounded.[^POS-73842] For such totals, there are `countBigInt` and `sumBigInt` ([ADR 347](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate's%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-73842][^POS-18820]

[^POS-11326]: **POS-11326.** `count`, and `sum` over integers of a fixed size, must return a `number`. *Applies to:* The query builder and the ORM client on SQL databases. A sum over a column for integers of any size is a `bigint`, and a sum over no rows is `null`. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-database-declares-what-its-aggregates-return), [Types and values](types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)
[^POS-73842]: **POS-73842.** If a total is too large for a `number` to hold exactly, the query must fail with an error, and never round it. *Applies to:* `count`, and `sum` over integers of a fixed size, in the query builder and the ORM client on SQL databases. `countBigInt` and `sumBigInt` return such totals exactly, or fail if the total is too large for the database's own type. *Why:* [Types and values](types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)
[^POS-18820]: **POS-18820.** `countBigInt` and `sumBigInt` must return an exact `bigint` or fail, `avgDecimal` must return the database's decimal mean without converting it to a `number`, and the author must choose them for each call. *Applies to:* Aggregates on SQL databases. `avgDecimal` exists only where the database has a decimal result for it, such as PostgreSQL. A mean such as 1/3 is as exact as the database computes it. There is no choice for all calls at once. *Why:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-database-declares-what-its-aggregates-return), [Types and values](types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)

## What only some databases can do is available only if the contract lists it

A feature that not every database or connection offers is a *capability*.[^POS-39994] One is `DISTINCT ON`, which keeps one row for each value of a column. What a database can do is declared by its *target*, the support for this database in Prisma ORM, and what a connection can do by the driver.[^POS-74677] The contract lists the capabilities that the application requires ([Capabilities](databases/capabilities.md)).[^POS-60726]

[^POS-39994]: **POS-39994.** A feature that not every database or connection offers must be a capability. *Applies to:* Every feature of a SQL database or its connection that Prisma ORM uses only where it exists. Operations and data types are none, and neither are the kinds of objects that a target itself adds to the contract, such as policies and extensions of PostgreSQL. Lists as columns and `@@check` do need a capability. A difference only in the words of a statement, which the adapter knows, is none either. *Why:* [Data contract: The team lists the required capabilities, and Prisma ORM adds none](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Data contract: Targets and extensions can add column types and database objects to the contract](data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [Databases: The contract lists the capabilities that the application requires, such as `RETURNING`](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Capabilities](databases/capabilities.md#capabilities)
[^POS-74677]: **POS-74677.** The target must declare which capabilities a database has, and its driver which ones a connection has. *Applies to:* Every capability. The target's part is a table of versions beside its descriptor object, which itself has no field for capabilities. *Why:* [Databases: The target descriptor supplies a database's types, migration operations and capabilities](databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities), [Databases: The contract lists the capabilities that the application requires, such as `RETURNING`](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#the-target-descriptor-declares-the-capabilities-of-a-database-and-the-driver-those-of-a-connection), [Supported platforms](supported-platforms.md#the-driver-connects-to-the-database-and-declares-the-connections-capabilities)
[^POS-60726]: **POS-60726.** The contract must list the capabilities that the application requires. *Applies to:* Every contract for a SQL database. *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#capabilities)

The ORM client and the query builder read this list, and never go by the name of the database.[^POS-72939] If a capability isn't on it, the ORM client takes another way where there is one, such as a query of its own for each relation.[^POS-50893] Otherwise the feature is refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability.[^POS-35885] If the database and the connection have the feature, the team adds the capability to the contract. If they don't, the query has to be written in another way, with what they can do ([ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

[^POS-72939]: **POS-72939.** What builds a query must go by the capabilities that the contract lists, and never by the name of the database. *Applies to:* The ORM client, the query builder and every way to write queries that a package adds, wherever databases differ. *Why:* [Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [Packages and layering](packages-and-layering.md#the-control-plane-and-the-execution-plane-never-import-from-each-other), [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-50893]: **POS-50893.** If the contract doesn't list a capability, the ORM client must do what was asked in another way, where there is one. *Applies to:* Every call of the ORM client that would use the capability, such as a query of its own for each relation. Where there is no other way, the feature is refused. *Why:* [Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call)
[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Applies to:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)

The example's list, which isn't shown above, contains what PostgreSQL 18 can do, and `db.distinctOn` is part of that. So the team can ask for the newest user of each country:

```ts
const newest = await db.orm.public.User
  .orderBy([(user) => user.country.asc(), (user) => user.createdAt.desc()])
  .distinctOn('country')
  .all();
```

## The ORM client refuses a filter that could match more rows than its author meant

If a value in a filter is `undefined`, the ORM client refuses the query: TypeScript reports it where the types show it, and otherwise the call fails before anything is sent.[^POS-86182] This refusal, like the others in this section, belongs to the ORM client. Such a value often comes from a request, and is missing because of a typo or a renamed parameter. If the client left the condition out, the query would match more rows. A read could then show the data of other customers, and a delete could empty the table. `null` means "has no value".[^POS-86182] If a filter is really optional, the author says so with `with`, and whoever reads the query sees that this condition may be missing ([ADR 351](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)).[^POS-18033]

[^POS-86182]: **POS-86182.** The ORM client must refuse a filter with a value that is `undefined`: TypeScript reports it where the types show it, and otherwise the call fails before anything is sent. *Applies to:* Every filter in the ORM client, for a read, an update or a delete. `null` is no such value and means "has no value". A value that is required has to be checked before the query. A condition that is optional is written with `with`, and on SQL databases, `optionalFilters` does this for several equality conditions. *Why:* [Errors: Programs compare an error's code, and never its text](errors.md#programs-compare-an-errors-code-and-never-its-text), [Errors: Prisma ORM catches mistakes in the editor, while emitting, and before a statement is sent](errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)
[^POS-18033]: **POS-18033.** A filter that may be missing must be written so that whoever reads the query sees it, with `with`. *Applies to:* Optional filters in the ORM client. A single one is a condition in the function that `with` runs, and on SQL databases, several at once can be written with `optionalFilters`. *Why:* [The ORM client](queries/orm-client.md#prisma-8-deliberately-leaves-out-some-query-features-of-prisma-7)

Somebody opens the page of the example without a country in the address. The query is refused, instead of showing users of all countries. The team decides that the country is optional here, and writes:

```ts
db.orm.public.User.with((users) => country !== undefined && users.where({ country }))
```

Updating or deleting needs a filter.[^POS-52560] `db.orm.public.Post.deleteAll()` doesn't compile, and a filter that turns out empty is refused before anything is sent.[^POS-52560] To change every row, the author writes `where(all())`.[^POS-52560] This `all` is imported from the ORM client and isn't the terminal method: it is a condition that every row meets. Only when a write also changes related records does `deleteAll()` without a filter mean all of them: every record that belongs to this one ([ADR 265](../../architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md)).[^POS-52560] `updateFirst` and `deleteFirst` change only the first row that the filter matches.[^POS-11800] For this, the client needs a key that tells this row from all others. On a table without one, it refuses the call, because it could change the wrong row.[^POS-74973]

[^POS-52560]: **POS-52560.** The ORM client must refuse to update or delete without a filter. *Applies to:* Every update and delete on a collection in the ORM client. On SQL databases, one without `where` doesn't compile. On every database, one whose filter turns out empty is refused before anything is sent. To change every row, the author writes `where(all())`. In a write to related records inside another write, `updateAll` and `deleteAll` without `where` mean every related record.
[^POS-11800]: **POS-11800.** `updateFirst` and `deleteFirst` must change only the row that `first()` returns, the first one that the filter matches. *Applies to:* The ORM client on SQL databases. *Why:* [The ORM client](queries/orm-client.md#a-write-to-a-single-row-needs-a-key-that-identifies-it)
[^POS-74973]: **POS-74973.** `updateFirst` and `deleteFirst` must refuse a table without a key that tells the row from all others. *Applies to:* The ORM client on SQL databases. The key is the primary key, or a unique constraint whose columns can't be `NULL`. A read with a filter needs no key, and neither does a write to all rows that a filter matches. *Why:* [The ORM client](queries/orm-client.md#a-write-to-a-single-row-needs-a-key-that-identifies-it)

## An extension can add functions, and even a new way to write queries

An *extension* is a package that adds something to Prisma ORM ([Extensions](extensions.md)). A function that it brings is used like a built-in one, in the builder and in the ORM client, and with types.[^POS-47442] If the team adds pgvector, for example, it can show similar posts beside each post, ordered by `cosineDistance`. The plan records that the function was called, so middleware can see it without reading SQL.[^POS-98287] The function exists only if the team has added the extension to the client.[^POS-68402]

[^POS-47442]: **POS-47442.** A query function that an extension registers must be used like a built-in one, in the query builder and in the ORM client, and with types. *Applies to:* Every function that an extension registers for queries on SQL databases. An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort. A function without `self` is called only through `fns`. *Why:* [Extensions](extensions.md), [Extensions: An extension can add query functions such as `cosineDistance`, and methods of the ORM client](extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-database-declares-what-its-aggregates-return)
[^POS-98287]: **POS-98287.** The plan must record which function of an extension is called with what, so that middleware sees it without reading SQL. *Applies to:* Every function that an extension brings for queries on SQL databases. It is a node of the syntax tree. *Why:* [Extensions](extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client), [Plans, and new ways to write a query](queries/plans.md#the-syntax-tree-is-the-only-place-that-says-what-a-sql-query-means)
[^POS-68402]: **POS-68402.** A function of an extension must exist in queries only if the team has added the extension to the client. *Applies to:* Every function that an extension brings for queries on SQL databases. Installing the package isn't enough. *Why:* [Extensions](extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client)

A package can even add its own way to write queries.[^POS-71491] What counts is that it produces plans which keep to the same rules ([Plans, and new ways to write a query](queries/plans.md)).[^POS-71491]

[^POS-71491]: **POS-71491.** A package may add its own way to write queries, in any form, if it produces plans that keep to the same rules as all others. *Applies to:* Every package that adds one. The rules are on "Plans, and new ways to write a query". *Why:* [Plans, and new ways to write a query](queries/plans.md#plans-and-new-ways-to-write-a-query)

## On MongoDB, the ORM client is used in the same way, and the query builder builds pipelines

With the ORM client, calls are chained as on PostgreSQL.[^POS-81114][^POS-62198] Some [take other arguments](queries/mongodb.md#the-orm-client-works-with-models-and-the-query-builder-with-one-mongodb-collection). For an update, a field has MongoDB's own operations, such as `inc` to add to a number and `push` to append to a list.[^POS-88626] Documents that are stored inside another one are read with it, and need no `include`.[^POS-29041]

[^POS-62198]: **POS-62198.** The calls of the ORM client for MongoDB must be symmetrical to those on SQL databases, and not identical. *Applies to:* The ORM client for MongoDB. Its calls are chained in the same way, and some take other arguments. *Why:* [MongoDB](databases/mongodb.md#the-orm-client-is-used-much-as-on-sql-and-adds-mongodbs-native-operations), [Queries on MongoDB](queries/mongodb.md#the-orm-client-works-with-models-and-the-query-builder-with-one-mongodb-collection)
[^POS-88626]: **POS-88626.** The ORM client must offer MongoDB's operators that change a value where it is stored, such as `inc` and `push`, on the field. *Applies to:* Updates in the ORM client on MongoDB. An update with a plain object assigns values. *Why:* [MongoDB](databases/mongodb.md#the-orm-client-is-used-much-as-on-sql-and-adds-mongodbs-native-operations), [Queries on MongoDB](queries/mongodb.md#an-update-can-add-to-a-number-or-a-list-in-the-document-itself)
[^POS-29041]: **POS-29041.** What is stored inside a document must be read with it, without an `include`. *Applies to:* Every read of the ORM client on MongoDB. A reference to another MongoDB collection is loaded with `include`. *Why:* [Queries on MongoDB](queries/mongodb.md#loading-related-documents-with-include-never-changes-which-documents-a-read-returns)

The query builder is a different one, because MongoDB has no SQL. It puts together the stages of an *aggregation pipeline*, MongoDB's form of a complex query, and also the writes to one MongoDB collection.[^POS-19022] It is called `db.query`, which on SQL databases is the function that runs a plan. This counts the users of each country:

[^POS-19022]: **POS-19022.** The query builder for MongoDB must write one command, which starts from one MongoDB collection: a read, a write, or both at once. *Applies to:* Every query in the query builder for MongoDB, which is called `db.query`. A read is an aggregation pipeline. A read can take in documents from other collections, as the stage `lookup` does, or store its result in one, as `merge` and `out` do. *Why:* [Queries on MongoDB](queries/mongodb.md#the-orm-client-works-with-models-and-the-query-builder-with-one-mongodb-collection)

```ts
import { acc } from '@prisma/orm-mongo/query-builder';

const plan = db.query
  .from('users')
  .group((f) => ({ _id: f.country, userCount: acc.count() }))
  .build();
```

A plan describes one MongoDB command here, instead of one SQL statement ([Queries on MongoDB](queries/mongodb.md)).[^POS-90169]

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Queries on MongoDB](queries/mongodb.md): What is particular to queries on MongoDB, in the ORM client and in the query builder: how documents are read, how related ones are included, and what an update can say. For example: every read is an aggregation pipeline, also a simple one. What MongoDB means for the contract and for migrations belongs to "MongoDB" under "Databases".
- [The ORM client](queries/orm-client.md): How a call of the ORM client becomes statements, what identifies the row that a write changes, how parts of a query are shared, and which features of Prisma 7 the client leaves out, and why. For example: an include never multiplies the rows of a result. The query builder and raw SQL have a page of their own.
- [Plans, and new ways to write a query](queries/plans.md): What a plan consists of, how functions and names get into it, and what a package has to keep to that adds its own way to write queries, or its own runtime. For example: what builds a plan leaves the SQL text to the adapter. For authors of extensions. How a plan is run belongs to "Runtime and middleware".
- [The query builder and raw SQL](queries/query-builder-and-raw-sql.md): What the rows of a query in the SQL query builder look like, how rows are locked, and how raw SQL declares its result and is combined with the builder. For example: a nested selection comes back as flat rows, and a column that raw SQL returns without declaring it is dropped. The reasons for having both are on "Queries".

**ADR**

- [ADR 002: Plans are Immutable](../../architecture%20docs/adrs/ADR%20002%20-%20Plans%20are%20Immutable.md)
- [ADR 003: One Query → One Statement](../../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)
- [ADR 011: Unified Plan model across lanes](../../architecture%20docs/adrs/ADR%20011%20-%20Unified%20Plan%20Model.md)
- [ADR 012: Raw SQL escape hatch with required annotations](../../architecture%20docs/adrs/ADR%20012%20-%20Raw%20SQL%20Escape%20Hatch.md)
- [ADR 013: Lane-agnostic Plan identity and hashing](../../architecture%20docs/adrs/ADR%20013%20-%20Lane%20Agnostic%20Plan%20Identity.md)
- [ADR 015: ORM as an optional extension over the SQL query builder](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)
- [ADR 018: Plan Annotations Schema and Validation](../../architecture%20docs/adrs/ADR%20018%20-%20Plan%20Annotations%20Schema.md)
- [ADR 019: TypedSQL as a Separate CLI that Emits Plan Factories](../../architecture%20docs/adrs/ADR%20019%20-%20TypedSQL%20as%20Separate%20CLI.md)
- [ADR 020: Result Typing and Projection Inference Rules](../../architecture%20docs/adrs/ADR%20020%20-%20Result%20Typing%20Rules.md)
- [ADR 034: Raw Plan factory manifest](../../architecture%20docs/adrs/ADR%20034%20-%20Raw%20Plan%20factory%20manifest.md)
- [ADR 164: Repository Layer](../../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)
- [ADR 165: ORM WhereArg literal normalization](../../architecture%20docs/adrs/ADR%20165%20-%20ORM%20WhereArg%20literal%20normalization.md)
- [ADR 175: Shared ORM Collection interface](../../architecture%20docs/adrs/ADR%20175%20-%20Shared%20ORM%20Collection%20interface.md)
- [ADR 180: Dot-path field accessor](../../architecture%20docs/adrs/ADR%20180%20-%20Dot-path%20field%20accessor.md)
- [ADR 183: Aggregation pipeline only, never `find()` API](../../architecture%20docs/adrs/ADR%20183%20-%20Aggregation%20pipeline%20only%2C%20never%20find%20API.md)
- [ADR 201: State-machine pattern for typed DSL builders](../../architecture%20docs/adrs/ADR%20201%20-%20State-machine%20pattern%20for%20typed%20DSL%20builders.md)
- [ADR 203: Trait-targeted operation arguments](../../architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md)
- [ADR 205: Execution metadata lives on AST](../../architecture%20docs/adrs/ADR%20205%20-%20Execution%20metadata%20lives%20on%20AST.md)
- [ADR 206: Operations as TypeScript functions](../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)
- [ADR 209: Mongo result-shape as a structural plan field](../../architecture%20docs/adrs/ADR%20209%20-%20Mongo%20result-shape%20as%20a%20structural%20plan%20field.md)
- [ADR 238: Always-qualified builder surface with per-facade default-namespace projection](../../architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)
- [ADR 247: Whole-query raw SQL is the fragment mechanism at statement position](../../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)
- [ADR 255: Relation ordering lowers to correlated subqueries](../../architecture%20docs/adrs/ADR%20255%20-%20Relation%20ordering%20lowers%20to%20correlated%20subqueries.md)
- [ADR 259: Query fragments are functions](../../architecture%20docs/adrs/ADR%20259%20-%20Query%20fragments%20are%20functions.md)
- [ADR 261: Row locks are a select clause named after the SQL, with one capability per strength or option](../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL%2C%20with%20one%20capability%20per%20strength%20or%20option.md)
- [ADR 265: A collection keeps its class through the chain](../../architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md)
- [ADR 270: ORM queries use the query builder's functions and a model's indexes](../../architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder%27s%20functions%20and%20a%20model%27s%20indexes.md)
- [ADR 296: Prisma 8 has no `relationLoadStrategy`](../../architecture%20docs/adrs/ADR%20296%20-%20Prisma%208%20has%20no%20relationLoadStrategy.md)
- [ADR 298: Prisma 8 has no fluent relation API](../../architecture%20docs/adrs/ADR%20298%20-%20Prisma%208%20has%20no%20fluent%20relation%20API.md)
- [ADR 299: Prisma 8 has no `Prisma.skip`](../../architecture%20docs/adrs/ADR%20299%20-%20Prisma%208%20has%20no%20Prisma.skip.md)
- [ADR 300: Prisma 8 has no `omit` under that name](../../architecture%20docs/adrs/ADR%20300%20-%20Prisma%208%20has%20no%20omit%20under%20that%20name.md)
- [ADR 302: Prisma 8 does not split large `IN` lists](../../architecture%20docs/adrs/ADR%20302%20-%20Prisma%208%20does%20not%20split%20large%20IN%20lists.md)
- [ADR 304: Prisma 8 has no automatic batching](../../architecture%20docs/adrs/ADR%20304%20-%20Prisma%208%20has%20no%20automatic%20batching.md)
- [ADR 347: An aggregate's result type is contributed per operation and input](../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate%27s%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)
- [ADR 351: A filter value that is `undefined` is refused](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)
- [ADR 353: A variant model's collection is its base narrowed to the variant](../../architecture%20docs/adrs/ADR%20353%20-%20A%20variant%20model%27s%20collection%20is%20its%20base%20narrowed%20to%20the%20variant.md)
- [ADR 359: The MongoDB ORM does not retry an upsert after a duplicate key](../../architecture%20docs/adrs/ADR%20359%20-%20The%20MongoDB%20ORM%20does%20not%20retry%20an%20upsert%20after%20a%20duplicate%20key.md)

**Design Doc**

- [Query Lanes](../../architecture%20docs/subsystems/3.%20Query%20Lanes.md): Decides what a query lane may do: it builds plans, runs nothing, and leaves differences between databases to the adapter. Also decides which query methods need a capability, and what a new lane has to keep to. Explains the SQL query builder, raw SQL, the ORM client and how a plan is run. Many examples show an API that no longer exists.

**Pages of other subjects that concern this one**

- [ADR 113: Extension function & operator registry](../../architecture%20docs/adrs/ADR%20113%20-%20Extension%20function%20%26%20operator%20registry.md) (Extensions): Extensions contribute database functions and operators to a registry, with their types and the SQL that they produce, so the core contains none of them. Queries call them by a bare name, on a field or as `fns.<name>`. A function exists only if its pack is loaded. Two packs can use one name for different codecs, but not for the same one, and never the name of a built-in function (ADR 342).
- [ADR 173: Polymorphism via discriminator and variants](../../architecture%20docs/adrs/ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md) (Data contract): A base model names the field that tells its variants apart, and lists them by its values. Each variant names its base and only the fields that it adds. No label says how variants are stored: this follows from whether they share the base's table. On SQL, a unique constraint or index on a variant that shares the table is refused unless it states a condition, and MongoDB adds the condition itself.
- [ADR 202: Codec trait system](../../architecture%20docs/adrs/ADR%20202%20-%20Codec%20trait%20system.md) (Types and values): A codec declares what its values can do with five fixed traits: `equality`, `order`, `boolean`, `numeric` and `textual`. Queries offer an operator only on a column whose codec has the trait, in the types and at runtime, and not by lists of codec IDs or database types. Without traits, only operations registered for it are available. An application can't add traits to a codec that it didn't write.
- [ADR 210: Prepared Statements: Author Surface and Driver SPI](../../architecture%20docs/adrs/ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md) (Runtime and middleware): `db.prepare(declaration, callback)` compiles a query once, for SQL and ORM reads. Each run names its runtime, connection or transaction. There is no shared cache and no `dispose`. If the server lost it, the driver prepares it again once, unless its transaction is already ending or the statement may have committed something. `preparedStatements: false` turns off reuse on the server, such as behind a pooler. On PostgreSQL, a parameter can hold a list. ORM writes can't be prepared.
- [ADR 212: AST-bound codec resolution](../../architecture%20docs/adrs/ADR%20212%20-%20AST-bound%20codec%20resolution.md) (Types and values): A query names the codec of each parameter and each result itself, with the codec's ID and parameters, when it is built. The runtime takes the codec from there, and never works it out from table and column names. So joins of a table with itself, and vectors of different lengths, need no special cases. In raw SQL, the adapter infers codecs (ADR 247). References to codecs never appear in `ops.json`.
- [ADR 214: Extension operator surface: namespaced replacement operators and the predicate/helper split](../../architecture%20docs/adrs/ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md) (Extensions): If a built-in operator such as `eq` would give wrong results on an extension's data type, the type doesn't declare the trait that offers it, and the extension ships its own operator under a prefixed name, such as `cipherstashEq`. An extension can't replace a built-in name. Conditions are methods on a field, and this record makes sort orders and other expressions separate functions.
- [ADR 226: Cross-contract foreign-key references](../../architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md) (Extensions): An application can declare a foreign key to a table that an extension owns, such as `supabase:auth.AuthUser`, in the same way as to its own. The database then enforces it. The ORM can't follow such a relation: this is a type error, and refused at run time. An extension can never refer to the application's models, and extensions can't depend on each other in a circle.
- [ADR 250: Models and views are emitted from the contract](../../architecture%20docs/adrs/ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md) (Data contract): `contract.d.ts` exports a type for each model, with every field and relation, as `Models.public_User` and `typeof models.public.User`. A query returns a view of it: `Scalars<User>` by default, `Shape<User, …>` for a selection, `ResultType` for any query. The contract states for each relation to one record whether it can be null. There are no types for single queries, such as `GetPayload`.
- [ADR 267: A table may hold columns its model does not map](../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md) (Data contract): A table can have columns that no field maps, and a table can have no model at all. Migrations create and check them like any others, but the ORM never returns, writes or accepts them, not even from untyped code. `@ignore` and `@@ignore` in a Prisma 7 schema are read this way. A junction table that a relation goes through is a model.
- [ADR 272: Packages contribute collection methods computed from a model](../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md) (Extensions): A package can add methods to the ORM client's collections, worked out from each model, such as a search for each full-text index. They stand under `using`: `db.orm.public.Post.using.post_search(q)`. The package chooses the names, and the same name from two packages is an error. It may only use contract data that it introduces or that every contract of its target has. Only for SQL databases.
- [ADR 293: Validations, soft delete and lifecycle hooks are not in the core](../../architecture%20docs/adrs/ADR%20293%20-%20Validations%2C%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md) (Runtime and middleware): The core never gets validation rules on models, soft delete or hooks such as `beforeSave`, because an extension or the application can provide them. Validate in the application, for example with arktype. For soft delete, use a nullable `deletedAt` column and a scope that hides deleted rows. Instead of hooks, use middleware on the lifecycle events.
- [ADR 326: A nested transaction is a savepoint](../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md) (Runtime and middleware): `tx.transaction(cb)` runs its callback in a savepoint, on every SQL database and to any depth. It never joins the outer transaction, and takes no isolation level or timeout. It starts once the statements sent on the outer transaction before have been answered or have failed. While a savepoint is open, other work on the outer transaction is refused. An ORM write of several statements inside a transaction gets a savepoint too, so it is applied completely or not at all.
- [ADR 335: A contract lists the capabilities it requires](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) (Data contract): The author of a SQL contract lists every capability it requires, from lists such as `postgres17` and `postgresDriver`. Nothing is added, and there is no default. `db sign` and the migration commands refuse a database that lacks one. The client checks only its connection, and warns. A feature whose capability isn't listed is unavailable. A published list doesn't change within a major version.
- [ADR 338: Names Prisma puts in a database or a query begin with `prisma`](../../architecture%20docs/adrs/ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md) (Migrations): What Prisma stores for itself in a user's database is in the schema `prisma` on PostgreSQL, and is named `prisma_<what it is>` elsewhere. If a user's object is in the way, the command stops and changes nothing. Names of locks are exempt. Aliases in generated queries are meant to follow the rule. Prisma 8 leaves the table `_prisma_migrations` of Prisma 7 alone.
- [ADR 342: A name we add never hides or breaks a name a user or an extension chose](../../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md) (Versions and support): `db` holds only our names, and `db.orm`, `db.sql` and `db.enums` only those of the contract. Where names are shared, the one already written wins over one we add after 8.0. Two packages may use one operation name for different codecs, but not for the same one. Extensions can't take the names that 8.0 has. If a target later adds an extension's name on the same codec, the client refuses to start.

**Pages that aren't binding**

- [Mongo pipeline builder](../../reference/Mongo%20Pipeline%20Builder.md): How to read, aggregate, join and write on MongoDB with the typed query builder: its stages, which terminal is allowed after which stage, where values are encoded by codecs and where not, what the types guarantee, how to send raw stages and commands, and its limitations.
- [Aggregate descriptor guide](../../reference/aggregate-descriptor-guide.md): How does a database package or an extension add an aggregate, such as `median`, to the query builder and the ORM client? It explains what to declare: name, accepted inputs, result type, the value for no rows, and the SQL. It also has tables of what PostgreSQL's and SQLite's own aggregates return.
- [Naming model and result types](../../reference/model-and-result-types.md): How does a user name the type of a model, of a row, or of a query's result in TypeScript? It explains `Models`, `Scalars`, `Shape` and `ResultType`, the types of what is passed in, such as `CreateInput`, and what replaces the types of Prisma 7, such as `UserGetPayload`.
- [Query Patterns](../../reference/query-patterns.md): How to write common queries: one `db.ts` for the client, tables and models by namespace, the row type of a query with `ResultType`, joins, writes that return rows, prepared statements with list parameters, and locking rows that are read and then written, for example in a work queue.

<!-- recall:end -->
