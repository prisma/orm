---
type: Subject Page
title: "MongoDB"
description: "How a database with documents instead of rows fits into the design of Prisma ORM: which data stands together in one document, how the contract is enforced in MongoDB, what the application has to do itself, and how migrations run without transactions for the schema. For example: Prisma ORM doesn't enforce referential integrity on MongoDB. What queries can express belongs to \"Queries on MongoDB\", and which versions are supported to \"Supported platforms\"."
x-presents: [POS-88806]
x-belongs-to: /design/subjects/databases.md
---

# MongoDB

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

For MongoDB, the contract lists collections instead of tables, while its models, fields and relations have the same form as for a SQL database.[^POS-86568] MongoDB stores data as documents, and not as rows of a table. A document can contain others, there are no foreign keys, and by default the database doesn't check what a document looks like. So its support is also a test of the design: if there is room for such a different database, there is room for others, too.

[^POS-86568]: **POS-86568.** Only the part of a contract on storage may have another form for another family. *Scope:* Every contract. A tool can read the models of any contract without knowing the database. *Explained in:* [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored), [The contents of contract.json](../data-contract/contract-json.md#contractjson-has-separate-sections-for-models-storage-and-capabilities), [Databases](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Adding a family of databases](adding-a-family.md#you-write-what-depends-on-your-data-model-or-query-language)

Prisma ORM doesn't hide that you are working with MongoDB. Documents inside documents, the type `ObjectId`, and *pipelines*, MongoDB's lists of steps for a query, are visible, and they are typed.[^POS-95670]

[^POS-95670]: **POS-95670.** Prisma ORM must not hide that users work with MongoDB: documents inside documents, `ObjectId` and pipelines are visible, and typed. *Scope:* Every application on MongoDB.

The example on this page is a blog, which has users with an address, and posts of several kinds:

```prisma
type Address {
  street  String
  city    String
  zip     String?
  country String
}

model User {
  id      ObjectId @id @map("_id")
  name    String
  email   String
  address Address?
  posts   Post[]
  @@map("users")
}

model Post {
  id       ObjectId @id @map("_id")
  title    String
  kind     String
  authorId ObjectId
  author   User @relation(fields: [authorId], references: [id])
  @@discriminator(kind)
  @@map("posts")
}

model Article {
  summary String
  @@base(Post, "article")
}
```

This could nearly be the Prisma schema for a SQL database. Models, fields and relations have the same form in the contract.[^POS-86568] Only the part about storage names collections instead of tables, and it says little more than which field is stored under which name.[^POS-86568]

## The contract says which data is embedded and which is referenced

For each part of your data, the contract says whether it is stored inside the document of something else ([The contents of `contract.json`](../data-contract/contract-json.md#a-model-has-its-own-table-or-is-stored-with-another-model)).[^POS-28199] In MongoDB, it is usual to store what belongs together in one document, while on SQL it is often spread over several tables. There are three cases:

[^POS-28199]: **POS-28199.** The contract must say which data is stored inside the document of another model. *Scope:* Every contract for MongoDB: as a value object without an identity, or as an owned model with one. A reference leads to another collection instead.

- **A value object,** such as `Address`, has no identity.[^TRM-755640] It is a part of the document of its user.
- **An owned model** has an identity, but is stored inside another one. If the comments of a post have IDs of their own, `Comment` can be a model whose *owner* is `Post`. Your application reaches comments only through their post.[^POS-92904]
- **A reference** leads to another collection[^POS-28199], as from a post to its author.

[^TRM-755640]: **TRM-755640.** **Value object** A value object is an object that the values of its fields alone define, without an identity: two with the same values are interchangeable. *Explained in:* [Glossary](../../glossary.md#value-object), [Types and values](../types-and-values.md#use-a-value-object-if-you-know-the-fields-and-otherwise-json)
[^POS-92904]: **POS-92904.** An application must reach the records of an owned model only through their owner. *Scope:* Owned models on MongoDB, such as comments that are stored inside a post. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#a-model-has-its-own-table-or-is-stored-with-another-model)

Each model is stored in exactly one place.[^POS-88126] If a user's document is also to show the titles of their posts, so that they can be read faster, it stores copies. These are value objects, and the post itself stays in its own collection.[^POS-88126]

[^POS-88126]: **POS-88126.** Each model must be stored in exactly one place, and a copy of its data in another document must be a value object. *Scope:* Every model on MongoDB. This place is a collection of its own, for an owned model the document of its owner, and for a variant the collection of its base.

Models that own each other form a tree, and none contains itself.[^POS-64840] Data that can be nested to any depth, such as the items of a menu, is a value object, which may contain itself.[^POS-64840]

[^POS-64840]: **POS-64840.** Models that own each other must form a tree in which none contains itself, and data that can be nested to any depth must be a value object. *Scope:* Every contract for MongoDB. A value object may contain itself.

A model from which queries can start needs a collection of its own, and so does a model to which a reference leads.[^POS-46800] Otherwise, the ORM client would use a collection that isn't in the contract. This collection would have no indexes and no check of its documents, and nobody would notice if its fields changed. So Prisma ORM refuses to build such a contract.[^POS-46800]

[^POS-46800]: **POS-46800.** Prisma ORM must refuse to build a contract in which a model has no collection of its own, although queries can start from it or a reference leads to it. *Scope:* Every contract for MongoDB. Otherwise, the ORM client would use a collection without indexes and without a check of its documents, and nobody would notice.

## All variants of a model are stored in one collection

A *variant* is a specialized form of a model with fields of its own[^TRM-561681], as an article in the example has all the fields of a post, and also `summary`. Different documents in one collection are usual in MongoDB, so a variant is always stored in the collection of its base.[^POS-12510] The field `kind`, the *discriminator*, says which variant a document is.[^TRM-368257] Since the base says where the documents are, a variant has no owner of its own.[^POS-12510]

[^TRM-561681]: **TRM-561681.** **Variant** A variant is a model that specializes another one, its base, and whose records are recognized by a value of the discriminator. *Explained in:* [Glossary](../../glossary.md#variant)
[^POS-12510]: **POS-12510.** A variant must always be stored in the collection of its base, and have no owner of its own. *Scope:* Every variant on MongoDB. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#a-variant-lists-only-the-fields-that-it-adds-to-its-base)
[^TRM-368257]: **TRM-368257.** **Discriminator** The discriminator is the field of a base model whose value says which variant a record is. *Explained in:* [Glossary](../../glossary.md#discriminator)

An index of a variant applies only to the documents of this variant.[^POS-21627] A model with variants can't be stored inside another one, because the ORM client reads and writes only the fields of the base there.[^POS-49257] Nor can a variant own models: the ORM client would read and write only those that belong to the base.[^POS-49257] A value object on a variant works.

[^POS-21627]: **POS-21627.** An index of a variant must apply only to the documents of this variant. *Scope:* Every variant on MongoDB.
[^POS-49257]: **POS-49257.** A model with variants must not be stored inside another one, and a variant must not own models. *Scope:* MongoDB, because the ORM client would read and write only the fields or models of the base. A value object on a variant works.

## MongoDB validates documents with a validator derived from the contract

Each collection that Prisma ORM manages gets a *validator*, a description that each new or changed document has to match, and migrations keep it up to date.[^POS-28549] By itself, MongoDB accepts any document in any collection. With the validator, a program that writes to the database without Prisma ORM is checked, too.

[^POS-28549]: **POS-28549.** Prisma ORM must derive a validator from the contract for each collection that it manages, and migrations must keep it up to date. *Scope:* Collections on MongoDB whose control policy is `managed`, so that programs without Prisma ORM are checked, too. A contract that is read from a Prisma 6 schema gets none. If a field of a collection that gets one has a stored name by which Extended JSON marks a BSON value, such as `$date`, `migration plan`, `db init` and `db update` stop with an error when they would have to write the validator (POS-11782). *Explained in:* [Choosing a type](../types-and-values/choosing-a-type.md#each-database-has-its-own-column-types-and-arguments), [Enums, lists and structured data](../types-and-values/enums-and-structured-data.md#enums-lists-and-structured-data)

- **A field that the contract doesn't list is refused.** An article has to match the description of an article, and not only that of some post.[^POS-19147]
- **What a field may contain follows from its codec.** So a type that an extension adds is checked correctly, without a change to the code that derives the validator.[^POS-27974]
- **The validator never refuses a document that satisfies the contract.**[^POS-58275] It can't describe data that contains itself to every depth. It describes the first level, and below that accepts any object.[^POS-58275]

[^POS-19147]: **POS-19147.** The validator must refuse a field that the contract doesn't have, and match a document of a variant with the description of this variant. *Scope:* Every validator on MongoDB, except below the first level of data that contains itself, where any object is accepted.
[^POS-27974]: **POS-27974.** What a field may contain in the validator must follow from its codec, so that a type of an extension needs no change to the code that derives the validator. *Scope:* Every validator on MongoDB.
[^POS-58275]: **POS-58275.** The validator must never refuse a document that fits the contract. *Scope:* Every validator on MongoDB. For data that contains itself, it describes the first level, and accepts any object below that.

A collection gets no validator if its *control policy*, by which a contract says what Prisma ORM may change, isn't `managed` ([ADR 224](../../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)).[^POS-28549] A contract that is read from a Prisma 6 schema gets none either, because a database of Prisma 6 has none.[^POS-28549] In a collection that does get a validator, no field can be stored under a name by which MongoDB's *Extended JSON* marks a value, such as `$date`: `migration plan`, `db init` and `db update` stop when they would have to write the validator, and the error says to give the field another stored name.[^POS-11782]

[^POS-11782]: **POS-11782.** `migration plan`, `db init` and `db update` must stop with an error if they would have to write a validator for a collection that has a field whose stored name is one by which Extended JSON marks a BSON value, such as `$date`. *Scope:* MongoDB, for collections whose control policy is `managed`, because the validator would hold that name. The names are `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey` and `$uuid`. The error says to give the field another stored name.

Several models can share a collection without being variants of each other. A document then has to match one of them, but nothing says which one it is.[^POS-11293] So if two of the models have the same field, Prisma ORM doesn't plan to rename or remove it in one of them: this would also change the documents of the other.[^POS-50242] It only plans a rename that all these models make at once, to the same new name.[^POS-50242] You can move the models to separate collections, or write the change into the migration by hand, with a filter that finds only the right documents.[^POS-50242]

[^POS-11293]: **POS-11293.** A document in a collection that several models share must match one of these models. *Scope:* MongoDB, for models that aren't variants of each other.
[^POS-50242]: **POS-50242.** If several models share a collection without being variants of each other, Prisma ORM must not plan to rename or remove a field in one of them if another one has it, too. *Scope:* MongoDB. A rename that all these models make at once, to the same new name, is planned. The author can move the models to separate collections, or write the change into the migration by hand, with a filter that finds only the right documents. Without the filter, the change also reaches the documents of the other model.

## The ORM client works much as on SQL, with MongoDB's own operations

The ORM client for MongoDB is symmetrical to the one for SQL databases, and not identical: calls are chained in the same way, and some take other arguments.[^POS-62198] Where MongoDB has a usual way of its own, that way is kept: an update can add to a number in the document, for example, instead of assigning the result.[^POS-15548][^POS-88626] [Queries on MongoDB](../queries/mongodb.md) explains how you query MongoDB.

[^POS-62198]: **POS-62198.** The calls of the ORM client for MongoDB must be symmetrical to those on SQL databases, and not identical. *Scope:* The ORM client for MongoDB. Its calls are chained in the same way, and some take other arguments. *Explained in:* [Databases](../databases.md#postgresqls-target-is-the-reference-that-the-others-follow), [Queries](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](../queries/mongodb.md#the-orm-client-works-much-as-on-sql-databases)
[^POS-15548]: **POS-15548.** Where MongoDB has a usual way of its own, Prisma ORM must keep it. *Scope:* Queries on MongoDB, for example an update that adds to a number in the document.
[^POS-88626]: **POS-88626.** The ORM client must offer MongoDB's operators that change a value where it is stored, such as `inc` and `push`, on the field. *Scope:* Updates in the ORM client on MongoDB. An update with a plain object assigns values. *Explained in:* [Queries](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](../queries/mongodb.md#an-update-can-change-a-number-or-a-list-in-place)

You can't open a transaction on MongoDB with Prisma ORM.[^POS-624448] It is meant to support them, so that changes to several documents are either all stored or not stored at all.[^POS-20236] They will need a replica set or a sharded cluster, because MongoDB itself runs no transactions on a single server.

[^POS-624448]: **POS-624448.** An application can't open a transaction on MongoDB with Prisma ORM. *Scope:* MongoDB. Prisma ORM is meant to support them later (POS-20236).
[^POS-20236]: **POS-20236.** Prisma ORM is meant to support transactions on MongoDB, so that changes to several documents are either all stored or not stored at all. *Scope:* MongoDB that runs as a replica set or a sharded cluster, because MongoDB itself runs no transactions on a single server.

MongoDB can also report changes as they happen, in a *change stream* that never ends. The design of the runtime has to leave room for this, but doesn't promise that an application can open such a stream.[^POS-72992]

[^POS-72992]: **POS-72992.** The design of the runtime must leave room for change streams, which have no end, unlike the result of a query. *Scope:* MongoDB. It is no promise that an application can open such a stream.

## MongoDB enforces no references and fills in no default values

**References aren't enforced.** If a user is deleted, their posts stay, and still name the user as their author.[^POS-88806] Prisma ORM doesn't delete or change them, and doesn't prevent the deletion.[^POS-88806] Your application has to delete or correct them itself.[^POS-88806]

[^POS-88806]: **POS-88806.** Prisma ORM must not enforce references on MongoDB, and leave this to the application. *Scope:* Every reference on MongoDB. A delete isn't prevented, and the documents that refer to the deleted one stay unchanged. *Explained in:* [Queries on MongoDB](../queries/mongodb.md#a-delete-doesnt-change-the-documents-that-refer-to-the-deleted-one)

**The database fills in no default values.** In a contract source for Prisma 8, `@default` is therefore refused, and the message names what to use instead: a value that the ORM client generates, as in `createdAt DateTime @onCreate(now())`.[^POS-67151] Such a value applies to all documents of a collection, so for a model with variants it belongs to the base.[^POS-52308] Documents from before the field was added don't have it, and need a backfill.[^POS-775908]

[^POS-67151]: **POS-67151.** Prisma ORM must refuse `@default` on MongoDB, and the message must name a value that the ORM client generates, such as `@onCreate(now())`. *Scope:* Every contract source for Prisma 8 on MongoDB, because the database fills in no default values. In the schema of a Prisma 6 project, `@default(now())` is read as a time that the ORM client generates on creation, `@default(auto())` on an ObjectId id is accepted and left out, because MongoDB fills in such an id, and other defaults are refused. *Explained in:* [Choosing a type](../types-and-values/choosing-a-type.md#each-database-has-its-own-column-types-and-arguments), [Generated values](../types-and-values/generated-values.md#prisma-orm-generates-values-in-the-same-way-for-every-database)
[^POS-52308]: **POS-52308.** A value that the ORM client generates must belong to the base if the model has variants. *Scope:* MongoDB, because such a value applies to all documents of a collection.
[^POS-775908]: **POS-775908.** Documents that were there before a field with a generated value was added don't have this field, and need a backfill. *Scope:* MongoDB, because the ORM client fills in such a value only when it writes a document, and the database fills in nothing.

**Only an `ObjectId` is filled in as an ID.** MongoDB does this itself.[^POS-91106] An ID of another type has to be given or generated, and TypeScript asks for it.[^POS-91106]

[^POS-91106]: **POS-91106.** Only an `ObjectId` may be left out as an ID, and TypeScript must ask for an ID of any other type unless it is generated. *Scope:* MongoDB, which fills in an `ObjectId` itself. *Explained in:* [Choosing a type](../types-and-values/choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)

## MongoDB can't roll back a schema change

A run of migrations that fails can't be undone as a whole, because MongoDB can't change collections or indexes in a transaction.[^POS-92668] [^ASM-503312] MySQL and MariaDB can't undo one, either. Migrations are planned, reviewed and run as on SQL, and change collections with their options, indexes and validators ([Migrations](../migrations.md)).[^POS-37762] But no lock keeps two runs apart on MongoDB ([Running a migration](../migrations/running.md#db-migrate-takes-a-lock-against-a-second-run-except-on-mongodb)).[^POS-32592]

[^POS-92668]: **POS-92668.** All operations of a run, in every contract space, must run in one transaction, which is undone if the run fails. *Scope:* PostgreSQL and SQLite, for `db migrate`, `db init` and `db update`: the migrations of the application and of extensions, and the operations that `db init` and `db update` plan for the application. The Prisma contract space is brought up to date before, and stays so. On MySQL, MariaDB and MongoDB, the operations that ran stay. *Explained in:* [Migrations](../migrations.md#db-migrate-checks-the-database-before-and-after-each-operation), [Running a migration: Running a migration](../migrations/running.md#running-a-migration), [Running a migration: After a failed run, correct the cause and run the same command again](../migrations/running.md#after-a-failed-run-correct-the-cause-and-run-the-same-command-again)
[^ASM-503312]: **ASM-503312.** MongoDB can't change collections or indexes in a transaction.
[^POS-37762]: **POS-37762.** Migrations on MongoDB must be planned, reviewed and run as on SQL databases. *Scope:* Every migration on MongoDB. A run that fails isn't undone as a whole.
[^POS-32592]: **POS-32592.** Two runs that change the same database at the same time must not go unnoticed. *Scope:* Every target. Where the database has locks, the second run waits or fails. On MongoDB, a run that finds that another one has changed the signature fails. *Explained in:* [The planner and the runner](../migrations/planner-and-runner.md#the-runner-never-adds-or-changes-an-operation), [Running a migration](../migrations/running.md#db-migrate-takes-a-lock-against-a-second-run-except-on-mongodb)

Prisma ORM completes one *[contract space](../migrations/contract-spaces.md)* after the other.[^POS-13969] The application and each extension with collections of its own have separate migrations, and each such set, with its contract, is a contract space. When the operations of a migration have run, Prisma ORM writes the *signature* of its contract space, which says which contract the database was checked against.[^POS-13969] After the last one, it first checks the schema.[^POS-13969] If a later contract space fails, the earlier ones stay, and the next run skips them.[^POS-13969] In the one that failed, it also skips each operation whose check shows that its work is done ([Running a migration](../migrations/running.md)).[^POS-99421]

[^POS-13969]: **POS-13969.** A run on MongoDB must complete one contract space after the other, and write its signature after each migration, after the last one only once the schema is checked. *Scope:* The contract spaces of the application and of each extension with collections of its own. If a later one fails, the earlier ones stay, and the next run skips them.
[^POS-99421]: **POS-99421.** A run that is repeated must skip each operation whose check shows that its work is done, and run an operation without a check again. *Scope:* The contract space that failed, on MongoDB. This can store documents twice that are moved into a time-series collection.

If you repeat a run that has failed, an operation without a check runs again, even if it was done already.[^POS-99421] If a stopped run was moving documents into a *time-series collection*, a second run can therefore store them there twice.[^POS-99421] [^POS-739222] [ADR 188](../../../architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md) says what to look out for before the run is repeated.

[^POS-739222]: **POS-739222.** After a run on MongoDB has failed, the user has to check what it did before repeating it, if a migration moves documents into a time-series collection. *Scope:* Migrations on MongoDB with a data transform that has no check, because a second run can store the documents there twice. ADR 188 says what to look out for. *Explained in:* [Running a migration](../migrations/running.md#after-a-failed-run-correct-the-cause-and-run-the-same-command-again)

The changes to data that a migration makes don't run in a transaction either. The design leaves room for this, on a replica set or a sharded cluster: those within one contract space could run in one transaction, and the signature would still be written after them, as now.[^POS-38907]

[^POS-38907]: **POS-38907.** The design must leave room for running the changes to data within one contract space in one transaction. *Scope:* MongoDB that runs as a replica set or a sharded cluster. The signature would still be written after them.

<!-- recall:begin -->

## More on this subject

**Design Doc**

- [MongoDB Family](../../../architecture%20docs/subsystems/10.%20MongoDB%20Family.md): Decides how MongoDB fits into Prisma ORM: a family of its own, one storage location per model, what the contract builder refuses, which collections get validators, how generated values and ids are filled, and that each contract space is migrated by itself. Explains the packages, the query builder's states, the runtime and how migrations are written.

**Pages of other subjects that concern this one**

- [ADR 359: The MongoDB ORM does not retry an upsert after a duplicate key](../../../architecture%20docs/adrs/ADR%20359%20-%20The%20MongoDB%20ORM%20does%20not%20retry%20an%20upsert%20after%20a%20duplicate%20key.md) (Queries): If several calls insert the same new document at once, MongoDB can refuse one with a duplicate-key error (code 11000). The MongoDB ORM does not send the `upsert` again: the error reaches the caller, and the application decides. With a `where` that is nothing but the unique key, MongoDB settles most such races itself.

**Other pages**

- [MongoDB Feature Support Priorities](../../../reference/mongodb-feature-support-priorities.md): Which MongoDB features matter most to users, by the judgement of MongoDB's Node.js driver team, and which of them Prisma ORM 6 supported. It was input for the design of Prisma 8 and doesn't say what Prisma 8 supports.
- [MongoDB Idioms](../../../reference/mongodb-idioms.md): Which patterns experienced MongoDB developers use for modelling data, queries, updates and operation, each with an example, such as embedding what is read together, and what each would mean for Prisma 8. Written before most of the MongoDB support was built, so it doesn't say what Prisma 8 supports.
- [MongoDB Primitives Reference](../../../reference/mongodb-primitives-reference.md): How MongoDB itself works, for readers who know SQL: documents, BSON types, embedding and references, indexes, reads and writes, aggregation, transactions, change streams and views, with a table of SQL terms and their equivalents. It ends with what this meant for the first design of Prisma 8 on MongoDB.
- [MongoDB User Journey](../../../reference/mongodb-user-journey.md): Where a typical developer got stuck when using an ORM with an existing MongoDB database: introspection, polymorphic fields, moving data between collections, and vector search. It is a story based on input from MongoDB's Node.js driver team, with a table of what Prisma 8 meant to do about each point.
- [MongoDB in Prisma 8 — The User Promise](../../../reference/mongodb-user-promise.md): What Prisma 8 offers to somebody who builds an application on MongoDB, with examples of a contract, queries, updates and migrations, what it doesn't promise, and a comparison with the `mongodb` driver, Mongoose and Prisma ORM 6.

<!-- recall:end -->
