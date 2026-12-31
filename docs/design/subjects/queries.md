---
type: Subject Page
title: "Queries"
description: "The three ways to write a query with Prisma ORM, which are the ORM client, the query builder and raw SQL, what each leaves to you, how a part of one query can be written in another way, and the plan in which all of them end. For example: a query in the builder or in raw SQL is always one statement, while a call of the ORM client can run several. How a plan is run belongs to \"Runtime and middleware\"."
x-presents: [POS-46643, POS-39847]
x-belongs-to: /design/overview.md
---

# Queries

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

A query reads or changes data in your application's database, and Prisma ORM has three ways to write one.[^POS-52397] The *ORM client* works with your models and the relations between them. The *query builder* puts together a single SQL statement from tables and columns. In *raw SQL*, you write the statement as text.

[^POS-52397]: **POS-52397.** Prisma ORM must offer three ways to write a query: the ORM client, the query builder and a raw query that the user writes out. *Scope:* Every database. On SQL databases, the raw query is SQL, and on MongoDB, it is a command of MongoDB. The team chooses for each query the one in which it is easiest to read and review. *Explained in:* [Adding a family of databases](databases/adding-a-family.md#open-questions-the-order-of-the-work-tests-queries-and-packages), [Queries on MongoDB: Queries on MongoDB](queries/mongodb.md#queries-on-mongodb), [Queries on MongoDB: The query builder writes one command for MongoDB](queries/mongodb.md#the-query-builder-writes-one-command-for-mongodb), [The ORM client](queries/orm-client.md#a-condition-can-use-the-functions-of-the-query-builder)

You can choose anew for each query, because all three end in the same thing: a *plan*, which describes exactly one statement.[^POS-23945][^POS-90169] A query in the builder or in raw SQL is one plan, and a call of the ORM client runs one or more.[^POS-46643][^POS-39847] No single way is good for every query, so you take the one in which this query is easiest to write, read and review. The ORM client suits the records of your models, the query builder rows that belong to no model, and raw SQL what is clearest in SQL. All three work from your application's *[contract](data-contract.md)*, and Prisma ORM does the same with each plan.[^POS-71620] With raw SQL, it can do less. For example, *middleware*, which is code that Prisma ORM calls for every plan, can stop such a statement, but can't rewrite it.[^POS-92282]

[^POS-23945]: **POS-23945.** A query must become a plan before it runs. *Scope:* Every query on every database, from the ORM client, the query builder or a raw query, and from a way to write queries that a package adds. *Explained in:* [Purpose](../purpose.md#project-intent), [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb)
[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Scope:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Explained in:* [Glossary](../glossary.md#plan), [Principles](../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Purpose](../purpose.md#who-it-is-for), [Databases: A target consists of a descriptor, an adapter and a driver](databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb), [Plans, and new ways to write a query](queries/plans.md#plans-and-new-ways-to-write-a-query), [Runtime and middleware: Runtime and middleware](runtime-and-middleware.md#runtime-and-middleware), [Runtime and middleware: The runtime takes every plan through the same steps](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^POS-46643]: **POS-46643.** A query in the query builder, or a raw query, must be exactly one plan. *Scope:* Every query in the query builder and every raw query, on every database. Work that needs several statements is written as several plans. Only a call of the ORM client can run several. *Explained in:* [Glossary](../glossary.md#query-builder), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-query-builder-and-raw-sql)
[^POS-39847]: **POS-39847.** The ORM client may run several plans for one call, and must coordinate them so that the call has its result. *Scope:* Every call of the ORM client. A query in the query builder and a raw query are always one plan. *Explained in:* [Glossary](../glossary.md#orm-client), [The ORM client: The ORM client](queries/orm-client.md#the-orm-client), [The ORM client: Middleware sees each statement of a call as a plan](queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan)
[^POS-71620]: **POS-71620.** The ORM client, the query builder and raw queries must all work from the application's contract. *Scope:* Every query, on every database.
[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Scope:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Explained in:* [Glossary](../glossary.md#interceptor), [Principles](../principles.md#high-level-abstractions-must-have-escape-hatches), [Plans, and new ways to write a query](queries/plans.md#the-runtime-turns-a-query-plan-into-an-execution-plan), [Runtime and middleware: The runtime takes every plan through the same steps](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: You add middleware to check, log or cache your queries](runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Runtime and middleware: Middleware can stop, rewrite or answer a query](runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Writing a middleware: Some hooks observe, and others change or answer a statement](runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement), [Writing a middleware: To refuse a statement, use `beforeEncode`, and to log it, `activityEnded`](runtime-and-middleware/writing-middleware.md#to-refuse-a-statement-use-beforeencode-and-to-log-it-activityended)

You can see what a query will send before it is sent, unless middleware replaces it. With the builder and raw SQL, your code gets the plan first.[^POS-38110] The ORM client makes a plan for each of its statements while a call runs, so you see them with middleware, which is called before a statement is sent and after it has ended.[^POS-37071] For a read that takes a single statement, you can also get the ORM client's plan beforehand, [as shown below](#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand). It is the same principle as with migrations, which are written down before they run ([Migrations](migrations.md)).

[^POS-38110]: **POS-38110.** `build()` must return the plan of a query without running it, and `db.query(plan)` must run it. *Scope:* Queries in the query builder and in raw SQL that return rows, on SQL databases.
[^POS-37071]: **POS-37071.** Each statement that the ORM client sends must be a plan of its own, so that middleware sees every one. *Scope:* Every call of the ORM client, also one that takes several statements. *Explained in:* [Glossary](../glossary.md#plan), [The ORM client](queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan)

This page explains queries on SQL databases, and at the end what is different [on MongoDB](#mongodb-has-the-same-three-ways-to-write-a-query). [Runtime and middleware](runtime-and-middleware.md) explains how a plan is run.

The example is an application whose users have an email and a country, and write posts:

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

`@@map` names the tables `users` and `posts`, and `@map` names the column `user_id`. The application has a page that shows the ten newest users of one country, each with their three latest posts. Later, it needs reports on who writes how much, and where.

## The ORM client queries models and their relations

The ORM client has a *collection* for each model, such as `db.orm.public.User`: an object with the methods that read and write the records of this model.[^POS-50157] (`public` is the PostgreSQL schema.) A query is a chain of calls on the collection.[^POS-81114] This is the page with the newest users:

[^POS-50157]: **POS-50157.** The ORM client must offer the methods that read and write the records of a model on an object for this model, its collection. *Scope:* Every model, on SQL databases, also a variant. On MongoDB, a variant has no collection of its own in the client and is reached through its base. *Explained in:* [Glossary](../glossary.md#collection)
[^POS-81114]: **POS-81114.** A query in the ORM client must be written as a chain of calls on the collection of a model. *Scope:* Every query in the ORM client, on every database. *Explained in:* [Glossary](../glossary.md#orm-client), [Queries on MongoDB](queries/mongodb.md#the-orm-client-works-much-as-on-sql-databases)

```ts
const users = await db.orm.public.User
  .where({ country })
  .orderBy((user) => user.createdAt.desc())
  .limit(10)
  .include('posts', (posts) => posts.orderBy((post) => post.createdAt.desc()).limit(3))
  .all();
```

Each call returns a new collection and sends nothing.[^POS-89530] Only a *terminal method*, such as `all()` or `first()`, runs the query.[^POS-10490] So you can keep a part of a query, give it a name and use it in several others ([The ORM client](queries/orm-client.md#you-can-share-part-of-a-query-as-a-method-or-function)).

[^POS-89530]: **POS-89530.** A call that adds something to a query in the ORM client must return a new collection. *Scope:* Every call that isn't a terminal method, such as `where`, `orderBy`, `limit` and `include`, on every database. *Explained in:* [Glossary](../glossary.md#collection)
[^POS-10490]: **POS-10490.** The ORM client must send nothing to the database until a terminal method is called. *Scope:* Every query in the ORM client, on every database. Terminal methods are those that run the query, such as `all()` and `first()`. *Explained in:* [Glossary](../glossary.md#collection)

The query names models, fields and relations as you have declared them.[^POS-88367] The ORM client reads in the contract in which tables and columns they are stored, and how these are joined.[^POS-88367] `include` loads related records, and can filter, sort and limit them for each user.[^POS-21656] If the contract lists the capabilities that this takes, as it can on PostgreSQL, the whole query is one statement.[^POS-64745] Otherwise the ORM client sends a second one for the posts.[^POS-85905]

[^POS-88367]: **POS-88367.** A query in the ORM client must name models, fields and relations as the user has declared them, and the client must take the tables, columns and joins from the contract. *Scope:* Every query in the ORM client on SQL databases. The query builder uses the names of tables and columns. *Explained in:* [Principles](../principles.md#prisma-orm-must-speak-in-your-applications-terms-not-the-databases), [The ORM client](queries/orm-client.md#you-name-models-and-fields-and-the-orm-client-finds-the-tables)
[^POS-21656]: **POS-21656.** With `include`, the user must be able to filter, sort and limit the related records for each parent record. *Scope:* The ORM client on SQL databases, whether it loads the relation in the same statement or with a query of its own.
[^POS-64745]: **POS-64745.** The ORM client must load related records in the same statement as their parents if the contract lists the capabilities `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. *Scope:* Every read with `include` on SQL databases. A subquery for each relation collects the related rows as JSON. If the contract lacks one of the three, there is one query for each relation. *Explained in:* [The ORM client](queries/orm-client.md#include-loads-related-records-in-the-same-statement-if-it-can)
[^POS-85905]: **POS-85905.** If the ORM client can't load related records in the same statement, it must load each relation with a query of its own, for all parents together. *Scope:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement. If there are very many parents, a relation takes several statements. A prepared read with `include` is refused instead, because it is one statement. *Explained in:* [Databases](databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list), [The ORM client: `include` loads related records in the same statement if it can](queries/orm-client.md#include-loads-related-records-in-the-same-statement-if-it-can), [The ORM client: A read with several statements can see changes made in between](queries/orm-client.md#a-read-with-several-statements-can-see-changes-made-in-between)

The ORM client refuses a filter whose value is `undefined`.[^POS-86182] If somebody opens the page without a country in its address, they get an error, and not the users of all countries. In the ORM client, a missing value must never make a query match more rows[^POS-585516]: in a delete, the same mistake could empty the table ([ADR 351](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)). [The ORM client](queries/orm-client.md#the-orm-client-refuses-undefined-filters-and-unfiltered-updates-and-deletes) has the other calls that it refuses, such as a delete without a filter.[^POS-52560]

[^POS-86182]: **POS-86182.** The ORM client must refuse a filter with a value that is `undefined`: TypeScript reports it where the types show it, and otherwise the call fails before anything is sent. *Scope:* Every filter in the ORM client, for a read, an update or a delete. `null` is no such value and means "has no value". A value that is required has to be checked before the query. A condition that is optional is written with `with`, and on SQL databases, `optionalFilters` does this for several equality conditions. *Explained in:* [Errors: Programs compare an error's code, and never its text](errors.md#programs-compare-an-errors-code-and-never-its-text), [Errors: Prisma ORM reports a mistake as early as it can](errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can), [The ORM client](queries/orm-client.md), [The ORM client: The ORM client](queries/orm-client.md#the-orm-client), [The ORM client: The ORM client refuses `undefined` filters, and unfiltered updates and deletes](queries/orm-client.md#the-orm-client-refuses-undefined-filters-and-unfiltered-updates-and-deletes)
[^POS-585516]: **POS-585516.** In the ORM client, a missing value must never make a query match more rows. *Scope:* Both ORM clients, on SQL databases and on MongoDB, for reads, updates and deletes, and every method that is added to them. The query builder doesn't promise this (POS-564259). A read with an empty filter and a field that is left out of the data of a write are no such case: they reach no more rows than the call says (POS-227459, POS-788863). *Explained in:* [The ORM client](queries/orm-client.md#the-orm-client)
[^POS-52560]: **POS-52560.** The ORM client must refuse to update or delete without a filter. *Scope:* Every update and delete on a collection in the ORM client. On SQL databases, one without `where` doesn't compile. On every database, one whose filter turns out empty is refused before anything is sent. To change every row, the author writes `where(all())`. In a write to related records inside another write, `updateAll` and `deleteAll` without `where` mean every related record. *Explained in:* [The ORM client: The ORM client](queries/orm-client.md#the-orm-client), [The ORM client: The ORM client refuses `undefined` filters, and unfiltered updates and deletes](queries/orm-client.md#the-orm-client-refuses-undefined-filters-and-unfiltered-updates-and-deletes)

## The query builder writes one SQL statement from tables and columns

The query builder is for queries that you think of in tables and columns, with joins, grouping and computed columns. This suits a report with the number of posts in each country, because its rows are countries, and no model has those:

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

`build()` returns the plan, and `db.query(plan)` runs it.[^POS-38110] The inner join leaves out users without a post, so a country in which nobody has written isn't in the report.

If you want the number of changed rows instead of rows, for example for an `UPDATE`, you run the plan with `db.execute(plan)`.[^POS-46719] Prisma ORM passes this number on as the database reports it, because databases count differently: PostgreSQL counts every row that the statement has matched, and MongoDB only those that it has really changed.[^POS-85965]

[^POS-46719]: **POS-46719.** A plan must be run either for its rows, with `query`, or for the number of changed rows, with `execute`. *Scope:* Every plan. On SQL databases, both are functions of the client. On MongoDB, they are functions of the client's runtime, and `execute` works only for updates and deletes. *Explained in:* [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^POS-85965]: **POS-85965.** Prisma ORM must pass on the number of changed rows as the database reports it, and not turn the definitions of the databases into one. *Scope:* Every `execute`, and every method of the ORM client that returns a number of changed rows. PostgreSQL counts every row that an `UPDATE` has matched, and so do MySQL and MariaDB, because the driver sets their library to do so. MongoDB counts only those that it has really changed.

The builder uses the names of tables and columns, so you write `users` and `user_id`, and not `User` and `userId`.[^POS-14255] TypeScript checks these names against the contract, and also that a column is compared only with a value of a fitting type.[^POS-95194][^POS-13787] It offers a method that not every database supports, such as `distinctOn`, only if the contract lists the[^POS-35885] *[capability](databases/capabilities.md)* for it ([below](#one-call-of-the-orm-client-can-run-several-plans)).

[^POS-14255]: **POS-14255.** The query builder must use the names of tables and columns, and not those of models and fields. *Scope:* The query builder for SQL databases. The one for MongoDB names the fields as they are stored in the documents. *Explained in:* [Principles](../principles.md#prisma-orm-must-speak-in-your-applications-terms-not-the-databases)
[^POS-95194]: **POS-95194.** TypeScript must check every name in a query against the contract. *Scope:* Queries in the ORM client and the query builder on SQL databases. In raw SQL, a wrong name shows only when the statement runs. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract: Data contract](data-contract.md#data-contract), [Data contract: The contract lists what the database must have and your queries may use](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Errors](errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can), [Migrations](migrations.md#a-contract-lists-what-the-database-must-have), [Running a migration](migrations/running.md#db-migrate-signs-the-database-only-after-a-migration-has-succeeded), [Verifying and signing a database](migrations/verifying.md#verifying-and-signing-a-database)
[^POS-13787]: **POS-13787.** TypeScript must allow a column to be compared only with a value of a fitting type. *Scope:* Comparisons in the query builder for SQL databases.
[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Scope:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Explained in:* [Glossary](../glossary.md#capability), [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Principles: Explicit over implicit: no hidden queries, no silent fallbacks, no guesses](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [The ORM client](queries/orm-client.md#the-orm-client-chooses-its-statements-by-the-contract-not-the-database)

The builder has no models, relations or includes.[^POS-78513] They belong to the ORM client, which is a layer of its own that your application can do without ([ADR 015](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)).[^POS-35435] They would make the builder larger, and harder to keep working in the same way on every SQL database.

[^POS-78513]: **POS-78513.** The query builder must have no models, no relations and no includes. *Scope:* The query builder for SQL databases. What only an ORM needs belongs to the ORM client.
[^POS-35435]: **POS-35435.** An application must be able to query without using the ORM client. *Scope:* Every application on a SQL database, with the query builder or raw SQL. The facade contains the ORM client all the same. *Explained in:* [Principles](../principles.md#compose-dont-configure-you-add-parts-and-set-no-global-flags), [Purpose](../purpose.md#what-not-to-assume), [Packages and layering](packages-and-layering.md#each-database-has-packages-of-its-own-around-one-framework)

## Raw SQL is for statements that are clearest in SQL

With `db.raw.sql`, you write a whole statement as SQL text, also one that the query builder can't express. The builder has no `WITH`, for example, which gives a query a name so that the rest of the statement can use it.[^POS-965614] The next report is easiest to read with this. It ranks the users of each country by the number of their posts, and then keeps only the first places:

[^POS-965614]: **POS-965614.** The query builder can't express every statement of SQL. *Scope:* SQL databases. For example, it has no `WITH`. Such a statement is written in raw SQL.

```ts
const mostActive = db.raw.sql`
  WITH ranked AS (
    SELECT u.email, u.country,
      rank() OVER (PARTITION BY u.country ORDER BY count(*) DESC) AS "rank"
    FROM "users" u
    JOIN "posts" p ON p.user_id = u.id
    GROUP BY u.id
  )
  SELECT email, country, "rank" FROM ranked WHERE "rank" <= ${limit}
`
  .returnsRow({
    email: users.columns.email,
    country: users.columns.country,
    rank: 'pg/int8@1',
  })
  .build();
```

You can also write a statement in SQL that the builder could express, if it is clearer in SQL.[^POS-96814] A value that you put into the text, such as `limit`, becomes a parameter, and never a part of the SQL.[^POS-59472]

[^POS-96814]: **POS-96814.** A user may write a statement in raw SQL not only if the query builder can't express it, but also if it is clearer in SQL. *Scope:* Every statement on a SQL database. *Explained in:* [Glossary](../glossary.md#raw-sql), [Principles](../principles.md#high-level-abstractions-must-have-escape-hatches), [Extensions](extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough)
[^POS-59472]: **POS-59472.** A value in a raw SQL statement must become a parameter, and never a part of the SQL text. *Scope:* Every value that the author puts into `db.raw.sql`, or into a piece of raw SQL in a query of the builder or the ORM client. A whole query that is put in becomes a part of the statement, and its values are parameters, too.

Prisma ORM doesn't parse this text.[^POS-47896] A parser would have to know the SQL of every database, and would fail on exactly the unusual statements for which people need raw SQL. So you declare what comes back.[^POS-23014]

[^POS-47896]: **POS-47896.** Prisma ORM must not parse the text of raw SQL. *Scope:* Every raw statement on SQL databases. A parser would have to know the SQL of every database, and would fail on the unusual statements for which people need raw SQL. What Prisma ORM knows about the result is what the author has declared. *Explained in:* [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Principles: High-level abstractions must have escape hatches](../principles.md#high-level-abstractions-must-have-escape-hatches), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Plans, and new ways to write a query](queries/plans.md#typedsql-a-design-so-far-would-turn-sql-files-into-plans)
[^POS-23014]: **POS-23014.** The author of a raw SQL statement must declare what it returns: with `returnsRow` the columns, or with `affectedCount` that only the number of changed rows is wanted. *Scope:* Every raw statement with `db.raw.sql`. It isn't finished before. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#in-raw-sql-you-declare-which-columns-come-back)

`returnsRow` names each column of the result, and its type.[^POS-23014] `email` and `country` have the types that the columns have in the contract. The contract lists no column for the rank, so you name a *codec*, which converts one type of value between the database and your application.[^POS-59202] `pg/int8@1` reads PostgreSQL's `bigint` as a `bigint` of JavaScript. If the result lacks a declared column, you get an error.[^POS-74657] For a statement that returns no rows, you call `affectedCount()` instead, and run the plan with `db.execute` ([The query builder and raw SQL](queries/query-builder-and-raw-sql.md)).[^POS-23014]

[^POS-59202]: **POS-59202.** The author of a raw SQL statement must declare a returned column of a table with the table's column, and a computed one with the codec that reads it. *Scope:* Every column in `returnsRow`. A column of a table brings its type and whether it can be `NULL`. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#in-raw-sql-you-declare-which-columns-come-back)
[^POS-74657]: **POS-74657.** If the result of a raw SQL statement lacks a declared column, Prisma ORM must report an error. *Scope:* Every raw statement with `returnsRow`. A column that comes back without being declared is no error. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#in-raw-sql-you-declare-which-columns-come-back)

## For a single query, you can use the builder or SQL instead

The query builder gives you more control over the statement than the ORM client, and SQL still more, but with each step, Prisma ORM does less for you. The rest of your application stays as it is, because the ORM client and the builder describe a statement in the same form, and Prisma ORM runs the two in the same way.[^POS-79202] A convenient interface needs such *escape hatches*, or you couldn't get past what it doesn't foresee.[^PRI-759160]

[^POS-79202]: **POS-79202.** The ORM client and the query builder must describe their statements in the same form, the syntax tree. *Scope:* Every statement of the two on SQL databases, so a query runs in the same way if somebody writes it with the builder instead.
[^PRI-759160]: **PRI-759160.** **Escape hatches** No high-level abstraction in Prisma ORM is the only way to do something. *Explained in:* [Principles: Developer experience must be exceptional: code says what it means](../principles.md#developer-experience-must-be-exceptional-code-says-what-it-means), [Principles: High-level abstractions must have escape hatches](../principles.md#high-level-abstractions-must-have-escape-hatches)

| Step | What you gain | What you do yourself |
| --- | --- | --- |
| From the ORM client to the query builder | Control over the statement, and rows that belong to no model | You do without models and relations: you name tables and columns, and write the joins.[^POS-14255] If a write takes several statements, you put them into a transaction, and read back what was written.[^POS-12617] And you see to it that no value in a filter is `undefined`, and that an update or a delete has its condition. That these are refused is a promise of the ORM client only[^POS-564259] |
| From the query builder to raw SQL | Everything that your database can do | The five things below, which Prisma ORM can't do for raw SQL |

[^POS-12617]: **POS-12617.** Work that needs several statements must be written as several plans, in one transaction if they belong together. *Scope:* Work that the user writes in the query builder or in raw SQL, on SQL databases. The ORM client coordinates the statements of its calls itself. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses)
[^POS-564259]: **POS-564259.** Whoever writes a query with the query builder has to see to it that no value in a filter is `undefined`, and that an update or a delete has its condition. *Scope:* The query builder on SQL databases, and raw SQL. Only the ORM client promises to refuse these (POS-86182, POS-52560).

Prisma ORM does five things for the ORM client and the builder that it can't do for raw SQL:

- **Check names.** A wrong name in the text shows only when the statement runs.[^POS-95194]
- **Know the type of the result.** You declare it.[^POS-23014]
- **Let middleware rewrite the query.** Middleware can stop the statement, for example, but can't add a condition to it.[^POS-92282]
- **Notice which capabilities it uses,** and whether your contract lists them.[^POS-424743]
- **Generate values.** The functions in `@onCreate` and `@onUpdate` don't run[^POS-53906], so you write the value into the statement yourself, unless the database has a default ([Generated values](types-and-values/generated-values.md)).

[^POS-424743]: **POS-424743.** Whoever writes raw SQL has to see to it that the contract lists the capabilities which it uses. *Scope:* Raw SQL statements, and pieces of raw SQL in a query. Prisma ORM doesn't notice which capabilities they use, so no command and no error tells that one is missing in the contract.
[^POS-53906]: **POS-53906.** With `@onCreate`, the client must generate a missing value before it sends the row, and with `@onUpdate`, it must do the same for an update that sets at least one field. *Scope:* Writes of the ORM client on every database, and of the query builder on SQL databases. The query builder on MongoDB, raw SQL and raw commands get no generated values. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-query-builder-and-raw-sql), [Types and values](types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)

You can also write only a part of a query in another way. A condition in the ORM client can use the functions of the query builder ([The ORM client](queries/orm-client.md#a-condition-can-use-the-functions-of-the-query-builder)).[^POS-39974] A piece of SQL can be part of a query of the builder, and a query of the builder part of raw SQL.[^POS-25803][^POS-17009] If the report shows all ranks, and not only the first places, it doesn't need `WITH`. Then only the rank itself is SQL, and the builder writes the rest:

[^POS-39974]: **POS-39974.** The callbacks of `where` and `orderBy` in the ORM client must get the functions of the query builder and the indexes of the model's table as their second argument. *Scope:* The ORM client on SQL databases. *Explained in:* [The ORM client](queries/orm-client.md#a-condition-can-use-the-functions-of-the-query-builder)
[^POS-25803]: **POS-25803.** A query in the query builder may contain a piece of raw SQL, whose author says which type it returns. *Scope:* The query builder for SQL databases. The piece is then used like any other expression. *Explained in:* [Extensions](extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#you-can-combine-the-query-builder-and-raw-sql-in-one-query)
[^POS-17009]: **POS-17009.** A raw SQL statement may contain a whole query, from the query builder or in raw SQL. *Scope:* Every query that returns rows, on SQL databases. An `UPDATE`, for example, can be put in only if it has a `RETURNING`. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#you-can-combine-the-query-builder-and-raw-sql-in-one-query)

```ts
const ranking = users
  .innerJoin(posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
  .select('email', 'country')
  .select('rank', (f, fns) =>
    fns.raw`rank() OVER (PARTITION BY ${f.users.country} ORDER BY count(*) DESC)`.returns('pg/int8@1'),
  )
  .groupBy((f) => f.users.id)
  .build();
```

TypeScript checks every name in this query[^POS-95194], also `f.users.country` in the piece of SQL. Only the text around it, and the type that you give it, are left to you ([ADR 247](../../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)).[^POS-25803]

All of them end in a plan, so each query passes your middleware[^POS-91269], and one that was planned for another contract is refused.[^POS-11784]

[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Explained in:* [Glossary](../glossary.md#raw-sql), [Principles](../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Extensions](extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [The ORM client](queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan), [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query)
[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Purpose](../purpose.md#project-intent), [Data contract](data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [The ORM client](queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan), [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](runtime-and-middleware.md#runtime-and-middleware), [Extending the runtime](runtime-and-middleware/extending.md#your-own-runtime-must-check-each-plan-and-call-all-middleware)

## A plan describes exactly one statement, which you can read beforehand

A plan has the description of one statement, its parameters, and the hash of the contract for which it was planned.[^POS-88755] It says what the statement does. The *adapter*, the part of Prisma ORM that knows your database, writes the SQL text from it, and neither changes what the statement does nor makes several of it ([Databases](databases.md), [ADR 016](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)).[^POS-25954][^POS-83517] This is a plan for the users of a country, the newest first and without their posts:

[^POS-88755]: **POS-88755.** A plan must name the contract for which it was built, by its hash. *Scope:* Every plan on every database, whatever builds it. *Explained in:* [Data contract](data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Plans, and new ways to write a query: The runtime turns a query plan into an execution plan](queries/plans.md#the-runtime-turns-a-query-plan-into-an-execution-plan), [Plans, and new ways to write a query: SQL and MongoDB each have their own kind of plan](queries/plans.md#sql-and-mongodb-each-have-their-own-kind-of-plan), [Plans, and new ways to write a query: A package can add its own way to write queries](queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Scope:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Explained in:* [Glossary](../glossary.md#adapter), [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases](databases.md), [Databases: A target consists of a descriptor, an adapter and a driver](databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Databases: Differences between databases belong in the target or the family](databases.md#differences-between-databases-belong-in-the-target-or-the-family), [Structures that recur in the code](packages-and-layering/recurring-structures.md#structures-that-recur-in-the-code), [Plans, and new ways to write a query](queries/plans.md), [Plans, and new ways to write a query: A package can add its own way to write queries](queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Extending the runtime](runtime-and-middleware/extending.md#a-familys-runtime-calls-the-adapter-and-then-the-driver)
[^POS-83517]: **POS-83517.** The adapter must neither change what the statement in a plan does nor make several statements of it. *Scope:* Every plan on every database. *Explained in:* [Databases](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Adding a database](databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan)

```ts
const plan = db.sql.public.users
  .select('id', 'email')
  .where((f, fns) => fns.eq(f.country, country))
  .orderBy('createdAt', { direction: 'desc' })
  .build();

console.log(db.toSql(plan));
```

`db.toSql` shows the SQL without running it, with the value of `country` beside it as a parameter:[^POS-66981]

[^POS-66981]: **POS-66981.** A user must be able to see the SQL text of a plan, with the values of its parameters beside it, without running the plan. *Scope:* Plans on SQL databases, with `db.toSql(plan)`.

```sql
SELECT "id" AS "id", "email" AS "email" FROM "public"."users"
WHERE "users"."country" = $1 ORDER BY "createdAt" DESC
```

Building a plan sends nothing, so a test can look at one without a database.[^POS-99491] And a plan never changes: if you want another query, you make a new plan.[^POS-90397] Otherwise nobody could rely on what they had read in one ([ADR 002](../../architecture%20docs/adrs/ADR%20002%20-%20Plans%20are%20Immutable.md)).

[^POS-99491]: **POS-99491.** Building a plan must send nothing to the database. *Scope:* Every plan on every database, whatever builds it. A test can look at a plan without a database. *Explained in:* [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-90397]: **POS-90397.** A plan must never change once it is built. *Scope:* Every plan on every database, also in a runtime that somebody else has written. Whoever wants another query makes a new plan. *Explained in:* [Glossary](../glossary.md#plan), [Principles](../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Extending the runtime](runtime-and-middleware/extending.md#your-own-runtime-must-check-each-plan-and-call-all-middleware)

A plan of Prisma ORM isn't the plan that `EXPLAIN` shows. That one says how the database will find the rows, and this one what the database is asked to do.

For a read of the ORM client that takes a single statement, `.prepared.all().plan` at the end of the call gives you the plan without running it ([The ORM client](queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan)).

A plan has nothing behind its statement: no second query that loads the rest, and no filtering, sorting or paging in the application after too many rows were read.[^POS-52130] So whoever reads a plan knows what it will do to the database, as long as no middleware replaces it.[^POS-52130] And if something fails, you know which statement it was. Work that needs several statements is written as several plans, in one transaction if they belong together ([ADR 003](../../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)).[^POS-12617]

[^POS-52130]: **POS-52130.** Running a plan must bring no second query and no filtering, sorting or paging in the application. *Scope:* Every plan. The exception is a middleware that replaces the plan with another one. A call of the ORM client can run several plans and put their results together. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses)

## Every query passes your middleware, however you write it

In whichever way you have written a query, Prisma ORM refuses its plan if this was made for another contract than the application's[^POS-11784], and otherwise calls your middleware and returns the rows.[^POS-91269] Neither the ORM client nor the query builder has rules of its own about how a certain database is to be treated.[^POS-35685] Otherwise the same query could mean different things, depending on how you have written it. And raw SQL is no exception, or it would be a loophole. These things exist once, for all plans:

[^POS-35685]: **POS-35685.** The ORM client and the query builder must not decide for themselves how a certain database is to be treated. *Scope:* Every query on every database. What builds a query doesn't have to know how a database wants its SQL. *Explained in:* [Databases](databases.md#differences-between-databases-belong-in-the-target-or-the-family), [Plans, and new ways to write a query](queries/plans.md#the-runtime-turns-a-query-plan-into-an-execution-plan)

- **The check of the contract.** Prisma ORM compares the hash in the plan with the contract of your application. It doesn't run a plan that was made for another contract than the application's.[^POS-11784] Don't rely on this check for a *[prepared statement](runtime-and-middleware/prepared-statements.md)*, whose SQL is written once and then run many times with other values. Each time, you say where it runs: on `db.runtime()`, a connection or a transaction. See to it that this is for the same contract.
- **Middleware.** It can log a query, measure how long it took, answer it from a cache, or stop it.[^POS-91269] So middleware that reports slow queries also reports the raw SQL among them.
- **The rows.** `await` gives you all of them as a list, and `for await` one after the other.[^POS-94251]

[^POS-94251]: **POS-94251.** The rows of a query must come back in the same way however it is written: `await` gives all of them as a list, and `for await` one after the other. *Scope:* Every query that can return many rows, from the ORM client, the query builder or raw SQL. `first()` gives a promise of a single record, and `groupBy(…).aggregate(…)` a promise of a list. If the ORM client loads relations with queries of their own, the rows arrive only when the last statement is finished. *Explained in:* [Runtime and middleware](runtime-and-middleware.md#without-await-a-query-may-never-be-sent)

On a SQL database, middleware can also replace a query with another one, for example with one more condition that keeps the data of your customers apart.[^POS-92282] But it can't do this with raw SQL.[^POS-17697] In a query that is only partly raw SQL, it can rewrite what the builder has made, but it doesn't see what the text names. So a table that is named only in the text doesn't get the condition.[^POS-824589] If every query needs one, you therefore need a safeguard in the database as well, such as row-level security.[^POS-900513]

[^POS-17697]: **POS-17697.** Middleware can't rewrite SQL that somebody has written as text. *Scope:* Raw SQL statements, and pieces of raw SQL in a query. A query of the query builder that is put into a raw statement can be rewritten. *Explained in:* [Runtime and middleware: Middleware can stop, rewrite or answer a query](runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Runtime and middleware: Middleware alone can't enforce a rule for every query](runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Writing a middleware: To refuse a statement, use `beforeEncode`, and to log it, `activityEnded`](runtime-and-middleware/writing-middleware.md#to-refuse-a-statement-use-beforeencode-and-to-log-it-activityended), [Writing a middleware: Middleware alone can't keep the data of tenants apart](runtime-and-middleware/writing-middleware.md#middleware-alone-cant-keep-the-data-of-tenants-apart)
[^POS-824589]: **POS-824589.** A middleware that adds a condition doesn't add it for a table that is named only in a piece of raw SQL. *Scope:* Queries of the query builder and the ORM client with a piece of raw SQL, on SQL databases. The middleware can rewrite what the builder has made, and doesn't see what the text names. Prisma ORM doesn't report this, so an application that needs the condition for every query also needs a safeguard in the database (POS-900513).
[^POS-900513]: **POS-900513.** A rule that nobody may ever get around has to be enforced in the database, and not by middleware alone. *Scope:* Every application, for example a multi-tenant one that keeps the data of its customers apart. Middleware can add nothing to raw SQL, a prepared statement keeps the condition from the moment when it was prepared, the cache can answer before a condition is added, and what an extension sends on the connection itself passes no middleware. An example of a safeguard in the database is row-level security. *Explained in:* [Principles](../principles.md#high-level-abstractions-must-have-escape-hatches), [Runtime and middleware](runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Writing a middleware](runtime-and-middleware/writing-middleware.md#middleware-alone-cant-keep-the-data-of-tenants-apart)

What middleware adds to a prepared statement stays as it was when the statement was prepared.[^POS-39440] So such a condition must not depend on the present customer there.[^POS-413225] Send a query that needs it as an ordinary one ([Runtime and middleware](runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared)).

[^POS-39440]: **POS-39440.** Middleware must be able to rewrite a prepared query only once, when it is prepared. *Scope:* SQL databases, with the hook `beforeCompile`, because its SQL would change otherwise. A condition that depends on the present request would stay the same in every later run. *Explained in:* [Runtime and middleware: A prepared statement keeps what middleware added when it was prepared](runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Runtime and middleware: Middleware alone can't enforce a rule for every query](runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Prepared statements](runtime-and-middleware/prepared-statements.md#middleware-can-rewrite-a-prepared-query-only-once), [Writing a middleware](runtime-and-middleware/writing-middleware.md#to-refuse-a-statement-use-beforeencode-and-to-log-it-activityended)
[^POS-413225]: **POS-413225.** An application must not prepare a query to which middleware is to add a condition that depends on the present request, such as the one for a tenant. *Scope:* SQL databases. The condition would stay as it was when the query was prepared, so a run for another tenant returns the rows of the first, or those of all tenants if there was no tenant yet. The application sends the query as an ordinary one, or its author writes the condition into it, with a parameter that each run supplies. The second doesn't help if a middleware stops every query without a tenant, or adds its own condition for the first one. *Explained in:* [Runtime and middleware: A prepared statement keeps what middleware added when it was prepared](runtime-and-middleware.md#a-prepared-statement-keeps-what-middleware-added-when-it-was-prepared), [Runtime and middleware: Middleware can stop, rewrite or answer a query](runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Prepared statements](runtime-and-middleware/prepared-statements.md#a-prepared-query-has-to-contain-the-tenants-condition-itself), [Writing a middleware](runtime-and-middleware/writing-middleware.md#middleware-alone-cant-keep-the-data-of-tenants-apart)

## One call of the ORM client can run several plans

The ORM client promises you the result of a call, and coordinates the statements that this takes.[^POS-39847] If somebody signs up and writes a first post on the same form, one call can store both. `include` asks for the new user together with the posts:

```ts
const user = await db.orm.public.User.include('posts').create({
  email,
  country,
  posts: (posts) => posts.create({ title }),
});
```

The ORM client writes the user and the post, and then reads both, because a statement that writes to `users` can't return rows of `posts`. It runs all of this in one transaction, so either everything is stored or nothing.[^POS-91882] Where the database can do everything in one statement, the ORM client prefers that.[^POS-38730]

[^POS-91882]: **POS-91882.** The ORM client must run all statements of one write in one transaction, together with the reads for its result. *Scope:* Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left. *Explained in:* [Databases](databases.md#the-driver-manages-connections-and-transactions), [The ORM client](queries/orm-client.md#a-write-is-stored-as-a-whole-or-not-at-all), [Runtime and middleware](runtime-and-middleware.md#the-runtime-opens-no-transaction-and-runs-no-migration-by-itself), [Transactions](runtime-and-middleware/transactions.md#a-nested-transaction-is-always-a-savepoint)
[^POS-38730]: **POS-38730.** The ORM client must prefer one statement for everything that a call asks for, where the database can do that. *Scope:* Every read and write of the ORM client on SQL databases.

The way in which the ORM client gets the result depends only on the call and the contract. It tries nothing out in the database.[^POS-16049] The contract lists the *[capabilities](databases/capabilities.md)* that your application requires, the features that not every database or connection has.[^POS-39994] If one isn't listed, there are two cases:

[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Scope:* Every read and write of the ORM client on SQL databases. The number of statements can still depend on the data, for example if an `include` loads each relation with a query of its own and there are very many parents (POS-85905). *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Databases](databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](databases/capabilities.md#capabilities), [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql), [The ORM client: The ORM client](queries/orm-client.md#the-orm-client), [The ORM client: The ORM client chooses its statements by the contract, not the database](queries/orm-client.md#the-orm-client-chooses-its-statements-by-the-contract-not-the-database)
[^POS-39994]: **POS-39994.** A feature that not every database or connection offers must be a capability. *Scope:* Every feature of a SQL database or its connection that Prisma ORM uses only where it exists. Operations and data types are none, and neither are the kinds of objects that a target itself adds to the contract, such as policies and extensions of PostgreSQL. Lists as columns and `@@check` do need a capability. A difference only in the words of a statement, which the adapter knows, is none either. *Explained in:* [Databases: The contract lists the capabilities that your application requires](databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Databases: PostgreSQL's target is the reference that the others follow](databases.md#postgresqls-target-is-the-reference-that-the-others-follow), [Capabilities](databases/capabilities.md#capabilities), [The ORM client](queries/orm-client.md#the-orm-client-chooses-its-statements-by-the-contract-not-the-database)

- **The ORM client takes another way, where there is one.**[^POS-50893] It loads related records together with their parents if the contract lists the capabilities for this, and otherwise with a query for each relation.[^POS-64745][^POS-85905]
- **The feature is refused, where there is no other way,** in the ORM client and in the builder. On PostgreSQL, for example, `distinctOn` keeps one row for each value of a column, such as the newest user of each country. Without its capability, TypeScript refuses the call wherever the types can show it, and otherwise you get an error that names the capability.[^POS-35885]

[^POS-50893]: **POS-50893.** If the contract doesn't list a capability, the ORM client must do what was asked in another way, where there is one. *Scope:* Every call of the ORM client that would use the capability, such as a query of its own for each relation. The contract settles the way before the call, and it never depends on whether something has failed, so this is no silent fallback. Where there is no other way, the feature is refused. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Adding a database](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [The ORM client](queries/orm-client.md#the-orm-client-chooses-its-statements-by-the-contract-not-the-database)

The ORM client and the builder use no capability that your contract doesn't list[^POS-89958], except in a piece of SQL that you write yourself.[^POS-424743] If your database and your connection have the capability that is missing, you add it to the contract.[^POS-33127] If they don't, you write the query in another way ([The ORM client](queries/orm-client.md), [ADR 164](../../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)).

[^POS-89958]: **POS-89958.** Prisma ORM must never use a feature in the hope that the database or the connection has it. *Scope:* Every feature that is a capability. If the contract doesn't list it, the ORM client takes another way or refuses the call, or a method doesn't exist. *Explained in:* [Databases: The contract lists the capabilities that your application requires](databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Databases: If a capability isn't listed, the ORM client takes another way or refuses](databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Adding a database](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Structures that recur in the code](packages-and-layering/recurring-structures.md#structures-that-recur-in-the-code)
[^POS-33127]: **POS-33127.** The error for a feature whose capability isn't listed must name the key, which the author adds if the database and the connection provide it. *Scope:* Every such error. The one exception is an index that is to place `NULL` values first or last on a database that can't store this: its error first advises to leave this out of the index. *Explained in:* [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)

## TypeScript knows the type of a result before the query runs

The type of a row follows from what the query selects, and the type of each field from the contract.[^POS-75071] In the report on countries, a row is `{ country: string; postCount: number }`. In raw SQL, the type is what you have declared.[^POS-75071]

[^POS-75071]: **POS-75071.** TypeScript must know the type of a row before the query runs: which fields it has from what the query selects, and the type of each field from the contract. *Scope:* Queries in the ORM client on every database, and in the query builder on SQL databases. In raw SQL, the author declares the type. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#the-query-builder-and-raw-sql)

A join can leave one side empty, and the type says so. If the report should also show users without a post, you use a left join. The title of a post is then `string | null`, although the column itself never contains `NULL`.[^POS-90526]

[^POS-90526]: **POS-90526.** If a join can leave a side without a row, the type of the result must let every column of this side be `null`, also one that is never `NULL` in its table. *Scope:* Joins in the query builder for SQL databases. An inner join adds `null` to neither side, a left join to the right one, a right join to the left one, and a full join to both. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#a-join-decides-which-columns-can-be-null)

A total that is too large for its type is an error, and is never rounded. `count`, and `sum` over the usual integer columns, return a `number`, because that is what JavaScript developers expect.[^POS-11326] If a total is too large for a `number` to hold exactly, the query fails.[^POS-73842] For such totals, there are `countBigInt` and `sumBigInt`.[^POS-73842][^POS-18820]

[^POS-11326]: **POS-11326.** `count`, and `sum` over integers of a fixed size, must return a `number`. *Scope:* The query builder and the ORM client on SQL databases. A sum over a column for integers of any size is a `bigint`, and a sum over no rows is `null`. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-target-declares-what-the-aggregates-of-its-database-return), [Types and values](types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-73842]: **POS-73842.** If a total is too large for a `number` to hold exactly, the query must fail with an error, and never round it. *Scope:* `count`, and `sum` over integers of a fixed size, in the query builder and the ORM client on SQL databases. `countBigInt` and `sumBigInt` return such totals exactly, or fail if the total is too large for the database's own type. *Explained in:* [Types and values](types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-18820]: **POS-18820.** `countBigInt` and `sumBigInt` must return an exact `bigint` or fail, `avgDecimal` must return the database's decimal mean without converting it to a `number`, and the author must choose them for each call. *Scope:* Aggregates on SQL databases. `avgDecimal` exists only where the database has a decimal result for it, such as PostgreSQL. A mean such as 1/3 is as exact as the database computes it. There is no choice for all calls at once. *Explained in:* [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-target-declares-what-the-aggregates-of-its-database-return), [Types and values](types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)

## An extension can add query functions, or a new way to write queries

The functions that an *[extension](extensions.md)* brings for a SQL database are used like built-in ones, in the builder and in the ORM client, and with types.[^POS-47442] With pgvector, for example, you can sort posts by how similar they are to another one, with `cosineDistance`. The function exists only if you have added the extension to the client.[^POS-68402] The plan records that it was called, so middleware sees this without reading SQL.[^POS-98287]

[^POS-47442]: **POS-47442.** A query function that an extension registers must be used like a built-in one, in the query builder and in the ORM client, and with types. *Scope:* Every function that an extension registers for queries on SQL databases. An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort. A function without `self` is called only through `fns`. *Explained in:* [Extensions: Extensions](extensions.md#extensions), [Extensions: Queries call an extension's functions like built-in ones](extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [The query builder and raw SQL](queries/query-builder-and-raw-sql.md#each-target-declares-what-the-aggregates-of-its-database-return)
[^POS-68402]: **POS-68402.** A function of an extension must exist in queries only if the team has added the extension to the client. *Scope:* Every function that an extension brings for queries on SQL databases. Installing the package isn't enough. *Explained in:* [Extensions](extensions.md#queries-call-an-extensions-functions-like-built-in-ones)
[^POS-98287]: **POS-98287.** The plan must record which function of an extension is called with what, so that middleware sees it without reading SQL. *Scope:* Every function that an extension brings for queries on SQL databases. It is a node of the syntax tree. *Explained in:* [Extensions](extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [Plans, and new ways to write a query](queries/plans.md#a-sql-querys-syntax-tree-contains-its-whole-meaning)

A package can also add its own way to write queries.[^POS-71491] It has to produce plans that keep to the same rules as all others, for example that each describes one statement, names its contract and never changes. Nothing else in Prisma ORM has to know about it ([Plans, and new ways to write a query](queries/plans.md)).[^POS-71491]

[^POS-71491]: **POS-71491.** A package may add its own way to write queries, in any form, if it produces plans that keep to the same rules as all others. *Scope:* Every package that adds one. The rules are on "Plans, and new ways to write a query". *Explained in:* [Plans, and new ways to write a query: Plans, and new ways to write a query](queries/plans.md#plans-and-new-ways-to-write-a-query), [Plans, and new ways to write a query: A package can add its own way to write queries](queries/plans.md#a-package-can-add-its-own-way-to-write-queries)

## MongoDB has the same three ways to write a query

On MongoDB, you write a query with the ORM client, with a query builder of MongoDB's own, or as a raw command.[^POS-52397] Each query becomes a plan here, too, which describes one command ([Queries on MongoDB](queries/mongodb.md)).[^POS-90169] The plan never changes[^POS-90397], passes your middleware[^POS-91269], and is refused if it was made for another contract.[^POS-11784] But middleware can't replace a query with another one on MongoDB[^POS-92282], so it can't add a condition that keeps the data of your customers apart.[^POS-116441]

[^POS-116441]: **POS-116441.** On MongoDB, an application can't use middleware to add the condition that keeps the data of its customers apart. *Scope:* Every application on MongoDB whose data belongs to several tenants, such as customers. A middleware there can still change the values of parameters, stop a query or answer it (POS-85076).

With the ORM client, calls are chained as on PostgreSQL, though some [take other arguments](queries/mongodb.md#the-orm-client-works-much-as-on-sql-databases).[^POS-81114][^POS-62198] For an update, a field has MongoDB's own operations, such as `inc` to add to a number and `push` to append to a list.[^POS-88626] Documents that are stored inside another one are read with it, and need no `include`.[^POS-29041]

[^POS-62198]: **POS-62198.** The calls of the ORM client for MongoDB must be symmetrical to those on SQL databases, and not identical. *Scope:* The ORM client for MongoDB. Its calls are chained in the same way, and some take other arguments. *Explained in:* [Databases](databases.md#postgresqls-target-is-the-reference-that-the-others-follow), [MongoDB](databases/mongodb.md#the-orm-client-works-much-as-on-sql-with-mongodbs-own-operations), [Queries on MongoDB](queries/mongodb.md#the-orm-client-works-much-as-on-sql-databases)
[^POS-88626]: **POS-88626.** The ORM client must offer MongoDB's operators that change a value where it is stored, such as `inc` and `push`, on the field. *Scope:* Updates in the ORM client on MongoDB. An update with a plain object assigns values. *Explained in:* [MongoDB](databases/mongodb.md#the-orm-client-works-much-as-on-sql-with-mongodbs-own-operations), [Queries on MongoDB](queries/mongodb.md#an-update-can-change-a-number-or-a-list-in-place)
[^POS-29041]: **POS-29041.** What is stored inside a document must be read with it, without an `include`. *Scope:* Every read of the ORM client on MongoDB. A reference to another MongoDB collection is loaded with `include`. *Explained in:* [Queries on MongoDB](queries/mongodb.md#include-never-changes-which-documents-a-read-returns)

The query builder is a different one, because MongoDB has no SQL. It puts together the stages of an *aggregation pipeline*, MongoDB's form of a complex query, and also the writes to one MongoDB collection.[^POS-19022] The name `db.query`, which on SQL databases stands for the function that runs a plan, is the builder here. You run a plan with the object that `db.runtime()` returns, which has both functions: `query` for rows, and `execute` for the number of documents that an update or a delete has changed.[^POS-46719] This counts the users of each country:

[^POS-19022]: **POS-19022.** The query builder for MongoDB must write one command, which starts from one MongoDB collection: a read, a write, or both at once. *Scope:* Every query in the query builder for MongoDB, which is called `db.query`. A read is an aggregation pipeline. A read can take in documents from other collections, as the stage `lookup` does, or store its result in one, as `merge` and `out` do. *Explained in:* [Glossary](../glossary.md#query-builder), [Queries on MongoDB](queries/mongodb.md#the-query-builder-writes-one-command-for-mongodb)

```ts
import { acc } from '@prisma/orm-mongo/query-builder';

const plan = db.query
  .from('users')
  .group((f) => ({ _id: f.country, userCount: acc.count() }))
  .build();

const runtime = await db.runtime();
const counts = await runtime.query(plan);
```

For a command that neither offers, you write the command itself, with `db.query.rawCommand`.[^POS-52397]

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Queries on MongoDB](queries/mongodb.md): What is particular to queries on MongoDB, in the ORM client and in the query builder: how documents are read, how related ones are included, and what an update can say. For example: the ORM client and the query builder read with an aggregation pipeline, also in a simple case. What MongoDB means for the contract and for migrations belongs to "MongoDB" under "Databases".
- [The ORM client](queries/orm-client.md): What happens when an application calls the ORM client: how a call names models, on what its statements depend, how related records are read, how a write is stored as a whole, and which calls the ORM client refuses because a mistake in them would touch too many rows. Also how conditions are made optional and shared. For example: a filter whose value is undefined is refused. The query builder and raw SQL have a page of their own.
- [Plans, and new ways to write a query](queries/plans.md): What a plan consists of, how functions and names get into it, and which rules a package follows that adds its own way to write queries. For example: what builds a plan leaves the SQL text to the adapter. For authors of extensions. How a plan is run belongs to "Runtime and middleware".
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

**Other pages**

- [Mongo pipeline builder](../../reference/Mongo%20Pipeline%20Builder.md): How to read, aggregate, join and write on MongoDB with the typed query builder: its stages, which terminal is allowed after which stage, where values are encoded by codecs and where not, what the types guarantee, how to send raw stages and commands, and its limitations.
- [Aggregate descriptor guide](../../reference/aggregate-descriptor-guide.md): How does a database package or an extension add an aggregate, such as `median`, to the query builder and the ORM client? It explains what to declare: name, accepted inputs, result type, the value for no rows, and the SQL. It also has tables of what PostgreSQL's and SQLite's own aggregates return.
- [Naming model and result types](../../reference/model-and-result-types.md): How does a user name the type of a model, of a row, or of a query's result in TypeScript? It explains `Models`, `Scalars`, `Shape` and `ResultType`, the types of what is passed in, such as `CreateInput`, and what replaces the types of Prisma 7, such as `UserGetPayload`.
- [Query Patterns](../../reference/query-patterns.md): How to write common queries: one `db.ts` for the client, tables and models by namespace, the row type of a query with `ResultType`, joins, writes that return rows, prepared statements with list parameters, and locking rows that are read and then written, for example in a work queue.

<!-- recall:end -->
