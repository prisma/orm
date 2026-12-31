---
type: Subject Page
title: "The ORM client"
description: "How a call of the ORM client becomes statements, what identifies the row that a write changes, how parts of a query are shared, and which features of Prisma 7 the client leaves out, and why. For example: an include never multiplies the rows of a result. The query builder and raw SQL have a page of their own."
x-presents: [POS-90894]
x-belongs-to: /design/subjects/queries.md
---

# The ORM client

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Queries](../queries.md). <!-- recall -->

The ORM client turns a call on a model into one or more plans, runs them, and returns records of that model.[^POS-39847] It is an internal package of its own above the SQL family, and nothing in the family depends on it.[^POS-89531] It writes no SQL: it describes each statement in the form that the query builder uses, too, and the adapter writes it ([ADR 015](../../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)).[^POS-79202][^POS-25954]

[^POS-39847]: **POS-39847.** The ORM client may run several plans for one call, and must coordinate them so that the call has its result. *Applies to:* Every call of the ORM client. A query in the query builder and a raw query are always one plan. *Why:* [Queries](../queries.md), [Queries: Queries](../queries.md#queries), [Queries: One call of the ORM client can run several plans](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-89531]: **POS-89531.** The ORM client must be an internal package of its own above the SQL family, and nothing in the family may depend on it. *Applies to:* The ORM client for SQL databases. *Why:* [Packages and layering](../packages-and-layering.md#code-belongs-to-a-domain-the-framework-a-family-the-targets-or-the-extensions)
[^POS-79202]: **POS-79202.** The ORM client and the query builder must describe their statements in the same form, the syntax tree. *Applies to:* Every statement of the two on SQL databases, so a query runs in the same way if somebody writes it with the builder instead. *Why:* [Queries](../queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns)
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Applies to:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Why:* [Command line](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves), [Databases](../databases.md), [Databases: A database target consists of a target descriptor, an adapter and a driver](../databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](../queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [Plans, and new ways to write a query](plans.md), [Plans, and new ways to write a query: A new way to write queries is free in its form, but its plans follow the rules of all plans](plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans), [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)

This page uses the models `User` and `Post` from [Queries](../queries.md). It describes the client for SQL databases, and [Queries on MongoDB](mongodb.md) says what is particular there.

## A read is one statement wherever the database can load related records in it

**Without related records, a read is one statement.**[^POS-68864] A filter on a relation, such as "users with at least one post", becomes an `EXISTS` subquery.[^POS-99861] An order by a relation, such as the number of a user's posts, becomes a subquery in `ORDER BY`.[^POS-35744] The order isn't written as a join, because a join with the posts would return a user several times, and a limit of ten would then no longer mean ten users ([ADR 255](../../../architecture%20docs/adrs/ADR%20255%20-%20Relation%20ordering%20lowers%20to%20correlated%20subqueries.md)).[^POS-35744]

[^POS-68864]: **POS-68864.** A read without related records must be one statement. *Applies to:* Every read of the ORM client on SQL databases without `include`, also if it filters or sorts by a relation.
[^POS-99861]: **POS-99861.** The ORM client must write a filter on a relation as an `EXISTS` subquery. *Applies to:* Every filter on a relation on SQL databases, such as "users with at least one post".
[^POS-35744]: **POS-35744.** The ORM client must write an order by a relation as a subquery in `ORDER BY`, and never as a join. *Applies to:* Every order by a relation on SQL databases, such as the number of a user's posts. A join could return a record several times, and a limit would then count wrongly.

**With `include`, it is still one statement where the database can do it.** A subquery for each relation collects the related rows as JSON.[^POS-64745] Three [capabilities](../databases/capabilities.md) in the contract say that the database does this correctly: `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`.[^POS-64745] A database that lacks one refuses the subquery, or can shorten a long JSON value without an error.

[^POS-64745]: **POS-64745.** The ORM client must load related records in the same statement as their parents if the contract lists the capabilities `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. *Applies to:* Every read with `include` on SQL databases. A subquery for each relation collects the related rows as JSON. If the contract lacks one of the three, there is one query for each relation. *Why:* [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)

**Otherwise there is one query for each relation.**[^POS-85905] The client reads the users, then the posts of all these users together, and attaches each post to its user.[^POS-85905] If there are very many users, their posts take several statements.[^POS-85905] The database still filters, sorts, limits and counts for each user.[^POS-61289] This has a price:

[^POS-85905]: **POS-85905.** If the ORM client can't load related records in the same statement, it must load each relation with a query of its own, for all parents together. *Applies to:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement. If there are very many parents, a relation takes several statements. A prepared read with `include` is refused instead, because it is one statement. *Why:* [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-61289]: **POS-61289.** The database, and not the ORM client, must filter, sort, limit and count the related records for each parent, also if a relation has a query of its own. *Applies to:* Every read with `include` on SQL databases.

- The statements run one after the other without a transaction, so each sees what is stored at its moment.[^POS-83936] A post that is written in between can appear, and the posts of a user who is deleted in between are missing. To prevent this, the client would have to run every such read in a transaction at the level *repeatable read*. That would cost two more round trips, and hold a connection for the whole read. An application that needs it opens such a transaction itself, and the statements then run in it.[^POS-83936]
- The rows arrive only when the last statement is finished, and not one after the other.[^POS-58873]
- Every parent table needs a key that identifies its rows.[^POS-71959]

[^POS-83936]: **POS-83936.** A read of the ORM client that takes several statements must open no transaction of its own, so each statement sees what is stored at its moment. *Applies to:* Reads with `include` that load each relation with a query of its own. If the application has opened a transaction, the statements run in it. An application that needs one state for all of them opens one at the level *repeatable read*, or on SQLite, which has only the level *serializable*, any transaction. *Why:* [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-the-function-passed-to-it-has-finished-and-rolls-back-when-the-function-throws)
[^POS-58873]: **POS-58873.** A read that loads each relation with a query of its own gives its rows only when the last statement is finished, and not one after the other. *Applies to:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement.
[^POS-71959]: **POS-71959.** A read that loads each relation with a query of its own must have a key for every parent table that identifies its rows. *Applies to:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement.

The client chooses between the two ways from the contract alone, and never tries out what the database can do ([ADR 164](../../../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)).[^POS-16049]

[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Applies to:* Every read and write of the ORM client on SQL databases. *Why:* [Databases](../databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)

## A write that takes several statements runs in one transaction

A write returns the records that it has written, unless the author asks only for their number, with `createAndCount`, `updateAndCount` or `deleteAndCount`.[^POS-30548] If the contract requires `db.returning`, the database can return the records with the write itself.[^POS-66615] Otherwise the client reads them with a statement of its own: before a delete, and after any other write.[^POS-66615] A write that it couldn't read back is refused before anything runs.[^POS-67489] An example is several new rows whose keys the database generates, because such a database reports at most one generated key for a statement.

[^POS-30548]: **POS-30548.** A write of the ORM client must return the records that it has written. *Applies to:* Every write of the ORM client on SQL databases, except `createAndCount`, `updateAndCount` and `deleteAndCount`, which return only the number of records.
[^POS-66615]: **POS-66615.** If the contract doesn't require `db.returning`, the ORM client must read the written records with a statement of its own. *Applies to:* Every write of the ORM client that returns records, on SQL databases. After a create or an update, the client reads them by their key, and after an `upsert`, by the fields that decide whether the record exists already. Before an update, it finds the keys with the filter, and before a delete, it reads the records with the filter. If the contract requires `db.returning`, the database can return the records with the write itself, except what this statement can't return, such as related records from `include`, which the client reads with a statement of its own.
[^POS-67489]: **POS-67489.** The ORM client must refuse a write whose records it couldn't read back, before anything runs. *Applies to:* Writes that return records if the contract doesn't require `db.returning`, such as several new rows whose keys the database generates.

A write to several models, such as a user with a first post, is one statement if the database can write to several tables in one, and the client prefers this.[^POS-88671] Otherwise it takes a statement for each step, and each step passes the generated keys on to the next.[^POS-88671] All of these, and the reads for the result, run in one transaction.[^POS-91882] If the application has already opened one, they run in a savepoint of it.[^POS-58876] So a failed write leaves nothing behind, and the application's transaction can go on ([ADR 326](../../../architecture%20docs/adrs/ADR%20326%20-%20A%20nested%20transaction%20is%20a%20savepoint.md)).[^POS-91882][^POS-58876]

[^POS-88671]: **POS-88671.** The ORM client must prefer one statement for a write to several models if the database can write to several tables in one, and otherwise use a statement for each step. *Applies to:* Every write to several models on SQL databases, such as a user with a first post. Each step passes the generated keys on to the next.
[^POS-91882]: **POS-91882.** The ORM client must run all statements of one write in one transaction, together with the reads for its result. *Applies to:* Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left. *Why:* [Databases](../databases.md#the-driver-manages-connections-and-transactions), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans), [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-the-function-passed-to-it-has-finished-and-rolls-back-when-the-function-throws)
[^POS-58876]: **POS-58876.** If the application has already opened a transaction, the ORM client must run a write that takes several statements in a savepoint of it. *Applies to:* Every such write on SQL databases. If it fails, the application's transaction can go on, unless the database has ended the whole transaction, as MySQL does after a deadlock. *Why:* [Runtime and middleware](../runtime-and-middleware.md#a-transaction-commits-when-the-function-passed-to-it-has-finished-and-rolls-back-when-the-function-throws), [Transactions](../runtime-and-middleware/transactions.md#a-nested-transaction-is-always-a-savepoint)

**A write refuses what it would have to ignore.**[^POS-21282] `updateAll` and `deleteAll` change every row that the filter matches.[^POS-76014] With `limit(10)` before them, a reader would expect ten changed rows, but the statement can't limit them. So the call is refused ([ADR 259](../../../architecture%20docs/adrs/ADR%20259%20-%20Query%20fragments%20are%20functions.md)).[^POS-21282]

[^POS-21282]: **POS-21282.** A write of the ORM client must refuse what it would otherwise have to ignore. *Applies to:* Every write of the ORM client on SQL databases, such as `updateAll` or `deleteAll` after `limit(10)`, because the statement can't limit the rows that it changes. An order is accepted before a write such as `updateAll` or `create`, because it doesn't change which rows are written.
[^POS-76014]: **POS-76014.** `updateAll` and `deleteAll` must change every row that the filter matches. *Applies to:* The ORM client on every database. In the query builder for MongoDB, methods with these names take no filter and change every document. *Why:* [Queries on MongoDB](mongodb.md#the-query-builder-offers-a-call-only-if-mongodb-can-carry-it-out)

## A write to a single row needs a key that identifies it

`updateFirst` and `deleteFirst` change the row that `first()` returns.[^POS-11800] To change this row and no other, the client needs its key: the primary key, or a unique constraint whose columns can't be `NULL`.[^POS-74973] A table with neither is allowed in a contract, but these calls are refused on it.[^POS-74973][^POS-90616]

[^POS-11800]: **POS-11800.** `updateFirst` and `deleteFirst` must change only the row that `first()` returns, the first one that the filter matches. *Applies to:* The ORM client on SQL databases. *Why:* [Queries](../queries.md#the-orm-client-refuses-a-filter-that-could-match-more-rows-than-its-author-meant)
[^POS-74973]: **POS-74973.** `updateFirst` and `deleteFirst` must refuse a table without a key that tells the row from all others. *Applies to:* The ORM client on SQL databases. The key is the primary key, or a unique constraint whose columns can't be `NULL`. A read with a filter needs no key, and neither does a write to all rows that a filter matches. *Why:* [Queries](../queries.md#the-orm-client-refuses-a-filter-that-could-match-more-rows-than-its-author-meant)
[^POS-90616]: **POS-90616.** A contract may contain a table that has neither a primary key nor a unique constraint whose columns can't be `NULL`. *Applies to:* Every contract for a SQL database. `updateFirst` and `deleteFirst` are refused on such a table.

A read with a filter needs no key, and neither does a write to all rows that a filter matches, because there the author says which rows are meant.[^POS-74973]

Some other calls would use the primary key without being told so, such as one that reads a row again after writing it. For these, either the author states a condition that is unique, or the call is offered only for models that have such a key.[^POS-69220] The client never assumes one.[^POS-69220]

[^POS-69220]: **POS-69220.** A call of the ORM client must not use the primary key without being told: either the author states a condition that is unique, or the call is offered only for models that have such a key. *Applies to:* Every call of the ORM client on SQL databases that needs to find a single row again, such as one that reads a row after writing it, apart from `updateFirst` and `deleteFirst`.

## A filter that several queries need is written once, as a function

A shared filter, order or selection is a function that takes a collection and returns one.[^POS-33300] `with` runs it.[^POS-33300] So the client has no methods such as `when` for conditions.[^POS-76829] Each kind of condition would need one, and in a function, the author simply writes `if` or `&&`. If the function returns nothing to apply, as in `country !== undefined && …`, the collection stays as it is.[^POS-64959]

[^POS-33300]: **POS-33300.** A part of a query that several queries share must be a function that takes a collection and returns one, and `with` must run it. *Applies to:* Shared filters, orders and selections in the ORM client. On SQL databases, a part of a query can also be a method of the application's own class for the model, and a condition on one row can also be a function that is given to `where`.
[^POS-76829]: **POS-76829.** The ORM client must have no methods for conditions, such as `when`. *Applies to:* Every query in the ORM client. The author writes `if` or `&&` in the function that `with` runs.
[^POS-64959]: **POS-64959.** If the function that `with` runs returns nothing to apply, the collection must stay as it is. *Applies to:* Every function given to `with` in the ORM client, such as `country !== undefined && …`.

**An application can give its own class to a model.**[^POS-71539] Its methods are named parts of queries, such as `newestFirst()`. They stay available after `where`, `orderBy`, `limit` and `include`, whose rows are still posts, and not after `select`, whose rows are something else ([ADR 265](../../../architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md)).[^POS-23524]

[^POS-71539]: **POS-71539.** An application may give its own class to a model, with methods that are named parts of queries. *Applies to:* Models in the ORM client on SQL databases.
[^POS-23524]: **POS-23524.** The methods of an application's own class for a model must stay available after `where`, `orderBy`, `limit` and `include`. *Applies to:* Collections in the ORM client on SQL databases, as long as the rows are still those of the model. After `select`, the methods are gone, and so they are on a variant of the model.

```ts
class PostCollection extends Collection<Contract, 'Post'> {
  newestFirst() {
    return this.orderBy((post) => post.createdAt.desc());
  }
}
```

**One function can serve several models.** `db.fragment` makes one for every model that has certain fields, such as `deletedAt`.[^POS-97087] It is refused for a model without them.[^POS-97087]

[^POS-97087]: **POS-97087.** `db.fragment` must make a function that serves every model with certain fields, and that is refused for a model without them. *Applies to:* The ORM client on SQL databases, for example for all models with `deletedAt`.

**A request can choose the order, but only among fields that the code lists.**[^POS-72062] `orderByField` takes the name from the request and a list of allowed fields.[^POS-72062] Without the list, somebody could sort by a secret field and read its values from the order of the rows.

[^POS-72062]: **POS-72062.** If a request chooses the field by which rows are sorted, `orderByField` must accept only a field from a list that the code gives. *Applies to:* Every use of `orderByField` in the ORM client. Without the list, somebody could read a secret field from the order of the rows.

**Several optional filters are written at once.** `optionalFilters` filters by each value that isn't `undefined`:[^POS-91096]

[^POS-91096]: **POS-91096.** `optionalFilters` must filter by each given value that isn't `undefined`, and leave out the condition for each one that is. *Applies to:* The ORM client on SQL databases, run by `with`.

```ts
import { optionalFilters } from '@prisma/orm-postgres/orm-client';

const users = await db.orm.public.User.with(optionalFilters({ country, email })).all();
```

Its fields are named in the code, too, and never taken from the request ([ADR 259](../../../architecture%20docs/adrs/ADR%20259%20-%20Query%20fragments%20are%20functions.md)).[^POS-79872]

[^POS-79872]: **POS-79872.** The fields of `optionalFilters` must be named in the code, and never taken from the request. *Applies to:* Every use of `optionalFilters` in the ORM client.

**A package can add methods, too.**[^POS-51602] It works them out from each model, such as a search for each full-text index, and they stand under `using`: `db.orm.public.Post.using.post_search(q)` ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).[^POS-51602]

[^POS-51602]: **POS-51602.** The methods that a package works out from each model for the ORM client must stand under `using`. *Applies to:* Methods that a package adds to collections on SQL databases, such as a search for each full-text index. An aggregate that an extension adds doesn't stand there, but in `aggregate(…)`, and inside `include` directly on the collection, as in `readings.median('value')`. *Why:* [Extensions](../extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client), [Writing an extension](../extensions/writing-an-extension.md#an-extension-can-give-each-model-orm-client-methods-that-fit-its-fields)

## A search can name its index, so that the database can use it

The callbacks of `where` and `orderBy` get a second argument with the functions of the query builder and the indexes of the model's table.[^POS-39974] If `Post` has a full-text index with the name `post_search`, a search looks like this:

[^POS-39974]: **POS-39974.** The callbacks of `where` and `orderBy` in the ORM client must get the functions of the query builder and the indexes of the model's table as their second argument. *Applies to:* The ORM client on SQL databases.

```ts
import { websearchToTsquery } from '@prisma/orm-postgres/target/full-text';

const q = websearchToTsquery(search);

const found = await db.orm.public.Post
  .where((_post, { fns, indexes }) => fns.fullTextMatches(indexes.post_search, q))
  .all();
```

The query doesn't repeat what the index says about the searched text: its fields, weights and language.[^POS-64723] The language of the search words is stated separately, as an argument of `websearchToTsquery`, and is English if nothing is said.[^POS-76262] PostgreSQL uses such an index only if the query matches it exactly, and otherwise reads the whole table without a word. A query that names the index can't differ from it ([ADR 270](../../../architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md)).[^POS-64723]

[^POS-64723]: **POS-64723.** A search that names an index must take from the index what it says about the searched text: its fields, weights and language. *Applies to:* Full-text searches that name an index of the model, so that the query can't differ from the index. The language of the search words isn't taken from the index.
[^POS-76262]: **POS-76262.** The language of the search words must be stated as an argument of `websearchToTsquery`, and is English if nothing is said. *Applies to:* Full-text searches on PostgreSQL. The language of the searched text comes from the index.

## Each variant of a model has a collection of its own, with only its rows

A *variant* is a special kind of a model, with fields of its own: a `Task` can be a `Bug` or a `Feature`. `db.orm.public.Bug` contains only bugs, with the fields of both models.[^POS-69882] `db.orm.public.Task.variant('bug')` gives the same collection.[^POS-69882] The methods of an application's own class for `Task` aren't available on it.[^POS-23524] The contract says where the fields of a variant are stored, and the client follows it.[^POS-58669] If a variant has a table of its own, a write reaches both tables.[^POS-58669] To create such a row, the contract has to require `db.returning`, because the second table needs the key that the first one has returned.[^POS-51723]

[^POS-69882]: **POS-69882.** The ORM client must give each variant of a model a collection of its own, with only the rows of this variant and the fields of both models. *Applies to:* Every variant on SQL databases. `db.orm.public.Task.variant('bug')` gives the same collection as `db.orm.public.Bug`. On MongoDB, a variant is reached only through its base.
[^POS-58669]: **POS-58669.** The ORM client must store the fields of a variant where the contract says, so a write reaches both tables if the variant has a table of its own. *Applies to:* Every variant on SQL databases.
[^POS-51723]: **POS-51723.** The contract must require `db.returning` if a row of a variant with a table of its own is to be created with the ORM client. *Applies to:* SQL databases. The second table needs the key that the first one has returned.

A variant says what kind of row is meant, and is no filter.[^POS-21122] To delete every bug, the author writes `where(all())`, as for every task ([ADR 353](../../../architecture%20docs/adrs/ADR%20353%20-%20A%20variant%20model's%20collection%20is%20its%20base%20narrowed%20to%20the%20variant.md)).[^POS-21122]

[^POS-21122]: **POS-21122.** Choosing a variant must not count as the filter that an update or a delete needs. *Applies to:* Every variant in the ORM client. To change every row of a variant, the author writes `where(all())`.

## Paging with a cursor works only if the rows are sorted by columns

`cursor` starts a page after a given row. It compares the row's values with the columns of the order, so it is refused if the order uses anything else, such as the number of related posts, or if the order says where missing values go.[^POS-22977][^POS-61300] It is also refused if no order was given.[^POS-22977] Such pages are read with `limit` and `offset` ([ADR 255](../../../architecture%20docs/adrs/ADR%20255%20-%20Relation%20ordering%20lowers%20to%20correlated%20subqueries.md)).

[^POS-22977]: **POS-22977.** `cursor` must be refused if the rows aren't sorted, or are sorted by anything other than columns. *Applies to:* The ORM client on SQL databases, for example with an order by the number of related records. Such pages are read with `limit` and `offset`.
[^POS-61300]: **POS-61300.** `cursor` must be refused if the order says where missing values go. *Applies to:* The ORM client on SQL databases. Such pages are read with `limit` and `offset`.

## Prisma 8 deliberately leaves out some query features of Prisma 7

Each of them has a reason:

- **`relationLoadStrategy`** chose between a join in the database and one in memory. The database now does whatever it can, so there is nothing to choose ([ADR 296](../../../architecture%20docs/adrs/ADR%20296%20-%20Prisma%208%20has%20no%20relationLoadStrategy.md)).[^POS-54119]
- **Batching** turned several `findUnique` calls into one query. Prisma ORM does nothing implicit that the user didn't ask for ([ADR 304](../../../architecture%20docs/adrs/ADR%20304%20-%20Prisma%208%20has%20no%20automatic%20batching.md)).[^POS-84220]
- **The splitting of long `in` lists.** A list that a user writes reaches the database as written.[^POS-52777] In Prisma 7, long lists came from joining in memory. Only where the client itself builds a list of keys, to load a relation with a query of its own, does it split it ([ADR 302](../../../architecture%20docs/adrs/ADR%20302%20-%20Prisma%208%20does%20not%20split%20large%20IN%20lists.md)).[^POS-52777]
- **`Prisma.skip`** marked a value in a filter as left out. It hid from the reader which conditions may be missing, and `with` shows it ([ADR 299](../../../architecture%20docs/adrs/ADR%20299%20-%20Prisma%208%20has%20no%20Prisma.skip.md)).[^POS-18033][^POS-38724]
- **Loading relations by a call on a query,** as in `findUnique(...).posts()`, belongs to the query style of Prisma 7.[^POS-17227] `include` does this ([ADR 298](../../../architecture%20docs/adrs/ADR%20298%20-%20Prisma%208%20has%20no%20fluent%20relation%20API.md)).[^POS-17227]
- **`omit`** won't come back under that name.[^POS-70450] Prisma 8 is to get its own way to leave fields out.[^POS-57245] Until then, `select` names the fields that are wanted ([ADR 300](../../../architecture%20docs/adrs/ADR%20300%20-%20Prisma%208%20has%20no%20omit%20under%20that%20name.md)).[^POS-70450]

[^POS-54119]: **POS-54119.** The ORM client must have no option that chooses how related records are loaded, such as Prisma 7's `relationLoadStrategy`. *Applies to:* Every read with `include`. The database does whatever it can.
[^POS-84220]: **POS-84220.** The ORM client must not combine calls that the user has written separately into one query. *Applies to:* Every call of the ORM client, also if several start at the same moment, as with `findUnique` in Prisma 7. *Why:* [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-52777]: **POS-52777.** An `in` list that a user writes must reach the database as written, and must not be split into several queries. *Applies to:* Every such list in the ORM client. The lists of keys that the client builds itself, to load a relation with a query of its own, are split.
[^POS-18033]: **POS-18033.** A filter that may be missing must be written so that whoever reads the query sees it, with `with`. *Applies to:* Optional filters in the ORM client. A single one is a condition in the function that `with` runs, and on SQL databases, several at once can be written with `optionalFilters`. *Why:* [Queries](../queries.md#the-orm-client-refuses-a-filter-that-could-match-more-rows-than-its-author-meant)
[^POS-38724]: **POS-38724.** Prisma 8 must have no value that marks a filter as left out, such as Prisma 7's `Prisma.skip`. *Applies to:* Every filter in the ORM client. An optional one is written with `with`.
[^POS-17227]: **POS-17227.** The ORM client must not load relations by a call on a query, as `findUnique(...).posts()` does in Prisma 7. *Applies to:* Every query in the ORM client. Related records are loaded with `include`.
[^POS-70450]: **POS-70450.** Prisma 8 must have no option called `omit` that leaves fields out of a result. *Applies to:* Every query in the ORM client. `select` names the fields that are wanted.
[^POS-57245]: **POS-57245.** Prisma 8 is meant to get its own way to leave fields out of a result. *Applies to:* Queries in the ORM client, under another name than `omit`.
