---
type: Subject Page
title: "The ORM client"
description: "What happens when an application calls the ORM client: how a call names models, on what its statements depend, how related records are read, how a write is stored as a whole, and which calls the ORM client refuses because a mistake in them would touch too many rows. Also how conditions are made optional and shared. For example: a filter whose value is undefined is refused. The query builder and raw SQL have a page of their own."
x-belongs-to: /design/subjects/queries.md
x-presents: [POS-86182]
---

# The ORM client

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Queries](../queries.md). <!-- recall -->

With the ORM client, you ask for a result in the terms of your models, and it works out and runs the SQL statements that this takes.[^POS-39847] It works them out from your call and your application's *[contract](../data-contract.md)*, tries nothing out in the database, and puts the result together.[^POS-16049]

[^POS-39847]: **POS-39847.** The ORM client may run several plans for one call, and must coordinate them so that the call has its result. *Scope:* Every call of the ORM client. A query in the query builder and a raw query are always one plan. *Explained in:* [Glossary](../../glossary.md#orm-client), [Queries](../queries.md), [Queries: Queries](../queries.md#queries), [Queries: One call of the ORM client can run several plans](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Scope:* Every read and write of the ORM client on SQL databases. The number of statements can still depend on the data, for example if an `include` loads each relation with a query of its own and there are very many parents (POS-85905). *Explained in:* [Principles](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](../databases/capabilities.md#capabilities), [MySQL and MariaDB](../databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)

The ORM client refuses a filter whose value is missing[^POS-86182], and an update or a delete without a filter[^POS-52560], because such a call could reach more rows than you mean.[^POS-585516] It fails before anything is sent.

[^POS-86182]: **POS-86182.** The ORM client must refuse a filter with a value that is `undefined`: TypeScript reports it where the types show it, and otherwise the call fails before anything is sent. *Scope:* Every filter in the ORM client, for a read, an update or a delete. `null` is no such value and means "has no value". A value that is required has to be checked before the query. A condition that is optional is written with `with`, and on SQL databases, `optionalFilters` does this for several equality conditions. *Explained in:* [Errors: Programs compare an error's code, and never its text](../errors.md#programs-compare-an-errors-code-and-never-its-text), [Errors: Prisma ORM reports a mistake as early as it can](../errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can), [Queries](../queries.md#the-orm-client-queries-models-and-their-relations)
[^POS-52560]: **POS-52560.** The ORM client must refuse to update or delete without a filter. *Scope:* Every update and delete on a collection in the ORM client. On SQL databases, one without `where` doesn't compile. On every database, one whose filter turns out empty is refused before anything is sent. To change every row, the author writes `where(all())`. In a write to related records inside another write, `updateAll` and `deleteAll` without `where` mean every related record. *Explained in:* [Queries](../queries.md#the-orm-client-queries-models-and-their-relations)
[^POS-585516]: **POS-585516.** In the ORM client, a missing value must never make a query match more rows. *Scope:* Both ORM clients, on SQL databases and on MongoDB, for reads, updates and deletes, and every method that is added to them. The query builder doesn't promise this (POS-564259). A read with an empty filter and a field that is left out of the data of a write are no such case: they reach no more rows than the call says (POS-227459, POS-788863). *Explained in:* [Queries](../queries.md#the-orm-client-queries-models-and-their-relations)

A read that takes several statements may not show your data as it was at a single moment.[^POS-83936] [A section below](#a-read-with-several-statements-can-see-changes-made-in-between) says when this happens, and what you can do about it.

[^POS-83936]: **POS-83936.** A read of the ORM client that takes several statements must open no transaction of its own, so each statement sees what is stored at its moment. *Scope:* Reads with `include` that load each relation with a query of its own. If the application has opened a transaction, the statements run in it. An application that needs one state for all of them opens one at the level *repeatable read*, or on SQLite, which has only the level *serializable*, any transaction. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#the-runtime-opens-no-transaction-and-runs-no-migration-by-itself)

This page is about SQL databases, and [Queries on MongoDB](mongodb.md) says what is different there. If you want to decide on the statement yourself, use the query builder instead ([Queries](../queries.md)).

The example is an application whose users have a country and write posts. One of its web pages shows the ten newest users of a country, each with their three latest posts:

```ts
const users = await db.orm.public.User
  .where({ country })
  .orderBy((user) => user.createdAt.desc())
  .limit(10)
  .include('posts', (posts) => posts.orderBy((post) => post.createdAt.desc()).limit(3))
  .all();
```

## You name models and fields, and the ORM client finds the tables

The contract says in which tables and columns the data of your models is stored, and how they are joined, and the ORM client looks it up there.[^POS-88367] So a query has only names that you have given yourself, such as `User`, `country` and `posts`. Whoever reviews it sees what the application wants, and doesn't have to know the tables. (`public` is the PostgreSQL schema that has the table. On PostgreSQL, a query always names it.[^POS-66817])

[^POS-88367]: **POS-88367.** A query in the ORM client must name models, fields and relations as the user has declared them, and the client must take the tables, columns and joins from the contract. *Scope:* Every query in the ORM client on SQL databases. The query builder uses the names of tables and columns. *Explained in:* [Principles](../../principles.md#prisma-orm-must-speak-in-your-applications-terms-not-the-databases), [Queries](../queries.md#the-orm-client-queries-models-and-their-relations)
[^POS-66817]: **POS-66817.** On PostgreSQL, a query must always name the schema of a table, even if the contract has only one. *Scope:* Every query in the ORM client and the query builder on PostgreSQL, such as `db.sql.public.users`. *Explained in:* [Principles](../../principles.md#what-you-learn-on-one-database-must-carry-over-to-another), [Databases](../databases.md#databases), [Plans, and new ways to write a query](plans.md#you-choose-a-tables-postgresql-schema-when-you-write-the-query)

Each *[variant](../../glossary.md#variant)* of a model, which is one kind of it with fields of its own, has a collection, too: if `Bug` is a variant of `Task`, `db.orm.public.Bug`, or `db.orm.public.Task.variant('bug')`, has only the bugs, with the fields of both models.[^POS-69882] The ORM client stores each field where the contract says, so a write reaches both tables if bugs have a table of their own ([ADR 353](../../../architecture%20docs/adrs/ADR%20353%20-%20A%20variant%20model's%20collection%20is%20its%20base%20narrowed%20to%20the%20variant.md)).[^POS-58669]

[^POS-69882]: **POS-69882.** The ORM client must give each variant of a model a collection of its own, with only the rows of this variant and the fields of both models. *Scope:* Every variant on SQL databases. `db.orm.public.Task.variant('bug')` gives the same collection as `db.orm.public.Bug`. On MongoDB, a variant is reached only through its base. *Explained in:* [Glossary: Aggregate Root](../../glossary.md#aggregate-root), [Glossary: Variant](../../glossary.md#variant)
[^POS-58669]: **POS-58669.** The ORM client must store the fields of a variant where the contract says, so a write reaches both tables if the variant has a table of its own. *Scope:* Every variant on SQL databases.

## The ORM client chooses its statements by the contract, not the database

The ORM client never asks the database what it can do.[^POS-16049] It reads in the contract which *[capabilities](../databases/capabilities.md)* your application requires, the features that not every database or connection has.[^POS-39994] So you can tell from your code and the contract which way a call will take.

[^POS-39994]: **POS-39994.** A feature that not every database or connection offers must be a capability. *Scope:* Every feature of a SQL database or its connection that Prisma ORM uses only where it exists. Operations and data types are none, and neither are the kinds of objects that a target itself adds to the contract, such as policies and extensions of PostgreSQL. Lists as columns and `@@check` do need a capability. A difference only in the words of a statement, which the adapter knows, is none either. *Explained in:* [Databases: The contract lists the capabilities that your application requires](../databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Databases: PostgreSQL's target is the reference that the others follow](../databases.md#postgresqls-target-is-the-reference-that-the-others-follow), [Capabilities](../databases/capabilities.md#capabilities), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)

If the contract doesn't list a capability, the ORM client takes another way to what you have asked for, where there is one.[^POS-50893] Otherwise it refuses the call. TypeScript reports this where the types can show it, and else an error names the capability.[^POS-35885]

[^POS-50893]: **POS-50893.** If the contract doesn't list a capability, the ORM client must do what was asked in another way, where there is one. *Scope:* Every call of the ORM client that would use the capability, such as a query of its own for each relation. The contract settles the way before the call, and it never depends on whether something has failed, so this is no silent fallback. Where there is no other way, the feature is refused. *Explained in:* [Principles](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract](../data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Adding a database](../databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Scope:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Explained in:* [Glossary](../../glossary.md#capability), [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Principles: Explicit over implicit: no hidden queries, no silent fallbacks, no guesses](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract](../data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](../databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Queries: The query builder writes one SQL statement from tables and columns](../queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns), [Queries: One call of the ORM client can run several plans](../queries.md#one-call-of-the-orm-client-can-run-several-plans)

There are two reasons why the contract may not list a capability. If you have left it out although your database has it, you have chosen the other way.[^POS-26767] But your database may lack it. MySQL, for example, can't return the rows that an `INSERT` has written, so the ORM client reads them with a second statement[^POS-66615], although nobody has chosen this.

[^POS-26767]: **POS-26767.** The author of a contract may leave out a capability that the database or the connection has. *Scope:* Every contract for a SQL database. The features that need it are then unavailable, or the ORM client takes another way. *Explained in:* [Capabilities](../databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)
[^POS-66615]: **POS-66615.** If the contract doesn't require `db.returning`, the ORM client must read the written records with a statement of its own. *Scope:* Every write of the ORM client that returns records, on SQL databases. After a create or an update, the client reads them by their key, and after an `upsert`, by the fields that decide whether the record exists already. Before an update, it finds the keys with the filter, and before a delete, it reads the records with the filter. If the contract requires `db.returning`, the database can return the records with the write itself, except what this statement can't return, such as related records from `include`, which the client reads with a statement of its own. *Explained in:* [Principles](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses)

Calls that you write separately stay separate queries, even if they start at the same moment, because Prisma ORM does nothing implicit that you haven't asked for.[^POS-84220] [^PRI-318604] To load related records together, you write `include`. A list that you give to `in` reaches the database as you wrote it, and isn't divided.[^POS-52777] Only lists of keys that the ORM client has made itself are divided over several statements ([ADR 304](../../../architecture%20docs/adrs/ADR%20304%20-%20Prisma%208%20has%20no%20automatic%20batching.md)).

[^POS-84220]: **POS-84220.** The ORM client must not combine calls that the user has written separately into one query. *Scope:* Every call of the ORM client, also if several start at the same moment, as with `findUnique` in Prisma 7.
[^PRI-318604]: **PRI-318604.** **Explicit over implicit** Prisma ORM makes no hidden round trips for queries, doesn't silently fall back to another way of getting a result, and doesn't guess. *Explained in:* [Principles: Explicit over implicit: no hidden queries, no silent fallbacks, no guesses](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Principles: Developer experience must be exceptional: code says what it means](../../principles.md#developer-experience-must-be-exceptional-code-says-what-it-means), [Purpose](../../purpose.md#who-it-is-for)
[^POS-52777]: **POS-52777.** An `in` list that a user writes must reach the database as written, and must not be split into several queries. *Scope:* Every such list in the ORM client. The lists of keys that the client builds itself, to load a relation with a query of its own, are split.

## `include` loads related records in the same statement if it can

The ORM client writes a subquery for each relation in an `include`, which collects the related rows as JSON, if the contract lists three capabilities: `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`.[^POS-64745] Not every database can do this correctly. Some refuse such a subquery, or shorten a long JSON value without an error. PostgreSQL has all three, so the query of the example can be one statement there.

[^POS-64745]: **POS-64745.** The ORM client must load related records in the same statement as their parents if the contract lists the capabilities `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. *Scope:* Every read with `include` on SQL databases. A subquery for each relation collects the related rows as JSON. If the contract lacks one of the three, there is one query for each relation. *Explained in:* [Queries: The ORM client queries models and their relations](../queries.md#the-orm-client-queries-models-and-their-relations), [Queries: One call of the ORM client can run several plans](../queries.md#one-call-of-the-orm-client-can-run-several-plans)

An `include` never multiplies the rows of a result: each user comes back once, however many posts they have, so a limit of ten means ten users.[^POS-384379]

[^POS-384379]: **POS-384379.** An `include` must never multiply the rows of a result, so each record comes back once, however many related ones it has. *Scope:* Every read with `include` in the ORM client on SQL databases, so a limit counts the records of the model. For MongoDB, there is POS-76464.

If one of the three capabilities is missing, the ORM client sends a query of its own for each relation.[^POS-85905] MariaDB lacks two of them, for example. There, the ORM client first reads the ten users, and then the posts of all ten together. (If there are very many users, their posts take several statements.) The database still filters, sorts and limits the posts for each user, and the ORM client only puts them with their users.[^POS-61289]

[^POS-85905]: **POS-85905.** If the ORM client can't load related records in the same statement, it must load each relation with a query of its own, for all parents together. *Scope:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement. If there are very many parents, a relation takes several statements. A prepared read with `include` is refused instead, because it is one statement. *Explained in:* [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](../databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list), [Queries: The ORM client queries models and their relations](../queries.md#the-orm-client-queries-models-and-their-relations), [Queries: One call of the ORM client can run several plans](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-61289]: **POS-61289.** The database, and not the ORM client, must filter, sort, limit and count the related records for each parent, also if a relation has a query of its own. *Scope:* Every read with `include` on SQL databases.

A read without `include` is always one statement, also if it filters or sorts by a relation.[^POS-68864] The ORM client writes such a filter as an `EXISTS` subquery.[^POS-99861] An order, such as by the number of a user's posts, becomes a subquery, too, and no join, because a join would return a user once for each post.[^POS-35744] A limit of ten would then no longer mean ten users ([ADR 255](../../../architecture%20docs/adrs/ADR%20255%20-%20Relation%20ordering%20lowers%20to%20correlated%20subqueries.md)).

[^POS-68864]: **POS-68864.** A read without related records must be one statement. *Scope:* Every read of the ORM client on SQL databases without `include`, also if it filters or sorts by a relation.
[^POS-99861]: **POS-99861.** The ORM client must write a filter on a relation as an `EXISTS` subquery. *Scope:* Every filter on a relation on SQL databases, such as "users with at least one post".
[^POS-35744]: **POS-35744.** The ORM client must write an order by a relation as a subquery in `ORDER BY`, and never as a join. *Scope:* Every order by a relation on SQL databases, such as the number of a user's posts. A join could return a record several times, and a limit would then count wrongly.

No option of a call chooses between the two ways of loading related records, because the contract decides ([ADR 164](../../../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md), [ADR 296](../../../architecture%20docs/adrs/ADR%20296%20-%20Prisma%208%20has%20no%20relationLoadStrategy.md)).[^POS-54119]

[^POS-54119]: **POS-54119.** The ORM client must have no option that chooses how related records are loaded, such as Prisma 7's `relationLoadStrategy`. *Scope:* Every read with `include`. The database does whatever it can.

## A read with several statements can see changes made in between

If a read takes several statements, they run one after the other, and each sees what is stored at its moment.[^POS-83936] If somebody publishes a post between the two, it can appear in the result, although the user was read before. If a user is deleted in between, together with their posts, the user is still there and the posts are missing.

If this matters to you, open a transaction yourself, at the level *repeatable read*, and the statements of the call run in it.[^POS-83936] (On SQLite, any transaction will do.) For a web page with the newest users, you don't need this, but for a report that has to add up, you do. The ORM client doesn't open a transaction for every such read, because it would cost two more round trips, and hold a connection for the whole read.

A read that takes several statements also differs in these ways:

- You get the rows only when the last statement is finished, and not one after the other.[^POS-58873]
- Each table whose records have related ones needs a key, by which the ORM client can tell which posts belong to which user.[^POS-71959]
- You can't *[prepare](../runtime-and-middleware/prepared-statements.md)* it, because a prepared read has to be a single statement.[^POS-85905]

[^POS-58873]: **POS-58873.** A read that loads each relation with a query of its own gives its rows only when the last statement is finished, and not one after the other. *Scope:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement.
[^POS-71959]: **POS-71959.** A read that loads each relation with a query of its own must have a key for every parent table that identifies its rows. *Scope:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement.

## A write is stored as a whole or not at all

The ORM client runs all statements of one write in one transaction, together with the reads for its result.[^POS-91882] If somebody signs up and writes a first post on the same form, for example, one call can store both, and return the new user with the post:

[^POS-91882]: **POS-91882.** The ORM client must run all statements of one write in one transaction, together with the reads for its result. *Scope:* Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left. *Explained in:* [Databases](../databases.md#the-driver-manages-connections-and-transactions), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans), [Runtime and middleware](../runtime-and-middleware.md#the-runtime-opens-no-transaction-and-runs-no-migration-by-itself), [Transactions](../runtime-and-middleware/transactions.md#a-nested-transaction-is-always-a-savepoint)

```ts
const user = await db.orm.public.User.include('posts').create({
  email,
  country,
  posts: (posts) => posts.create({ title }),
});
```

If the post can't be stored, the user isn't stored either.[^POS-91882] If you have opened a transaction yourself, the ORM client runs a write that takes several statements in a *savepoint* of it.[^POS-58876] So if such a write fails, it leaves nothing behind, and your transaction can go on, unless the database has ended it, as MySQL does after a deadlock ([ADR 326](../../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)).

[^POS-58876]: **POS-58876.** If the application has already opened a transaction, the ORM client must run a write that takes several statements in a savepoint of it. *Scope:* Every such write on SQL databases. If it fails, the application's transaction can go on, unless the database has ended the whole transaction, as MySQL does after a deadlock. *Explained in:* [Transactions](../runtime-and-middleware/transactions.md#a-nested-transaction-is-always-a-savepoint)

The ORM client prefers a single statement, where the database can write to several tables in one.[^POS-88671] Otherwise it sends a statement for each step, and passes the generated id of the user on to the post.

[^POS-88671]: **POS-88671.** The ORM client must prefer one statement for a write to several models if the database can write to several tables in one, and otherwise use a statement for each step. *Scope:* Every write to several models on SQL databases, such as a user with a first post. Each step passes the generated keys on to the next.

A write returns the records that it has written, except for `createAndCount`, `updateAndCount` and `deleteAndCount`, which only say how many there were.[^POS-30548] What the statements of the write can't return themselves, the ORM client reads with another one: here, the user together with the posts.[^POS-66615]

[^POS-30548]: **POS-30548.** A write of the ORM client must return the records that it has written. *Scope:* Every write of the ORM client on SQL databases, except `createAndCount`, `updateAndCount` and `deleteAndCount`, which return only the number of records.

The ORM client refuses a write whose records it couldn't find again, before anything runs.[^POS-67489] This happens, for example, if you create several users in one call on MySQL or MariaDB, and the database generates their ids. With `createAndCount`, which reads nothing back, the call runs.[^POS-538467] In the same way, you can't create a bug with a table of its own if the contract doesn't list `db.returning`, because the second table needs the id from the first.[^POS-51723]

[^POS-67489]: **POS-67489.** The ORM client must refuse a write whose records it couldn't read back, before anything runs. *Scope:* Writes that return records if the contract doesn't require `db.returning`, such as several new rows whose keys the database generates.
[^POS-538467]: **POS-538467.** `createAndCount` must also run where the ORM client couldn't read the created records back. *Scope:* SQL databases, for example several users on MySQL or MariaDB whose ids the database generates, because this call returns only the number and reads nothing back.
[^POS-51723]: **POS-51723.** The contract must require `db.returning` if a row of a variant with a table of its own is to be created with the ORM client. *Scope:* SQL databases. The second table needs the key that the first one has returned.

## Middleware sees each statement of a call as a plan

A *plan* describes one statement, and a call of the ORM client runs one plan or more.[^POS-39847] Each passes the same check of the contract[^POS-11784] and the same middleware as a plan of the query builder.[^POS-91269] So a middleware that logs statements shows you those of the form one after the other[^POS-37071], each before it is sent ([Runtime and middleware](../runtime-and-middleware.md)).

[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Explained in:* [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Purpose](../../purpose.md#project-intent), [Data contract](../data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Queries: For a single query, you can use the builder or SQL instead](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Queries: Every query passes your middleware, however you write it](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Plans, and new ways to write a query](plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware), [Extending the runtime](../runtime-and-middleware/extending.md#your-own-runtime-must-check-each-plan-and-call-all-middleware)
[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Explained in:* [Glossary](../../glossary.md#raw-sql), [Principles](../../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Queries: For a single query, you can use the builder or SQL instead](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Queries: Every query passes your middleware, however you write it](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Plans, and new ways to write a query](plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query)
[^POS-37071]: **POS-37071.** Each statement that the ORM client sends must be a plan of its own, so that middleware sees every one. *Scope:* Every call of the ORM client, also one that takes several statements. *Explained in:* [Glossary](../../glossary.md#plan), [Queries](../queries.md#queries)

For a read that takes a single statement, you can get the plan without running it[^POS-771708]:

[^POS-771708]: **POS-771708.** The ORM client must be able to give the plan of a read that takes a single statement, without running it. *Scope:* SQL databases, with `.prepared.all().plan` at the end of the call.

```ts
const plan = db.orm.public.User.where({ country }).prepared.all().plan;

console.log(db.toSql(plan));
```

Use such a plan only to look at it.[^POS-160344] `db.query(plan)` would give you the rows of the database, and not the records that the ORM client makes from them. And the SQL that you see doesn't contain what your middleware would change.

[^POS-160344]: **POS-160344.** An application may use the plan of a read of the ORM client only to look at it, and must not run it with `db.query`. *Scope:* Plans from `.prepared.all().plan` on SQL databases, because `db.query` would return the rows of the database, and not the records that the ORM client makes from them. The SQL doesn't show what middleware would change.

## The ORM client refuses `undefined` filters, and unfiltered updates and deletes

A filter with a value that is `undefined` is refused, and so is an update or a delete without a filter.[^POS-86182] [^POS-52560] If somebody opens the page with the newest users and the address lacks the country, `country` is `undefined` in your code. Without this condition, the page would show the users of all countries, and in a delete, the same mistake could empty the table. TypeScript reports it where the types show it, and otherwise the call fails before anything is sent. `null` is something else: with it, you ask for the users who have no country ([ADR 351](../../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)).

`updateAll` and `deleteAll` change every row that the filter matches, and `updateFirst` and `deleteFirst` only the one that `first()` would return.[^POS-76014][^POS-11800] A write refuses whatever it would otherwise have to ignore, such as a limit that the statement can't express.[^POS-21282] (An order before `updateAll` is accepted, because it doesn't change which rows are written.) These writes are refused, because they could change other rows than you mean:

[^POS-76014]: **POS-76014.** `updateAll` and `deleteAll` must change every row that the filter matches. *Scope:* The ORM client on every database. In the query builder for MongoDB, methods with these names take no filter and change every document. *Explained in:* [Queries on MongoDB](mongodb.md#the-query-builder-offers-only-what-mongodb-can-carry-out)
[^POS-11800]: **POS-11800.** `updateFirst` and `deleteFirst` must change only the row that `first()` returns, the first one that the filter matches. *Scope:* The ORM client on SQL databases.
[^POS-21282]: **POS-21282.** A write of the ORM client must refuse what it would otherwise have to ignore. *Scope:* Every write of the ORM client on SQL databases, such as `updateAll` or `deleteAll` after `limit(10)`, because the statement can't limit the rows that it changes. An order is accepted before a write such as `updateAll` or `create`, because it doesn't change which rows are written.

| Call | What could happen otherwise |
| --- | --- |
| Any update or delete without a filter, which doesn't compile, or with one that turned out empty[^POS-52560] | Every row is changed because a condition was forgotten. If you mean every row, you write `where(all())`, with the condition `all` that you import from the ORM client. |
| `db.orm.public.Bug.deleteAll()`[^POS-21122] | Every bug is deleted. `Bug` says which kind of task you mean, and is no condition. |
| `updateAll()` or `deleteAll()` after `limit(10)`, or after anything else that would choose among the matching rows, such as `offset`[^POS-21282] | More rows are changed than you expect, because the statement can't limit them. |
| `updateFirst()` or `deleteFirst()` on a table without a key that tells the row from all others[^POS-74973][^POS-90616] | Another row is changed than the one that `first()` would return. |
| `upsert()`, if the contract doesn't list `db.insertOnConflictTarget`, which MySQL and MariaDB lack, and the new record has another unique value than the one that the call names, such as a `username` beside the `email`. (An `id` that the database generates doesn't count.)[^POS-56711] | The record of somebody else is changed, who has the same `username` already ([Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses)). |

[^POS-21122]: **POS-21122.** Choosing a variant must not count as the filter that an update or a delete needs. *Scope:* Every variant in the ORM client. To change every row of a variant, the author writes `where(all())`.
[^POS-74973]: **POS-74973.** `updateFirst` and `deleteFirst` must refuse a table without a key that tells the row from all others. *Scope:* The ORM client on SQL databases. The key is the primary key, or a unique constraint whose columns can't be `NULL`. A read with a filter needs no key, and neither does a write to all rows that a filter matches.
[^POS-90616]: **POS-90616.** A contract may contain a table that has neither a primary key nor a unique constraint whose columns can't be `NULL`. *Scope:* Every contract for a SQL database. `updateFirst` and `deleteFirst` are refused on such a table.
[^POS-56711]: **POS-56711.** If the contract lacks `db.insertOnConflictTarget`, the ORM client must refuse an `upsert` when another unique key than the named one could be taken. *Scope:* Every SQL database, whether it lacks the capability, as MySQL and MariaDB do, or the author has left it out. A key that the database generates can't be taken. The ORM client knows only the unique indexes that the contract lists. *Explained in:* [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [MySQL and MariaDB](../databases/mysql-and-mariadb.md#neither-rolls-back-a-schema-change-and-an-upsert-matches-any-unique-key)

Some calls need something else before they run:

- **A call that has to find a single row again,** for example to read it after writing it, asks you for a condition that is unique, or exists only for models with a primary key.[^POS-69220]
- **`cursor`,** with which you begin a result after a certain row, needs an order by columns, because it compares the row with these.[^POS-22977] It is also refused if this order says where missing values go.[^POS-61300] You read such pages with `limit` and `offset`.

[^POS-69220]: **POS-69220.** A call of the ORM client must not use the primary key without being told: either the author states a condition that is unique, or the call is offered only for models that have such a key. *Scope:* Every call of the ORM client on SQL databases that needs to find a single row again, such as one that reads a row after writing it, apart from `updateFirst` and `deleteFirst`.
[^POS-22977]: **POS-22977.** `cursor` must be refused if the rows aren't sorted, or are sorted by anything other than columns. *Scope:* The ORM client on SQL databases, for example with an order by the number of related records. Such pages are read with `limit` and `offset`.
[^POS-61300]: **POS-61300.** `cursor` must be refused if the order says where missing values go. *Scope:* The ORM client on SQL databases. Such pages are read with `limit` and `offset`.

The ORM client runs some calls that may look incomplete, because none of them reaches more rows than it says:

- a read with an empty filter, because no condition in it lacks a value[^POS-227459]
- a write whose data has a field that is `undefined`: the ORM client leaves the field out[^POS-788863]
- `deleteAll()` within an update of a user, where it means every post of this user:[^POS-52560]

[^POS-227459]: **POS-227459.** The ORM client must run a read with an empty filter, which returns every record. *Scope:* Reads on SQL databases, because no condition in such a filter lacks a value. An update or a delete with an empty filter is refused (POS-52560).
[^POS-788863]: **POS-788863.** If the data of a write has a field that is `undefined`, the ORM client must leave the field out. *Scope:* Creates, updates and upserts in the ORM client on every database, because this never makes a statement change more rows. `null` is a value and is stored. In a filter, `undefined` is refused (POS-86182), and so is a parameter of a prepared statement, also in a write (POS-45888).

```ts
await db.orm.public.User.where({ id }).updateFirst({
  posts: (posts) => posts.deleteAll(),
});
```

## An optional condition is written with `with`

`with` calls your function with the collection, and goes on with what it returns.[^POS-18033] If you decide that your page may also show the users of all countries, your query can say so:

[^POS-18033]: **POS-18033.** A filter that may be missing must be written so that whoever reads the query sees it, with `with`. *Scope:* Optional filters in the ORM client. A single one is a condition in the function that `with` runs, and on SQL databases, several at once can be written with `optionalFilters`.

```ts
const users = await db.orm.public.User
  .with((users) => country !== undefined && users.where({ country }))
  .all();
```

If the function returns `false` or `undefined`, as it does here without a country, the collection stays as it is.[^POS-64959]

[^POS-64959]: **POS-64959.** If the function that `with` runs returns nothing to apply, the collection must stay as it is. *Scope:* Every function given to `with` in the ORM client, such as `country !== undefined && …`.

Whoever reads the query sees that the condition may be missing.[^POS-18033] That is why the ORM client has no special value that means "leave this condition out": in the filter, nobody could see it ([ADR 299](../../../architecture%20docs/adrs/ADR%20299%20-%20Prisma%208%20has%20no%20Prisma.skip.md)).[^POS-38724]

[^POS-38724]: **POS-38724.** Prisma 8 must have no value that marks a filter as left out, such as Prisma 7's `Prisma.skip`. *Scope:* Every filter in the ORM client. An optional one is written with `with`.

## You can share part of a query as a method or function

A class that you give to a model has methods for the parts of a query that you need again, and `db.orm` then has this class for the model:[^POS-71539]

[^POS-71539]: **POS-71539.** An application may give its own class to a model, with methods that are named parts of queries. *Scope:* Models in the ORM client on SQL databases.

```ts
class PostCollection extends Collection<Contract, 'Post'> {
  newestFirst() {
    return this.orderBy((post) => post.createdAt.desc());
  }
}

export const db = postgres({ contract, url, collections: { Post: PostCollection } });
```

So you can write `db.orm.public.Post.newestFirst()`. The method stays available as long as the rows are posts, so also after `where`, `orderBy`, `limit` and `include`.[^POS-23524] After `select`, the rows are something else, and the method is gone. A variant doesn't have it either, and inside an `include`, TypeScript doesn't know it ([ADR 265](../../../architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md)).

[^POS-23524]: **POS-23524.** The methods of an application's own class for a model must stay available after `where`, `orderBy`, `limit` and `include`. *Scope:* Collections in the ORM client on SQL databases, as long as the rows are still those of the model. After `select`, the methods are gone, and so they are on a variant of the model. Inside an `include`, TypeScript doesn't know them. There, a function given to `with` does the same.

Inside an `include` and on a variant, you use a function instead, and also for a part that several models share. A function takes a collection and returns one, for example with a condition, an order or a selection, and `with` runs it.[^POS-33300] The ORM client has no methods such as `when` for conditions, because in a function you can simply write `if` ([ADR 259](../../../architecture%20docs/adrs/ADR%20259%20-%20Query%20fragments%20are%20functions.md)).[^POS-76829] Some functions for common cases come with Prisma ORM:

[^POS-33300]: **POS-33300.** A part of a query that several queries share must be a function that takes a collection and returns one, and `with` must run it. *Scope:* Shared filters, orders and selections in the ORM client. On SQL databases, a part of a query can also be a method of the application's own class for the model, and a condition on one row can also be a function that is given to `where`.
[^POS-76829]: **POS-76829.** The ORM client must have no methods for conditions, such as `when`. *Scope:* Every query in the ORM client. The author writes `if` or `&&` in the function that `with` runs.

- **`db.fragment` makes a function that serves several models.** You say which fields it needs, for example a `deletedAt`, by which it leaves out what has been deleted. It then works for every model that has this field, and is refused for the others.[^POS-97087]
- **`orderByField` turns the name of a field into an order.** It is for lists that a visitor can sort, where your code gets the name from the request. It accepts only a name from the list that you give.[^POS-72062] Otherwise somebody could sort by a secret field, and work out its values from the order of the rows.
- **`optionalFilters` adds a condition for each value that isn't `undefined`.**[^POS-91096] You name the fields in your code here, too, and never take them from the request.[^POS-79872]

[^POS-97087]: **POS-97087.** `db.fragment` must make a function that serves every model with certain fields, and that is refused for a model without them. *Scope:* The ORM client on SQL databases, for example for all models with `deletedAt`.
[^POS-72062]: **POS-72062.** If a request chooses the field by which rows are sorted, `orderByField` must accept only a field from a list that the code gives. *Scope:* Every use of `orderByField` in the ORM client. Without the list, somebody could read a secret field from the order of the rows.
[^POS-91096]: **POS-91096.** `optionalFilters` must filter by each given value that isn't `undefined`, and leave out the condition for each one that is. *Scope:* The ORM client on SQL databases, run by `with`.
[^POS-79872]: **POS-79872.** The fields of `optionalFilters` must be named in the code, and never taken from the request. *Scope:* Every use of `optionalFilters` in the ORM client.

```ts
import { optionalFilters, orderByField } from '@prisma/orm-postgres/orm-client';

const users = await db.orm.public.User
  .with(optionalFilters({ country, email }))
  .orderBy(orderByField(db.orm.public.User, sortBy, direction, ['createdAt', 'email']))
  .all();
```

A package can also bring methods for your models, for example a search for each full-text index. They are under `using`: `db.orm.public.Post.using.post_search(q)` ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).[^POS-51602]

[^POS-51602]: **POS-51602.** The methods that a package works out from each model for the ORM client must stand under `using`. *Scope:* Methods that a package adds to collections on SQL databases, such as a search for each full-text index. An aggregate that an extension adds doesn't stand there, but in `aggregate(…)`, and inside `include` directly on the collection, as in `readings.median('value')`. *Explained in:* [Extensions](../extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [Writing an extension: Writing an extension](../extensions/writing-an-extension.md#writing-an-extension), [Writing an extension: An extension can add methods to each model](../extensions/writing-an-extension.md#an-extension-can-add-methods-to-each-model)

## A condition can use the functions of the query builder

The functions that you give to `where` and `orderBy` get a second argument, with the functions of the query builder and the indexes of the table.[^POS-39974] So if the ORM client lacks something for a single condition, you don't have to leave it. If `Post` has a full-text index with the name `post_search`, for example, you can search the posts like this:

[^POS-39974]: **POS-39974.** The callbacks of `where` and `orderBy` in the ORM client must get the functions of the query builder and the indexes of the model's table as their second argument. *Scope:* The ORM client on SQL databases. *Explained in:* [Queries](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead)

```ts
import { websearchToTsquery } from '@prisma/orm-postgres/target/full-text';

const q = websearchToTsquery(search);

const found = await db.orm.public.Post
  .where((_post, { fns, indexes }) => fns.fullTextMatches(indexes.post_search, q))
  .all();
```

The query names the index, and doesn't repeat which fields it covers or how they are weighted.[^POS-64723] PostgreSQL uses a full-text index only if the query matches it exactly. Otherwise it reads the whole table and doesn't tell you.[^ASM-900243] A query that names the index can't differ from it ([ADR 270](../../../architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md)). The language of the search words is an argument of `websearchToTsquery`, and is English if you say nothing.[^POS-76262]

[^POS-64723]: **POS-64723.** A search that names an index must take from the index what it says about the searched text: its fields, weights and language. *Scope:* Full-text searches that name an index of the model, so that the query can't differ from the index. The language of the search words isn't taken from the index.
[^ASM-900243]: **ASM-900243.** PostgreSQL uses a full-text index only if the query matches it exactly, and otherwise reads the whole table without telling anybody.
[^POS-76262]: **POS-76262.** The language of the search words must be stated as an argument of `websearchToTsquery`, and is English if nothing is said. *Scope:* Full-text searches on PostgreSQL. The language of the searched text comes from the index.

If you need more than single conditions, you write the whole query with the query builder or in SQL ([Queries](../queries.md)).[^POS-52397]

[^POS-52397]: **POS-52397.** Prisma ORM must offer three ways to write a query: the ORM client, the query builder and a raw query that the user writes out. *Scope:* Every database. On SQL databases, the raw query is SQL, and on MongoDB, it is a command of MongoDB. The team chooses for each query the one in which it is easiest to read and review. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#open-questions-the-order-of-the-work-tests-queries-and-packages), [Queries: Queries](../queries.md#queries), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB: Queries on MongoDB](mongodb.md#queries-on-mongodb), [Queries on MongoDB: The query builder writes one command for MongoDB](mongodb.md#the-query-builder-writes-one-command-for-mongodb)
