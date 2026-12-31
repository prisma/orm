---
type: Subject Page
title: "Queries on MongoDB"
description: "What is particular to queries on MongoDB, in the ORM client and in the query builder: how documents are read, how related ones are included, and what an update can say. For example: the ORM client and the query builder read with an aggregation pipeline, also in a simple case. What MongoDB means for the contract and for migrations belongs to \"MongoDB\" under \"Databases\"."
x-presents: [POS-34762]
x-belongs-to: /design/subjects/queries.md
---

# Queries on MongoDB

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Queries](../queries.md). <!-- recall -->

On MongoDB, you write a query with the ORM client, with a query builder, or as a raw command.[^POS-52397] As on SQL databases, all of them become plans, and each plan describes one command.[^POS-23945][^POS-90169] MongoDB stores documents instead of rows, and a document can contain others. The aim is that something differs only where MongoDB itself makes it necessary, or has a usual way of its own.[^PRI-784739] This page explains the differences that follow from this, and why they exist. How documents, variants and references are stored is explained on [MongoDB](../databases/mongodb.md).

[^POS-52397]: **POS-52397.** Prisma ORM must offer three ways to write a query: the ORM client, the query builder and a raw query that the user writes out. *Scope:* Every database. On SQL databases, the raw query is SQL, and on MongoDB, it is a command of MongoDB. The team chooses for each query the one in which it is easiest to read and review. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#open-questions-the-order-of-the-work-tests-queries-and-packages), [Queries: Queries](../queries.md#queries), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [The ORM client](orm-client.md#a-condition-can-use-the-functions-of-the-query-builder)
[^POS-23945]: **POS-23945.** A query must become a plan before it runs. *Scope:* Every query on every database, from the ORM client, the query builder or a raw query, and from a way to write queries that a package adds. *Explained in:* [Purpose](../../purpose.md#project-intent), [Queries](../queries.md#queries)
[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Scope:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Explained in:* [Glossary](../../glossary.md#plan), [Principles](../../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Purpose](../../purpose.md#who-it-is-for), [Databases: A target consists of a descriptor, an adapter and a driver](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries: Queries](../queries.md#queries), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Plans, and new ways to write a query](plans.md#plans-and-new-ways-to-write-a-query), [Runtime and middleware: Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware), [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^PRI-784739]: **PRI-784739.** **What you learn on one database carries over to another** What you learn on one database carries over to another: the interface of Prisma ORM differs only where a database prevents a feature or another way is more idiomatic there. *Explained in:* [Principles: Developer experience must be exceptional: code says what it means](../../principles.md#developer-experience-must-be-exceptional-code-says-what-it-means), [Principles: What you learn on one database must carry over to another](../../principles.md#what-you-learn-on-one-database-must-carry-over-to-another), [Databases: Databases](../databases.md#databases), [Databases: PostgreSQL's target is the reference that the others follow](../databases.md#postgresqls-target-is-the-reference-that-the-others-follow), [The planner and the runner](../migrations/planner-and-runner.md#you-can-add-support-for-another-database-without-changing-the-framework)

## The ORM client works much as on SQL databases

The calls of the ORM client are symmetrical to those on SQL databases, and not identical.[^POS-62198] They are chained in the same way, and some take other arguments.[^POS-81114][^POS-62198] The [Prisma 8 skill](../../../../skills/prisma-8/references/queries-mongo.md) shows them. A variant of a model is reached through its base, as in `db.orm.posts.variant('article')`, because it has no collection of its own in the ORM client.[^POS-14645]

[^POS-62198]: **POS-62198.** The calls of the ORM client for MongoDB must be symmetrical to those on SQL databases, and not identical. *Scope:* The ORM client for MongoDB. Its calls are chained in the same way, and some take other arguments. *Explained in:* [Databases](../databases.md#postgresqls-target-is-the-reference-that-the-others-follow), [MongoDB](../databases/mongodb.md#the-orm-client-works-much-as-on-sql-with-mongodbs-own-operations), [Queries](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query)
[^POS-81114]: **POS-81114.** A query in the ORM client must be written as a chain of calls on the collection of a model. *Scope:* Every query in the ORM client, on every database. *Explained in:* [Glossary](../../glossary.md#orm-client), [Queries: The ORM client queries models and their relations](../queries.md#the-orm-client-queries-models-and-their-relations), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query)
[^POS-14645]: **POS-14645.** The ORM client for MongoDB must offer a variant of a model through its base, and give it no collection of its own. *Scope:* Every variant on MongoDB, as in `db.orm.posts.variant('article')`. On SQL databases, a variant also has a collection of its own.

The ORM client's collections are named as in the contract, usually like the MongoDB collections: `db.orm.posts`, with no schema before it.[^POS-36255] The ORM client can follow references from one MongoDB collection to another, and names the fields of the models.[^POS-49938][^POS-40483]

[^POS-36255]: **POS-36255.** The collections of the ORM client for MongoDB must be named as in the contract, with no schema before them. *Scope:* Every collection of the client on MongoDB, such as `db.orm.posts`.
[^POS-49938]: **POS-49938.** The ORM client for MongoDB must be able to follow references from one MongoDB collection to another. *Scope:* The ORM client for MongoDB, with `include`. In the query builder, the author writes the join as a stage, `lookup`.
[^POS-40483]: **POS-40483.** A query in the ORM client for MongoDB must use the names of the models' fields. *Scope:* Every query in the ORM client for MongoDB. The query builder uses the names as they are stored in the documents.

## The query builder writes one command for MongoDB

With the query builder, you write one command, which starts from one MongoDB collection. It can be a read, a write, or both at once, such as "find a waiting job and mark it as running".[^POS-19022] A read can also take in documents from another collection, or store its result in one.[^POS-19022] It names the fields as they are stored in the documents.[^POS-25530] Migrations are written with it, too, so nobody has to put commands together by hand.[^POS-58905]

[^POS-19022]: **POS-19022.** The query builder for MongoDB must write one command, which starts from one MongoDB collection: a read, a write, or both at once. *Scope:* Every query in the query builder for MongoDB, which is called `db.query`. A read is an aggregation pipeline. A read can take in documents from other collections, as the stage `lookup` does, or store its result in one, as `merge` and `out` do. *Explained in:* [Glossary](../../glossary.md#query-builder), [Queries](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query)
[^POS-25530]: **POS-25530.** The query builder for MongoDB must name the fields as they are stored in the documents. *Scope:* Every query in the query builder for MongoDB. The ORM client uses the names of the models' fields.
[^POS-58905]: **POS-58905.** Migrations for MongoDB must be able to write their commands with the query builder, so that nobody has to put them together by hand. *Scope:* Every migration for MongoDB that reads or writes documents.

A command that neither offers can be written as a raw one, with `db.query.rawCommand`.[^POS-52397] Its result comes back as MongoDB returns it, because no contract says what is in it.[^POS-22589]

[^POS-22589]: **POS-22589.** The result of a raw command must come back as MongoDB returns it. *Scope:* Every raw command on MongoDB, because no contract says what is in the result.

## The ORM client and the query builder read with aggregation pipelines only

An *aggregation pipeline* is a list of *stages* through which the documents pass, and Prisma ORM uses it also for a simple read.[^POS-34762] MongoDB has a second way to read, `find()`. It can do nothing that a pipeline can't, and it can't load references. With both, each feature of a query would have to be built twice. A simple `find()` may be a little faster, but not by enough to matter ([ADR 183](../../../architecture%20docs/adrs/ADR%20183%20-%20Aggregation%20pipeline%20only%2C%20never%20find%20API.md)).

[^POS-34762]: **POS-34762.** Prisma ORM must read from MongoDB with an aggregation pipeline, and never with `find()`. *Scope:* Every read in the ORM client and the query builder, also a simple one. `find()` can't load references, and with both ways, each feature of a query would have to be built twice.

## `include` never changes which documents a read returns

The stages for an `include` come after the filter, the order and the limit, so only the documents that these have left are joined, and their number stays the same.[^POS-76464] You need `include` for a reference to another MongoDB collection, while what is stored inside a document is read with it.[^POS-29041]

[^POS-76464]: **POS-76464.** `include` must never change which documents a read returns, or how many. *Scope:* Every `include` in the ORM client on MongoDB. The stages for it come after the filter, the order and the limit.
[^POS-29041]: **POS-29041.** What is stored inside a document must be read with it, without an `include`. *Scope:* Every read of the ORM client on MongoDB. A reference to another MongoDB collection is loaded with `include`. *Explained in:* [Queries](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query)

- **A key that is missing or `null` matches nothing,** as in SQL.[^POS-71475] You get `null` for a single related document, and an empty list for many.[^POS-71475] By itself, MongoDB would join a document without a key to all others that have none.
- **For a single related document, at most one is returned.**[^POS-96728] A contract for MongoDB doesn't require a key to be unique on both sides, so several can match. Which one is returned then isn't defined.[^POS-96728]
- **A reference to a variant loads only documents of this variant,** although all variants of a model are stored in the same MongoDB collection.[^POS-50753]

[^POS-71475]: **POS-71475.** In an `include`, a key that is missing or `null` must match nothing. *Scope:* The ORM client on MongoDB. The user gets `null` for a single related document, and an empty list for many.
[^POS-96728]: **POS-96728.** For a single related document, `include` must return at most one, also if several match. *Scope:* The ORM client on MongoDB, where a contract doesn't require a key to be unique on both sides. Which one is returned then isn't defined.
[^POS-50753]: **POS-50753.** An `include` of a reference to a variant must load only documents of this variant. *Scope:* The ORM client on MongoDB, where all variants of a model are stored in the same MongoDB collection.

## An update can change a number or a list in place

The ORM client offers MongoDB's operators that change a value where it is stored, in one atomic step, such as one that appends to a list:[^POS-88626]

[^POS-88626]: **POS-88626.** The ORM client must offer MongoDB's operators that change a value where it is stored, such as `inc` and `push`, on the field. *Scope:* Updates in the ORM client on MongoDB. An update with a plain object assigns values. *Explained in:* [MongoDB](../databases/mongodb.md#the-orm-client-works-much-as-on-sql-with-mongodbs-own-operations), [Queries](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query)

```ts
await db.orm.posts
  .where({ id: postId })
  .updateFirst((post) => [post.views.inc(1), post.tags.push('mongodb')]);
```

An update with a plain object assigns values, as in SQL.[^POS-88626]

**One update takes one operation for each field.**[^POS-53624] Two are refused, because one command has room for only one.[^POS-53624] The ORM client doesn't combine them either, because only some pairs can be: two additions make a sum, but appending to a list and removing from it can't become one operation.[^POS-53624]

[^POS-53624]: **POS-53624.** The ORM client must refuse two operations for the same field in one update, and not combine them. *Scope:* Updates with field operations in the ORM client on MongoDB.

## Prisma ORM doesn't repeat an `upsert` that MongoDB refuses

If MongoDB refuses an `upsert` because the key is already taken, the error reaches your application, which decides what to do.[^POS-303321] This can happen if several calls insert the same new document at once[^POS-79672] ([ADR 359](../../../architecture%20docs/adrs/ADR%20359%20-%20The%20MongoDB%20ORM%20does%20not%20retry%20an%20upsert%20after%20a%20duplicate%20key.md)).

[^POS-303321]: **POS-303321.** An application on MongoDB has to be ready for an `upsert` that fails because the key is already taken, and to decide itself whether to repeat it. *Scope:* `upsert` in the ORM client on MongoDB, if several calls insert the same new document at once.
[^POS-79672]: **POS-79672.** The MongoDB ORM must not send an `upsert` again after a duplicate-key error: the error reaches the caller. *Scope:* every `upsert` of the MongoDB ORM client. *Explained in:* [ADR 359](../../../architecture%20docs/adrs/ADR%20359%20-%20The%20MongoDB%20ORM%20does%20not%20retry%20an%20upsert%20after%20a%20duplicate%20key.md)

## A field inside a value object is named by its path

You write the path as text, as in `user("address.city")`, and the field has the same operations as others.[^POS-81610] A path as text can't be confused with an operation.[^POS-81610] With `user.address.city.eq`, nobody could tell whether `eq` is an operation or a field of that name ([ADR 180](../../../architecture%20docs/adrs/ADR%20180%20-%20Dot-path%20field%20accessor.md)).

[^POS-81610]: **POS-81610.** A field inside a stored object must be named by its path as text, such as `user("address.city")`, with the same operations as other fields. *Scope:* The ORM client and the query builder on MongoDB. There is no chain such as `user.address.city`, because nobody could tell a field from an operation in it. *Explained in:* [Enums, lists and structured data](../types-and-values/enums-and-structured-data.md#a-value-object-is-a-jsonb-column-on-postgresql)

## A delete doesn't change the documents that refer to the deleted one

MongoDB has no foreign keys, and Prisma ORM doesn't pretend to have them.[^POS-88806] So your application has to delete or correct the documents that refer to a deleted one itself.[^POS-88806]

[^POS-88806]: **POS-88806.** Prisma ORM must not enforce references on MongoDB, and leave this to the application. *Scope:* Every reference on MongoDB. A delete isn't prevented, and the documents that refer to the deleted one stay unchanged. *Explained in:* [MongoDB](../databases/mongodb.md), [MongoDB: MongoDB enforces no references and fills in no default values](../databases/mongodb.md#mongodb-enforces-no-references-and-fills-in-no-default-values)

## The query builder offers only what MongoDB can carry out

In the builder, each stage decides which calls may follow, so a chain that MongoDB can't carry out doesn't compile.[^POS-31761] A pipeline that groups documents can be read, for example, but it can't end in an update of a single one. And this chain doesn't compile either:

[^POS-31761]: **POS-31761.** The query builder for MongoDB must offer a call only if MongoDB can carry it out after the stages before it, and otherwise the chain must not compile. *Scope:* Every chain in the query builder for MongoDB. For example, `findOneAndUpdate` can't follow `limit(10)`, and can follow `sort`.

```ts
db.query
  .from('jobs')
  .match((f) => f.status.eq('queued'))
  .sort({ priority: -1 })
  .limit(10)
  .findOneAndUpdate((f) => [f.status.set('running')]); // doesn't compile
```

`findOneAndUpdate` changes a single document. With a limit of ten, it wouldn't be clear what is meant. Without the limit, the chain compiles, because MongoDB's command has a place for the order ([ADR 201](../../../architecture%20docs/adrs/ADR%20201%20-%20State-machine%20pattern%20for%20typed%20DSL%20builders.md)).[^POS-31761]

**The names say how much a write changes.** In the query builder, `updateAll` and `deleteAll` take no filter and change every document, and `updateMany` and `deleteMany` those that match.[^POS-54551] So a write to everything is easy to find in the code. In the ORM client, `updateAll` changes all documents that its filter matches, as on SQL databases.[^POS-76014]

[^POS-54551]: **POS-54551.** In the query builder for MongoDB, `updateAll` and `deleteAll` must take no filter and change every document, and `updateMany` and `deleteMany` must change those that match. *Scope:* The query builder for MongoDB. In the ORM client, `updateAll` changes all documents that its filter matches.
[^POS-76014]: **POS-76014.** `updateAll` and `deleteAll` must change every row that the filter matches. *Scope:* The ORM client on every database. In the query builder for MongoDB, methods with these names take no filter and change every document. *Explained in:* [The ORM client](orm-client.md#the-orm-client-refuses-undefined-filters-and-unfiltered-updates-and-deletes)

The query builder has `upsertOne`, which changes one document that matches, or inserts one if none does.[^POS-38710] It has no `upsertMany`, because MongoDB would insert at most one document, and the name would promise more.[^POS-28730] And the number of updated documents is MongoDB's own: a document that matched but already had the value isn't counted.[^POS-48429]

[^POS-38710]: **POS-38710.** The query builder for MongoDB must have `upsertOne`, which changes one document that matches, or inserts one if none does. *Scope:* The query builder for MongoDB.
[^POS-28730]: **POS-28730.** The query builder for MongoDB must have no `upsertMany`. *Scope:* The query builder for MongoDB, because MongoDB would insert at most one document, and the name would promise more.
[^POS-48429]: **POS-48429.** The number of updated documents must be MongoDB's own, which doesn't count a document that matched but already had the value. *Scope:* Every update in the query builder for MongoDB.
