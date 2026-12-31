---
type: Subject Page
title: "Databases"
description: "How Prisma ORM works with databases that differ: what the framework and the families do for several databases, and what belongs to one, what a database target consists of, what a family is, how a query finds out what a database can do, and where a difference between databases is written. For example: the adapter writes the SQL, and the framework never asks which database it is working with. How a database differs in one respect, such as its migrations, belongs to the subject of this respect, what somebody has to write to add a database is on \"Adding a database\", and which versions are supported is on \"Supported platforms\"."
x-presents: [POS-25954, POS-28075]
x-belongs-to: /design/overview.md
---

# Databases

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Prisma ORM works with PostgreSQL, MySQL, MariaDB, SQLite and MongoDB, and for each of them it has a *[target](../glossary.md#target)*: the code that supports this one database. The framework, which serves them all, never asks which database it is working with.[^POS-28075] It works through the target. So you can add a database without changing the framework.[^POS-75993]

[^POS-28075]: **POS-28075.** Shared code must call an interface that each target implements, and never ask which database it is working with. *Scope:* The framework and the families. Asking the adapter for the name of its database, and then deciding in the shared code, is the same mistake. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them)
[^POS-75993]: **POS-75993.** It must be possible to add a database without changing the framework. *Scope:* Every database. If it has the data model and query language of a family, the family stays as it is, too, and only a target is added. Otherwise it also needs a family. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Adding a database](databases/adding-a-database.md#adding-a-database), [Adding a family of databases](databases/adding-a-family.md#adding-a-family-of-databases)

Prisma ORM has a second aim here, for whoever uses it: if you know it on one database, you should find your way on the next.[^PRI-784739] So the targets follow the one for PostgreSQL, wherever their database allows it.[^POS-12533]

[^PRI-784739]: **PRI-784739.** **What you learn on one database carries over to another** What you learn on one database carries over to another: the interface of Prisma ORM differs only where a database prevents a feature or another way is more idiomatic there. *Explained in:* [Principles: Developer experience must be exceptional: code says what it means](../principles.md#developer-experience-must-be-exceptional-code-says-what-it-means), [Principles: What you learn on one database must carry over to another](../principles.md#what-you-learn-on-one-database-must-carry-over-to-another), [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb)
[^POS-12533]: **POS-12533.** The PostgreSQL target must be the reference for all other targets, which follow its patterns. *Scope:* Every target, wherever its database allows it and no other way is more idiomatic there. That each target supports all features of PostgreSQL's is an aim, and doesn't say what is there today. *Explained in:* [Principles](../principles.md#what-you-learn-on-one-database-must-carry-over-to-another)

The example on this page is one call of the *ORM client*, with which an application queries its models. The application stores users in a SQL database, and no two of them have the same email address:

```prisma
model User {
  id    Int    @id @default(autoincrement())
  email String @unique
  role  Role
}

enum Role {
  USER
  ADMIN
}
```

All parts of Prisma ORM work from the *[contract](data-contract.md)* that is made from these models.[^POS-76997] The call creates a user with a certain email address, or makes the existing one an admin, and returns the user in both cases:

[^POS-76997]: **POS-76997.** All other parts of Prisma ORM must work from the contract, and take from it what they know of the application's data. *Scope:* Queries, migrations, checks of a database and tools. Tools read the emitted file, and a client can also get the value that `defineContract` returns. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](data-contract.md#data-contract)

```ts
const user = await db.orm.User.upsert({
  create: { email, role: 'USER' },
  update: { role: 'ADMIN' },
  conflictOn: ['email'],
});
```

You write this on MySQL and on SQLite. On PostgreSQL, a database can have several schemas, so you name the schema as well: `db.orm.public.User`.[^POS-66817] The rest of the call is the same. But PostgreSQL and MySQL need different SQL for it, and MySQL even needs two statements.

[^POS-66817]: **POS-66817.** On PostgreSQL, a query must always name the schema of a table, even if the contract has only one. *Scope:* Every query in the ORM client and the query builder on PostgreSQL, such as `db.sql.public.users`. *Explained in:* [Principles](../principles.md#what-you-learn-on-one-database-must-carry-over-to-another), [Plans, and new ways to write a query](queries/plans.md#you-choose-a-tables-postgresql-schema-when-you-write-the-query)

## The framework and families contain nothing particular to one database

The *framework* is the part of Prisma ORM that serves every database, and a *family* serves those of one kind, such as the SQL databases. Where databases differ, the two say only what they need, such as "write this as a statement", and call the target of the application's database, which does it.[^POS-28075] Such a request is an interface. Each target implements it, and whoever calls it doesn't know which one answers.[^PRI-831913] MySQL doesn't know `ON CONFLICT`, for example, and PostgreSQL doesn't know `ON DUPLICATE KEY UPDATE`. If the SQL family decided this itself, with an `if` for each database, nobody could add a database without changing the family, and every other place like it.

[^PRI-831913]: **PRI-831913.** **The framework defines interfaces, and each target implements them** The framework defines interfaces for what differs between databases, and the target of each database implements them. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them)

To ask the target for the name of its database, and then decide in the framework or the family, would be the same `if` again.[^POS-28075] Our [principles](../principles.md) call such an interface an *affordance*, and what a target puts into it are its *specifics*.

There is an interface only where databases really differ, because every target has to implement it.[^POS-70828] What is the same for all is written once, in the framework or the family. What only one database will ever need is only in its target, as the policies for row-level security are in PostgreSQL's.[^POS-42177][^POS-70828]

[^POS-70828]: **POS-70828.** Shared code may have an interface for targets only where databases really differ, and what only one database will ever need must stand only in its target. *Scope:* Every interface between shared code and targets. If a second target comes to need it, there is one. *Explained in:* [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Adding a database](databases/adding-a-database.md#interfaces-for-targets-exist-only-where-databases-really-differ)
[^POS-42177]: **POS-42177.** What several databases of a family have in common must be written once, in the shared code, and a target must add only what its own database has. *Scope:* Every family. For the SQL family, this is what follows from tables and SQL: how a contract describes tables, how a plan represents a statement, and the interfaces of adapters and drivers. *Explained in:* [Glossary](../glossary.md#family), [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#a-family-has-layers-for-contracts-plans-and-running-queries)

## A target consists of a descriptor, an adapter and a driver

One part of a target describes the database, one writes the statements for it, and one sends them:[^POS-57191]

[^POS-57191]: **POS-57191.** A database target must consist of a target descriptor, an adapter and a driver, kept separate so that one can be exchanged. *Scope:* Every target. An application that reaches PostgreSQL over HTTP, for example, uses another driver with the same target descriptor and adapter. *Explained in:* [Glossary](../glossary.md#target-descriptor), [Adding a database](databases/adding-a-database.md#adding-a-database)

- The *target descriptor* describes the database: its types, the kinds of objects in it, how its schema is changed, and what each of its versions can do.[^POS-83521]
- The *[adapter](../glossary.md#adapter)* writes statements in the language of the database.[^POS-25954]
- The *[driver](../glossary.md#driver)* connects to the database, sends the statements, and receives the rows.[^POS-25855]

[^POS-83521]: **POS-83521.** The target descriptor must say everything that is true of the database itself: its types with their codecs, the kinds of objects in it, how its schema is changed, and what each of its versions can do. *Scope:* Every target. The target descriptor here is the whole part that describes the database, and not only the descriptor object. What has to do with writing or sending a query belongs to the adapter and the driver.
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Scope:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Explained in:* [Glossary](../glossary.md#adapter), [Principles](../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Queries](queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand), [Plans, and new ways to write a query](queries/plans.md), [Plans, and new ways to write a query: A package can add its own way to write queries](queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Extending the runtime](runtime-and-middleware/extending.md#a-familys-runtime-calls-the-adapter-and-then-the-driver)
[^POS-25855]: **POS-25855.** Only the driver may connect to the database, send statements, and begin, commit or roll back transactions. *Scope:* Every target. An application may give the driver a pool or a client of the database library that it has created itself, if this driver accepts one. Others can hold a connection, such as the runtime, an extension that extends it, or an application with `db.runtime().connection()`. But it is always one that the driver has given out, and everything that is sent on it goes through the driver. There are two exceptions: on MongoDB, the adapter for the commands works directly with the `Db` that the driver holds, and `prisma orm init --probe-db` reads the version of the server through a connection of its own. *Explained in:* [Glossary](../glossary.md#driver), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Supported platforms](supported-platforms.md#an-application-loads-prisma-orm-as-plain-javascript-without-a-native-binary)

Each of the three comes in two forms, one for the commands and one for the client.[^POS-35739] The three for the commands together are what [Overview](../overview.md) calls the target's part for the commands, and the other three are its part for the client ([ADR 151](../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md), [ADR 152](../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)).

[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Scope:* Target descriptors, adapters and drivers. *Explained in:* [Glossary](../glossary.md#plane), [Writing a command](command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Adding a database](databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)

A query passes through the three like this:

```mermaid
flowchart LR
  O["ORM client"] -- plan --> R["Runtime"]
  R -- plan --> A["Adapter"]
  A -- statement --> R
  R -- "statement, values" --> D["Driver"]
  D <--> DB[("Database")]
  D -- rows --> R
```

The ORM client turns the call into a *[plan](../glossary.md#plan)*, which says what a single statement is to do.[^POS-90169] The *runtime*, the part of Prisma ORM that runs queries, has the adapter write this statement, and hands it to the driver.[^POS-37903] *[Codecs](../glossary.md#codec)* convert the values, in both directions: the email address on its way to the database, and the columns of the user on the way back.[^POS-23866]

[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Scope:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Explained in:* [Glossary](../glossary.md#plan), [Principles](../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Purpose](../purpose.md#who-it-is-for), [Queries: Queries](queries.md#queries), [Queries: MongoDB has the same three ways to write a query](queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb), [Plans, and new ways to write a query](queries/plans.md#plans-and-new-ways-to-write-a-query), [Runtime and middleware: Runtime and middleware](runtime-and-middleware.md#runtime-and-middleware), [Runtime and middleware: The runtime takes every plan through the same steps](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^POS-37903]: **POS-37903.** The runtime must have the adapter write the statement of a plan, and pass it on to the driver without looking into it. *Scope:* Every query on every database that no middleware stops or answers itself. On SQL databases, the statement of a prepared query is written only once, when it is prepared. On MongoDB, the adapter then writes it without its values, and puts these in at each run, before which the runtime checks the values of `$limit` and `$skip`. *Explained in:* [Extending the runtime](runtime-and-middleware/extending.md#a-familys-runtime-calls-the-adapter-and-then-the-driver)
[^POS-23866]: **POS-23866.** Codecs must convert the values between the application and the database, in both directions. *Scope:* Every query on SQL databases, and on MongoDB the ORM client, the parameters of prepared statements, and those results of the query builder whose fields come unchanged from the contract. A computed field, and a row after a stage that reshapes it, such as `group`, reach the application as MongoDB's driver gives them, and so does the result of a raw command. Values that are written directly into MongoDB's query builder or a raw command are sent as they are, unless the author wraps them in a `MongoParamRef` with a codec. On SQL databases, a result column without a codec, such as some computed ones, reaches the application as the driver gives it, on PostgreSQL as the database's text. *Explained in:* [Glossary](../glossary.md#codec), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Types and values: Types and values](types-and-values.md#types-and-values), [Types and values: The codec converts values to the database's form and back](types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)

## The SQL databases share one family, and MongoDB has its own

A *[family](../glossary.md#family)* is what databases with the same data model and query language have in common.[^POS-62944] PostgreSQL, MySQL, MariaDB and SQLite store rows in tables, and are queried in SQL, so they form the SQL family. What follows from tables and SQL is written once, in the code of this family: how a contract describes tables, how a plan represents an `INSERT` or a `SELECT`, and the interfaces that each adapter and each driver implements.[^POS-42177]

[^POS-62944]: **POS-62944.** Databases with the same data model and query language must belong to one family. *Scope:* PostgreSQL, MySQL, MariaDB and SQLite form the SQL family. MongoDB belongs to the family Mongo.

So the support for a database has three levels:

1. The *framework* serves all databases. It contains nothing for one database, for one query language, or for one language in which models are written.[^POS-19607]
2. A family is for one data model and one query language.[^POS-62944]
3. A target is for one database.

[^POS-19607]: **POS-19607.** The framework must know no database and no query language. *Scope:* All code of the framework, in `packages/1-framework`, which serves every database. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. The parser for the Prisma Schema Language is there, too, because all families share it (POS-65754). *Explained in:* [Glossary](../glossary.md#framework-component), [Principles](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it)

A target can use its family and the framework, and a family the framework, but never the other way round.[^POS-24250] A family doesn't use another family.[^POS-13727] A target can use another target of its family, as MariaDB's does with MySQL's.[^POS-64716]

[^POS-24250]: **POS-24250.** Of the three levels of code, a family may use the framework, and a target the framework and its family, but never the other way round. *Scope:* The framework, the families and the targets. *Explained in:* [Adding a family of databases](databases/adding-a-family.md#your-family-implements-the-interfaces-that-the-framework-defines)
[^POS-13727]: **POS-13727.** A family must not use another family. *Scope:* Every family. *Explained in:* [Adding a family of databases](databases/adding-a-family.md#you-write-what-depends-on-your-data-model-or-query-language)
[^POS-64716]: **POS-64716.** A target may use another target of its family, and then must not copy its code, but replace only what differs. *Scope:* Every target, such as that of MariaDB, which uses MySQL's. A correction of the one then reaches the other. *Explained in:* [Adding a database](databases/adding-a-database.md#your-target-extends-a-similar-one-or-brings-every-part-itself), [MySQL and MariaDB: MySQL and MariaDB](databases/mysql-and-mariadb.md#mysql-and-mariadb), [MySQL and MariaDB: MariaDB is a separate target, and not an option of MySQL](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)

The ORM client, the query builder and extensions such as pgvector aren't the support for a database. They are packages outside the framework, and the ORM client for SQL databases is built on the SQL family ([Packages and layering](packages-and-layering.md)).

MongoDB belongs to a family of its own, *Mongo*.[^POS-62944] There is no family for document databases, because these share too little.[^POS-48261] Mongo has only one target. Family and target are kept apart all the same, so that a database that is compatible with MongoDB can get a target without a change to the family ([MongoDB](databases/mongodb.md)).[^POS-15132]

[^POS-48261]: **POS-48261.** There must be no common family for document databases. *Scope:* MongoDB belongs to the family Mongo. Another document database with a query language of its own, such as Firestore, needs another family, because document databases have too little in common. *Explained in:* [Glossary](../glossary.md#family)
[^POS-15132]: **POS-15132.** The family Mongo and the MongoDB target must be kept apart, although the family has only one target. *Scope:* A database that is compatible with MongoDB can then get a target without a change to the family.

## The target descriptor supplies a database's types, migration operations and capabilities

Whatever is true of the database itself, and has nothing to do with writing or sending a query, is in the target descriptor:[^POS-83521]

- **The types,** with their codecs. In the model, `email` is only a `String`. The PostgreSQL target stores this as `text`, and MySQL's as `varchar(191)`, which MySQL can index.
- **The kinds of objects that only this database has.** PostgreSQL has policies for *row-level security*, which say which rows a user of the database can see or change. The framework and the SQL family have no word for them. The target adds them to the contract and to migrations, through interfaces that every target and extension can use ([Row-level security on PostgreSQL](databases/row-level-security.md)).[^POS-67617]
- **How the schema is changed:** the operations of a migration, the *planner*, which works out which ones are needed, the *runner*, which carries them out, and the check whether a database satisfies a contract ([Migrations](migrations.md)).
- **What each version can do.** That PostgreSQL 17 has a feature is true with every adapter and every driver.[^POS-74677]

[^POS-67617]: **POS-67617.** A target must add the kinds of objects that only its database has through interfaces that every target and extension can use, and the framework and the family must have no word for them. *Scope:* Every such kind in the contract and in migrations, for example the policies for row-level security on PostgreSQL. *Explained in:* [Data contract](data-contract.md#the-contract-is-data-and-contains-no-code), [Adding a database](databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm), [Row-level security on PostgreSQL](databases/row-level-security.md), [Row-level security on PostgreSQL: Row-level security policies are part of the contract](databases/row-level-security.md#row-level-security-policies-are-part-of-the-contract)
[^POS-74677]: **POS-74677.** The target must declare which capabilities a database has, and its driver which ones a connection has. *Scope:* Every capability. The target's part is a table of versions beside its descriptor object, which itself has no field for capabilities. *Explained in:* [Glossary](../glossary.md#adapter), [Principles](../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Adding a database: The target descriptor describes your database to Prisma ORM](databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm), [Adding a database: Your target lists only the capabilities that its database has](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Capabilities](databases/capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections)

## The contract lists the capabilities that your application requires

A *[capability](../glossary.md#capability)* is a feature that not every SQL database, version or connection has.[^POS-39994] The contract lists those that your application requires, and Prisma ORM uses no others.[^POS-60726] [^POS-89958] PostgreSQL has `RETURNING`, for example, with which an `INSERT` returns the row that it has written, and MySQL doesn't. Such a difference concerns your application, because it may not get what it asks for.

[^POS-39994]: **POS-39994.** A feature that not every database or connection offers must be a capability. *Scope:* Every feature of a SQL database or its connection that Prisma ORM uses only where it exists. Operations and data types are none, and neither are the kinds of objects that a target itself adds to the contract, such as policies and extensions of PostgreSQL. Lists as columns and `@@check` do need a capability. A difference only in the words of a statement, which the adapter knows, is none either. *Explained in:* [Capabilities](databases/capabilities.md#capabilities), [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-60726]: **POS-60726.** The contract must list the capabilities that the application requires. *Scope:* Every contract for a SQL database. *Explained in:* [Glossary: Contract](../glossary.md#contract), [Glossary: Capability](../glossary.md#capability), [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Capabilities](databases/capabilities.md#capabilities)
[^POS-89958]: **POS-89958.** Prisma ORM must never use a feature in the hope that the database or the connection has it. *Scope:* Every feature that is a capability. If the contract doesn't list it, the ORM client takes another way or refuses the call, or a method doesn't exist. *Explained in:* [Adding a database](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans)

The key of a capability says who has to provide it.[^POS-26265] `db.returning` begins with `db.`, so it is up to the database, and the target descriptor declares it for each version.[^POS-74677] `conn.interactiveTransactions` means that a transaction can stay open over several statements. It begins with `conn.`, so it is up to the connection, and the driver declares it, because only the driver knows how it connects.[^POS-74677] Over HTTP, this isn't always possible.

[^POS-26265]: **POS-26265.** The key of a capability must begin with `db.` if the database has to provide it, and with `conn.` if the connection has to. *Scope:* Every capability that Prisma ORM publishes. A contract may contain a key with another beginning, and nothing checks it. *Explained in:* [Glossary](../glossary.md#capability), [The contents of contract.json](data-contract/contract-json.md#a-capabilitys-prefix-says-whether-the-database-or-the-connection-provides-it), [Capabilities: The target declares the database's capabilities, and the driver the connection's](databases/capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections), [Capabilities: The commands refuse a missing capability, and the client only warns](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)

You write the list yourself, and Prisma ORM adds nothing to it.[^POS-14665] Two lines are usually enough, because Prisma ORM supplies lists for the versions of each database and for each driver:[^POS-89890]

[^POS-14665]: **POS-14665.** Prisma ORM must never add a capability to those that the author of a contract has listed. *Scope:* Every contract. So every key in a message can be found in the author's own source. *Explained in:* [Glossary](../glossary.md#supplied-mixin), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Capabilities](databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)
[^POS-89890]: **POS-89890.** Prisma ORM must supply lists of capabilities, for versions of a database and for each driver, which the author of a contract can include. *Scope:* SQL databases, for example `postgres18` and `postgresDriver`. PostgreSQL has a list for each supported version. The others have one for their oldest supported version, and a further one only when a feature needs a newer version, so MySQL has only `mysql8_4`. *Explained in:* [Glossary: Capability](../glossary.md#capability), [Glossary: Supplied mixin](../glossary.md#supplied-mixin), [Data contract](data-contract.md#contract-emit-makes-the-contract-from-your-models), [Prisma Schema Language](data-contract/prisma-schema-language.md#you-list-the-required-capabilities-in-a-capabilities-block), [Capabilities](databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)

```prisma
capabilities {
  +mysql8_4
  +mysqlDriver
}
```

Before Prisma ORM *signs* a database, which means recording in it which contract it was checked against, it checks the version, and refuses if a required capability is missing.[^POS-88275] The client checks its connection. If something is missing there, creating the client is a type error where TypeScript knows the contract, and at run time, the client logs a warning ([Capabilities](databases/capabilities.md)).[^POS-61587]

[^POS-88275]: **POS-88275.** A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema. *Scope:* `db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473). *Explained in:* [Data contract](data-contract.md#the-signature-says-which-contract-a-database-was-checked-against), [Adding a database: Your target extends a similar one, or brings every part itself](databases/adding-a-database.md#your-target-extends-a-similar-one-or-brings-every-part-itself), [Adding a database: The target descriptor describes your database to Prisma ORM](databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm), [Adding a database: Your target lists only the capabilities that its database has](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Supported platforms](supported-platforms.md#a-new-capability-doesnt-raise-the-oldest-supported-version)
[^POS-61587]: **POS-61587.** The client must check the capabilities of its connection against the contract: if one is missing, creating the client is a type error, and at run time it logs a warning. *Scope:* Keys that begin with `conn.`, on SQL databases, when the client is first used. The type error needs TypeScript to know the type of the contract. The application can turn the warning off with `verifyContractSignature: false`. *Explained in:* [Glossary](../glossary.md#capability), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Capabilities: Capabilities](databases/capabilities.md#capabilities), [Capabilities: The commands refuse a missing capability, and the client only warns](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Runtime and middleware: Runtime and middleware](runtime-and-middleware.md#runtime-and-middleware), [Runtime and middleware: The client only warns if the database has a different contract](runtime-and-middleware.md#the-client-only-warns-if-the-database-has-a-different-contract), [Creating and closing a client](runtime-and-middleware/client.md#the-client-logs-to-the-console-by-default)

## If a capability isn't listed, the ORM client takes another way or refuses

The ORM client reads the list in the contract, and doesn't ask the database.[^POS-16049] So the way in which a call gets its result is settled before your application connects. (How many statements this takes can still depend on the data. An `include` over very many users takes several, for example.[^POS-85905]) In the example, the contracts for PostgreSQL and MySQL list different capabilities, so the plans differ, too:

[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Scope:* Every read and write of the ORM client on SQL databases. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Capabilities](databases/capabilities.md#capabilities), [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql), [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client](queries/orm-client.md#the-orm-client)
[^POS-85905]: **POS-85905.** If the ORM client can't load related records in the same statement, it must load each relation with a query of its own, for all parents together. *Scope:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement. If there are very many parents, a relation takes several statements. A prepared read with `include` is refused instead, because it is one statement. *Explained in:* [Capabilities](databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list), [Queries: The ORM client queries models and their relations](queries.md#the-orm-client-queries-models-and-their-relations), [Queries: One call of the ORM client can run several plans](queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client: `include` loads related records in the same statement if it can](queries/orm-client.md#include-loads-related-records-in-the-same-statement-if-it-can), [The ORM client: A read with several statements can see changes made in between](queries/orm-client.md#a-read-with-several-statements-can-see-changes-made-in-between)

| Capability in the contract | Contract for PostgreSQL | Contract for MySQL |
| --- | --- | --- |
| `db.insertOnConflictTarget`: the database can be told to react only to a conflict on certain columns | Listed. The plan says: if `email` is taken, update the role | Not listed, because MySQL lacks it. The plan says: if there is any conflict, update the role |
| `db.returning`: a statement can return the rows that it has written | Listed. The plan also asks for the user | Not listed, because MySQL lacks it. The ORM client makes a second plan, which reads the user by the email address[^POS-50893] |

[^POS-50893]: **POS-50893.** If the contract doesn't list a capability, the ORM client must do what was asked in another way, where there is one. *Scope:* Every call of the ORM client that would use the capability, such as a query of its own for each relation. The contract settles the way before the call, and it never depends on whether something has failed, so this is no silent fallback. Where there is no other way, the feature is refused. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Adding a database](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans)

Prisma ORM never uses a capability in the hope that it is there.[^POS-89958] If the contract doesn't list one, one of three things happens:

- **The ORM client takes another way.** The second plan of the example does what `RETURNING` would have done.[^POS-50893] If you have left out a capability that your database has, you have chosen this way. If your database lacks the capability, you haven't, and Prisma ORM must report it.[^POS-32237]
- **The ORM client refuses the call, if no other way is safe.**[^POS-35885] In the example, "any conflict" can only be one on `email`: the only other unique column is `id`, which the database generates. If `User` also had a unique `username`, MySQL would make somebody an admin who has the same `username` and another email address. So the ORM client then refuses the call on MySQL.[^POS-56711] The call fails when it is made, with an error that names the missing capability, `db.insertOnConflictTarget`. No version of MySQL provides it, so it doesn't help there to add it to the list.
- **A method doesn't exist.** With the *query builder*, you write each statement yourself, so the builder can't add a second one. Without `db.returning`, it has no method `returning()`, and TypeScript shows this while you type.[^POS-26766]

[^POS-32237]: **POS-32237.** If the ORM client takes another way because a capability is missing and nobody has chosen this, Prisma ORM must say so, through a structured warning or a guardrail. *Scope:* Every call of the ORM client on SQL databases. An author who has left out a capability that the database has, such as `db.jsonAgg`, has chosen it, so no warning is needed. *Explained in:* [Capabilities](databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)
[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Scope:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Explained in:* [Glossary](../glossary.md#capability), [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Principles: Explicit over implicit: no hidden queries, no silent fallbacks, no guesses](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Queries: The query builder writes one SQL statement from tables and columns](queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns), [Queries: One call of the ORM client can run several plans](queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-56711]: **POS-56711.** If the contract lacks `db.insertOnConflictTarget`, the ORM client must refuse an `upsert` when another unique key than the named one could be taken. *Scope:* Every SQL database, whether it lacks the capability, as MySQL and MariaDB do, or the author has left it out. A key that the database generates can't be taken. The ORM client knows only the unique indexes that the contract lists. *Explained in:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#neither-rolls-back-a-schema-change-and-an-upsert-matches-any-unique-key)
[^POS-26766]: **POS-26766.** Without `db.returning` in the contract, the query builder must have no method `returning()`. *Scope:* The query builder on SQL databases. It can't add a second statement by itself, and TypeScript shows this while the author types. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Adding a database](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has)

Where the types can't show that a feature is refused, you learn it from an error when the call is made.[^POS-35885]

The code that makes this choice asks for the capability, and not whether the database is MySQL.[^POS-72939] The capability is what the choice really depends on. So the same code is right for MariaDB, and for a database that somebody adds next year.

[^POS-72939]: **POS-72939.** What builds a query must go by the capabilities that the contract lists, and never by the name of the database. *Scope:* The ORM client, the query builder and every way to write queries that a package adds, wherever databases differ. *Explained in:* [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](runtime-and-middleware.md#the-runtime-opens-no-transaction-and-runs-no-migration-by-itself)

## The adapter turns each plan into exactly one statement

One plan becomes one statement, or on MongoDB one command.[^POS-90169] The adapter never makes two out of it, and doesn't change what it does.[^POS-83517] What needs two statements has two plans, as on MySQL. So whoever sees the plans, such as a middleware that logs them, knows what is sent.

[^POS-83517]: **POS-83517.** The adapter must neither change what the statement in a plan does nor make several statements of it. *Scope:* Every plan on every database. *Explained in:* [Adding a database](databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan), [Queries](queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand)

The adapter knows the words of its database.[^POS-25954] Many differences are only such words, and need no capability.[^POS-39994] From the plans of the example, the two adapters write these statements. The one for PostgreSQL is shortened at the end, where it lists the columns to return:

```sql
-- PostgreSQL
INSERT INTO "public"."User" ("email", "role") VALUES ($1, $2)
  ON CONFLICT ("email") DO UPDATE SET "role" = $3 RETURNING …

-- MySQL, the first of two statements
INSERT INTO `User` (`email`, `role`) VALUES (?1, ?2) AS `new`
  ON DUPLICATE KEY UPDATE `role` = ?3
```

**The same plan always becomes the same statement,** as long as the contract and the version of the adapter are the same.[^POS-33500] The adapter puts nothing into the text that changes by itself, such as the time or a random name.[^POS-61670] So tests can compare the exact SQL, equal queries can be recognized by a hash, and an agent can predict what will be sent ([ADR 016](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)).

[^POS-33500]: **POS-33500.** With the same contract and the same version of the adapter, the same query must always give the same statement. *Scope:* Every query on every database, also from a way to write queries that a package adds. *Explained in:* [Adding a database](databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan), [Plans, and new ways to write a query](queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-61670]: **POS-61670.** The adapter must put nothing into a statement that changes by itself, such as the time or a random name. *Scope:* Every adapter, so that tests can compare the exact text and equal queries can be recognized by a hash. *Explained in:* [Adding a database](databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan)

**On a SQL database, the adapter writes no value into the statement.** It writes a placeholder, such as `$1` or `?1`, and the email address is handed to the driver separately.[^POS-45191] How the driver gets both to the database is its own affair. On MySQL and MariaDB, the library behind it writes the values into the text, so your own SQL [must not change certain settings](databases/mysql-and-mariadb.md#neither-rolls-back-a-schema-change-and-an-upsert-matches-any-unique-key) ([ADR 155](../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)).[^POS-45191] [^POS-39439] The names of tables and columns are part of the statement. The adapter quotes them by fixed rules, so that a name can't be taken for SQL.[^POS-98066]

[^POS-45191]: **POS-45191.** The adapter must write no value of a query into the statement, but a placeholder, and the values must reach the driver separately. *Scope:* Values from the application, on SQL databases. How the driver gets them to the database is its own affair. *Explained in:* [Types and values](types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)
[^POS-39439]: **POS-39439.** SQL that the user writes, stored procedures and triggers must not change the settings by which a quoted text is read. *Scope:* MySQL and MariaDB, because a value of a query could then be read as SQL. *Explained in:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#neither-rolls-back-a-schema-change-and-an-upsert-matches-any-unique-key)
[^POS-98066]: **POS-98066.** The adapter must quote the names of tables and columns by fixed rules, so that a name can't be taken for SQL. *Scope:* Every adapter for a SQL database. *Explained in:* [Adding a database](databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan)

**The errors of all SQL databases reach your application in one form** ([Errors](errors.md)).[^POS-99698]

[^POS-99698]: **POS-99698.** The errors of a SQL database must reach the application in a form that is common to all SQL databases. *Scope:* Every SQL database: a query that fails there throws a `SqlQueryError` or a `SqlConnectionError`. An application on MongoDB doesn't get these two. *Explained in:* [Adding a database](databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection), [Errors](errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database)

## The driver manages connections and transactions

The driver opens and closes connections, and begins, commits and rolls back transactions.[^POS-25855] Other parts, such as the runtime, can hold a connection only if the driver has given it out.[^POS-25855] It uses a library for this, such as `pg`, but it is Prisma ORM's own, so the framework and the families don't depend on the library.[^POS-96953]

[^POS-96953]: **POS-96953.** The driver must be Prisma ORM's own layer in front of a database library, so that the framework and the families don't depend on this library. *Scope:* Every driver, for example in front of `pg`. Other parts of a target may use classes of the library, such as `ObjectId`, which the facade exports again.

The driver doesn't write a query or change what it says.[^POS-68567] It gets the finished statement from the adapter, by way of the runtime, which passes it on without looking into it.[^POS-37903] What a finished statement looks like is agreed between the adapter and the driver of a target.[^POS-10342] The driver for MySQL, for example, knows that `?1` is the first value, and gives its library the plain `?` that this library expects.

[^POS-68567]: **POS-68567.** The driver must not write a query or change what it says. *Scope:* Every driver. It may bring the statement into the form that its library expects, for example turn `?1` into `?` on MySQL.
[^POS-10342]: **POS-10342.** The form of a finished statement must be agreed only between the adapter and the driver of a target. *Scope:* Every target. No other part of Prisma ORM may rely on this form.

A transaction stays on one connection until it is committed or rolled back. On MySQL, the two statements of the example belong to one write, so the ORM client asks for a transaction.[^POS-91882] The runtime never adds one by itself.[^POS-80294] So an application that has such writes needs a driver that can keep a transaction open. One that can't doesn't fit it.[^POS-695143]

[^POS-91882]: **POS-91882.** The ORM client must run all statements of one write in one transaction, together with the reads for its result. *Scope:* Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left. *Explained in:* [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client](queries/orm-client.md#a-write-is-stored-as-a-whole-or-not-at-all), [Runtime and middleware](runtime-and-middleware.md#the-runtime-opens-no-transaction-and-runs-no-migration-by-itself)
[^POS-80294]: **POS-80294.** The runtime must never add a transaction by itself. *Scope:* Every query. The ORM client asks for one if a write takes several statements. *Explained in:* [Runtime and middleware](runtime-and-middleware.md#the-runtime-opens-no-transaction-and-runs-no-migration-by-itself)
[^POS-695143]: **POS-695143.** An application with writes that take several statements needs a driver that can keep a transaction open. *Scope:* SQL databases, for example an upsert on MySQL, for which the ORM client asks for a transaction. No document says what happens to such writes with another driver. *Explained in:* [Adding a database](databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has)

The driver also decides how many queries can run at the same time.[^POS-62665] With a pool of connections, it is several. With a single connection, the next query waits or is refused. Over HTTP, each query is a request of its own.

[^POS-62665]: **POS-62665.** The driver must decide how many queries can run at the same time. *Scope:* Every driver. With a pool, it is several, with a single connection the next query waits or is refused, and over HTTP each query is a request of its own.

## Differences between databases belong in the target or the family

The adapter has the words of a statement, the target descriptor the facts about the database, the driver the way to it, and the family the data model and the query language:

| What differs | Where it is written | Example |
| --- | --- | --- |
| Only the words of a statement[^POS-25954], or the form in which a database describes its tables | the adapter | `ON CONFLICT` and `ON DUPLICATE KEY UPDATE`. MariaDB says `int(11)` where MySQL says `int` |
| A fact about the database: its types, its kinds of objects, how its schema is changed, what each version can do[^POS-83521] | the target descriptor | `email` is `text` on PostgreSQL and `varchar(191)` on MySQL |
| How the database is reached: connections, transactions[^POS-25855], the limits of the way there[^POS-16326] | the driver | A transaction can't always stay open over HTTP |
| The data model or the query language[^POS-62944] | the family | A plan is a syntax tree for SQL, and a command for MongoDB |

[^POS-16326]: **POS-16326.** The driver must deal with the limits of the way to the database: it sends in portions or compresses, or reports an error that Prisma ORM's errors can express. *Scope:* Every driver, for example with the largest request that an HTTP proxy lets through. *Explained in:* [Adding a database](databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection)

A feature usually touches several of these places. For `RETURNING`, the SQL family lets a plan ask for the written rows. The target descriptors say that PostgreSQL has the feature and MySQL doesn't. PostgreSQL's adapter writes the word `RETURNING`. And the ORM client reads in the contract whether it needs a second plan. The framework doesn't know what `RETURNING` is.

Code that builds a query says what the query is to do, and leaves the words to the adapter.[^POS-35685] What it needs from an extension, it gets through the functions that the extension exports, and never by looking for its name.[^POS-19068]

[^POS-35685]: **POS-35685.** The ORM client and the query builder must not decide for themselves how a certain database is to be treated. *Scope:* Every query on every database. What builds a query doesn't have to know how a database wants its SQL. *Explained in:* [Queries](queries.md#every-query-passes-your-middleware-however-you-write-it), [Plans, and new ways to write a query](queries/plans.md#the-runtime-turns-a-query-plan-into-an-execution-plan)
[^POS-19068]: **POS-19068.** Query code that needs something from an extension must use the functions that the extension exports, and never look for the extension's name. *Scope:* All code that builds queries.

## PostgreSQL's target is the reference that the others follow

The other targets follow the patterns of PostgreSQL's[^POS-12533], and are meant to support all its features, except where the database itself prevents it, or where another way is more idiomatic there.[^PRI-784739] This is an aim, and no list of what is there. If you move from PostgreSQL to another database, this is what stays and what changes:

| | On another SQL database | On MongoDB |
| --- | --- | --- |
| Models | Stay, if they use only what the new database has. A list as a column, for example, needs a [capability](databases/capabilities.md)[^POS-39994] | Have the same form, with [types and ids](types-and-values.md) of MongoDB |
| Calls of the ORM client | Mostly stay, such as the `upsert`.[^PRI-784739] `public` is left out | Are [symmetrical, and not identical](queries/mongodb.md)[^POS-62198] |
| The type of a column | Can differ, as `text` and `varchar(191)` for `email` | Is one of MongoDB's own |
| A missing capability | Another way, or a refused call. The [reference](../../reference/capabilities.md) has the list for each database | MongoDB has no capabilities[^POS-351758] |
| Raw SQL | You check it yourself, because Prisma ORM doesn't read it[^POS-170154] | Has to be written anew |
| The contract | Is emitted again, because it names its target[^POS-250569] | Is emitted again |
| Existing migrations | Stay only if both targets write the same `storage`, as MySQL's and MariaDB's do ([ADR 332](../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md))[^POS-559338] [^POS-960025] | Don't fit |

[^POS-62198]: **POS-62198.** The calls of the ORM client for MongoDB must be symmetrical to those on SQL databases, and not identical. *Scope:* The ORM client for MongoDB. Its calls are chained in the same way, and some take other arguments. *Explained in:* [MongoDB](databases/mongodb.md#the-orm-client-works-much-as-on-sql-with-mongodbs-own-operations), [Queries](queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](queries/mongodb.md#the-orm-client-works-much-as-on-sql-databases)
[^POS-351758]: **POS-351758.** MongoDB has no capabilities. *Scope:* Contracts for MongoDB list none, and neither a command nor the client checks any. What MongoDB can't do is refused by the types or by an error of its own.
[^POS-170154]: **POS-170154.** Whoever moves an application to another database has to check its raw SQL. *Scope:* A move between two SQL databases, because Prisma ORM doesn't read raw SQL and reports nothing. For MongoDB, it has to be written anew.
[^POS-250569]: **POS-250569.** Whoever moves an application to another database has to emit its contract again. *Scope:* Every move, also between MySQL and MariaDB. Its models can stay only if they use what the new database has, the type of a column can change, and the calls leave out `public` where the new database has no schemas. For raw SQL and the migrations, there are POS-170154 and POS-559338. *Explained in:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)
[^POS-559338]: **POS-559338.** Whoever moves an application to another database can keep its migrations only if both targets write the same section `storage` into the contract. *Scope:* MySQL's and MariaDB's do. The migrations for another SQL database, or for MongoDB, don't fit. *Explained in:* [Adding a database](databases/adding-a-database.md#a-target-that-extends-another-replaces-only-what-differs)
[^POS-960025]: **POS-960025.** A target may write the same section `storage` as another one only if its database can run the migrations that the other one plans, and the other way round. *Scope:* Every target. It concerns one that takes over the types and the serializer of another, as MariaDB's does with MySQL's: `db migrate` then applies the migrations of the one on the database of the other. *Explained in:* [Adding a database](databases/adding-a-database.md#a-target-that-extends-another-replaces-only-what-differs)

[MySQL and MariaDB](databases/mysql-and-mariadb.md) and [MongoDB](databases/mongodb.md) have what is particular to these databases. SQLite has no page of its own.

## You usually import one package, such as `@prisma/orm-mysql`

The *[facade](../glossary.md#facade)* of a database is a single package that has already put the target descriptor, the adapter and the driver together:[^POS-46241]

[^POS-46241]: **POS-46241.** The facade of a database must put its target descriptor, adapter and driver together, so that an application imports a single package. *Scope:* Every database, for example `@prisma/orm-mysql`. The exception is an application that replaces a part of its target (POS-838600). *Explained in:* [Glossary](../glossary.md#facade), [Adding a database: Adding a database](databases/adding-a-database.md#adding-a-database), [Adding a database: Applications usually import Prisma ORM from your facade](databases/adding-a-database.md#applications-usually-import-prisma-orm-from-your-facade)

```ts
import mysql from '@prisma/orm-mysql/runtime';

const db = mysql({ contract, url });
```

Prisma ORM doesn't detect your database.[^POS-94082] You name it in two files: `prisma.config.ts`, for commands such as `db migrate`, and the file that creates the client, for queries. They import different parts of the facade, so your application doesn't load the code for migrations.[^POS-84914]

[^POS-94082]: **POS-94082.** Prisma ORM must not detect which database an application uses: `prisma.config.ts` names it for the commands, and the file that creates the client for queries. *Scope:* Every application.
[^POS-84914]: **POS-84914.** An application that only runs queries must not load the code for migrations. *Scope:* Every facade. The control plane and the execution plane import different parts of it. *Explained in:* [Adding a database](databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two)

Parts of different databases can't be combined: an adapter for PostgreSQL with the target descriptor of MySQL is a type error.[^POS-88731] The contract also names its target, as in `"target": "mysql"`.[^POS-36459] If you give this contract to `postgres()`, the client refuses it.[^POS-93258]

[^POS-88731]: **POS-88731.** Parts of different databases must not be combinable: this must be a type error. *Scope:* Target descriptors, adapters and drivers, whose descriptors name their target by an ID with a literal type. *Explained in:* [Adding a database](databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two)
[^POS-36459]: **POS-36459.** The contract must name its target. *Scope:* Every contract. MySQL and MariaDB are two targets. *Explained in:* [Principles](../principles.md#prisma-orm-must-speak-in-your-applications-terms-not-the-databases), [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)
[^POS-93258]: **POS-93258.** A client and every command must refuse a contract that names another target than their own. *Scope:* Every client, and every command for the contract of the application and those of its extensions. This says nothing about the snapshots of contracts in migrations. *Explained in:* [The contents of contract.json](data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes), [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)

The contract doesn't name an adapter or a driver.[^POS-96624] So you can change to another driver, such as one that reaches PostgreSQL over HTTP, with the same contract, if this driver provides all that the contract requires of a connection.[^POS-96624] [^POS-97604] Otherwise you have to change the list first.[^POS-52242] To pass a part of your own in, you connect the parts yourself, without the facade[^POS-838600] ([What a published package contains](packages-and-layering/published-packages.md#with-your-own-adapter-you-assemble-the-client-yourself), [ADR 151](../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md), [ADR 152](../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)).

[^POS-96624]: **POS-96624.** The contract must not name an adapter or a driver. *Scope:* Every contract. An application can change to another driver with the same contract if this driver provides what the contract requires of a connection.
[^POS-97604]: **POS-97604.** An application must be able to change its driver and keep its contract, if the new driver provides what the contract requires of a connection. *Scope:* Every driver for the same database. *Explained in:* [Supported platforms](supported-platforms.md#an-application-loads-prisma-orm-as-plain-javascript-without-a-native-binary)
[^POS-52242]: **POS-52242.** If an application changes to a connection that provides less, the author has to change the list in the contract, and the database has to be signed again. *Scope:* Every contract for a SQL database, because the contract signature also covers the list. *Explained in:* [Capabilities](databases/capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections)
[^POS-838600]: **POS-838600.** An application that replaces a part of its target, such as the driver, has to connect the parts itself, without the facade. *Scope:* Every database, for the commands and for the client. It also names the modules for generated files (POS-83322).

## Another database needs a new target, and sometimes a new family

Anyone can add a target, in packages of their own, with the same interfaces as those that Prisma maintains ([Extensions](extensions.md)).[^POS-80792] The framework stays as it is.[^POS-75993] How much there is to write depends on the database:

[^POS-80792]: **POS-80792.** A target that somebody else writes must implement the same interfaces as those that Prisma maintains, and stand in packages of its own. *Scope:* Every target, so that anyone can add one. *Explained in:* [Adding a database](databases/adding-a-database.md#adding-a-database)

- **If it resembles one of its family that has a target, only the differences are written.**[^POS-64716] MariaDB descends from MySQL. Its target uses MySQL's, without copying it, and replaces single values and methods. In an `upsert`, for example, MySQL's adapter names the new row `new`, and MariaDB's doesn't, because MariaDB doesn't accept a name there.[^POS-83199] MariaDB still has a target of its own, so that a contract says for which of the two databases it was made ([MySQL and MariaDB](databases/mysql-and-mariadb.md)).[^POS-83930]
- **Another SQL database needs a full target,**[^POS-40031] and uses the SQL family.
- **A database with another data model or query language also needs [a family](databases/adding-a-family.md).**[^POS-75993] MongoDB was added in this way, although it has documents instead of rows, and no foreign keys. In its contract, only the part on storage has another form than for a SQL database.[^POS-86568]

[^POS-83199]: **POS-83199.** In an upsert, MySQL's adapter must read the values of the new row with the name `new`, and MariaDB's with `VALUES()`. *Scope:* Every upsert on the two databases, because MariaDB doesn't accept a name there. *Explained in:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadbs-target-differs-in-statements-capabilities-and-how-it-reads-schemas)
[^POS-83930]: **POS-83930.** MariaDB must have a target of its own, and not be an option of MySQL's. *Scope:* Every project on MariaDB, so that the contract says for which of the two databases it was made. *Explained in:* [MySQL and MariaDB](databases/mysql-and-mariadb.md), [MySQL and MariaDB: MariaDB is a separate target, and not an option of MySQL](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)
[^POS-40031]: **POS-40031.** A full target must provide every part that the framework and the SQL family ask of it, and a facade. *Scope:* Every SQL database that doesn't build on another target. The parts are types and codecs; the capabilities of each version, with `databaseCapabilitiesNotProvided`; a `ContractSerializer`, a `MigrationPlanner` with the operations, a `MigrationRunner`, a `SqlOperationsReader` for saved migrations and a `SchemaVerifier`; the tables that Prisma ORM keeps for itself, as `contractSpace`; an adapter for queries (`Adapter`) and one for the commands (`SqlControlAdapter`); a driver (`SqlDriver`), which may also pass on an `EXPLAIN`; the errors of the database in the common form; and tests of the exact statements and of the form of the `EXPLAIN`. *Explained in:* [Adding a database: Your target extends a similar one, or brings every part itself](databases/adding-a-database.md#your-target-extends-a-similar-one-or-brings-every-part-itself), [Adding a database: The adapter always writes the same statement for the same plan](databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan)
[^POS-86568]: **POS-86568.** Only the part of a contract on storage may have another form for another family. *Scope:* Every contract. A tool can read the models of any contract without knowing the database. *Explained in:* [Data contract](data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored), [The contents of contract.json](data-contract/contract-json.md#contractjson-has-separate-sections-for-models-storage-and-capabilities), [Adding a family of databases](databases/adding-a-family.md#you-write-what-depends-on-your-data-model-or-query-language), [MongoDB](databases/mongodb.md#mongodb)

[Adding a database](databases/adding-a-database.md) says what there is to write, and in which order.

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Adding a database](databases/adding-a-database.md): How you add support for a SQL database to Prisma ORM: for each part of a target, the interface that you implement, where it goes, and which test shows that it is right. Also how a target extends another one, which packages you publish, and what no document answers. For example: a driver is created without the address of a database, and gets it later. What the parts are for is explained on Databases, and what a database with another query language needs is on "Adding a family of databases".
- [Adding a family of databases](databases/adding-a-family.md): What you write if you add support for a database whose data model or query language no family of Prisma ORM has: what comes with the framework and what doesn't, which interfaces a family implements, how contracts are made and read, how your package is named, and what no document answers. For example: a family can't take over the ORM client of another one. The parts of a target are explained on "Adding a database".
- [Capabilities](databases/capabilities.md): What a capability is, who declares it, how you list what your contract requires, and when the list is checked against the database and the connection. For example: a list for a version of a database doesn't change within a major version of Prisma ORM. What a query does if a capability is missing is explained on Databases, and all keys are in the capabilities reference.
- [MongoDB](databases/mongodb.md): How a database with documents instead of rows fits into the design of Prisma ORM: which data stands together in one document, how the contract is enforced in MongoDB, what the application has to do itself, and how migrations run without transactions for the schema. For example: Prisma ORM doesn't enforce referential integrity on MongoDB. What queries can express belongs to "Queries on MongoDB", and which versions are supported to "Supported platforms".
- [MySQL and MariaDB](databases/mysql-and-mariadb.md): How the MariaDB target reuses MySQL's, what differs between the two and in which part each difference stands, and what is the same for both. For example: MariaDB has a target of its own, and isn't an option of MySQL's. How the two differ from other databases in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
- [Row-level security on PostgreSQL](databases/row-level-security.md): How an application states in its contract who may see or change which rows of a table on PostgreSQL, how Prisma ORM compares these policies with those in the database, and when it removes one. For example: policies are compared by a name that contains a hash of their content. It also shows how a target adds a kind of object for which the framework has no word. Supabase's roles belong to "Extensions".

**ADR**

- [ADR 016: Adapter SPI for lowering relational AST](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)
- [ADR 150: Family‑Agnostic CLI and Pack Entry Points](../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)
- [ADR 151: Control Plane Descriptors and Instances](../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md)
- [ADR 152: Execution Plane Descriptors and Instances](../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)
- [ADR 159: Runtime Driver Lifecycle (Instantiation vs Binding vs Connection)](../../architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)
- [ADR 204: Domain actions vs composable primitives in the control plane](../../architecture%20docs/adrs/ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md)
- [ADR 205: Postgres cast emission is adapter policy, codec metadata stays descriptive](../../architecture%20docs/adrs/ADR%20205%20-%20SQL%20cast%20emission%20is%20adapter%20policy.md)
- [ADR 207: Family-instance capability views for the framework CLI](../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)
- [ADR 219: Database driver coupling: framework owns user-facing types; driver is a single-major peer dependency](../../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md)

**Design Doc**

- [Adapters & Targets](../../architecture%20docs/subsystems/5.%20Adapters%20%26%20Targets.md): Decides what target, adapter, driver and runtime each have to do and may not do, how capabilities are declared and checked, where `Temporal` comes from, and how Prisma compares and plans row-level security on PostgreSQL. Explains the interfaces, how a query runs, MongoDB, and how to add a database. Its code samples and the part on MongoDB are partly out of date.

**Pages of other subjects that concern this one**

- [ADR 026: Conformance Kit & Certification Levels](../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md) (Extensions): An official test kit is meant to prove that a community adapter for a database works, with three levels. L0 runs plans, L1 also supports migrations, and L2 adds advanced features. Every required test of a level has to pass, and an adapter publishes its result in a manifest.
- [ADR 155: Driver/Codec boundary value representation and responsibilities](../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md) (Types and values): The adapter writes the SQL with its casts, codecs convert values, and the driver delivers both separately. Nothing above the driver writes a value into SQL, and the SQL never depends on a value. Codecs don't rely on how a driver's library parses values: on PostgreSQL, queries get the server's text. A column whose data type isn't its codec's is refused when the contract is built.
- [ADR 223: Target-owned default namespace](../../architecture%20docs/adrs/ADR%20223%20-%20Target-owned%20default%20namespace.md) (Data contract): Each target declares on its descriptor in which namespace a model lands if its author names none: `public` on PostgreSQL, and `unbound` on all others. No shared code names a database for this. Only authoring reads the value. At run time, a name without a namespace resolves only if the contract has a single one, and otherwise there is an error, never a guess.
- [ADR 261: Row locks are a select clause named after the SQL, with one capability per strength or option](../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL%2C%20with%20one%20capability%20per%20strength%20or%20option.md) (Queries): A read can lock its rows with `forUpdate()`, `forNoKeyUpdate()`, `forShare()` or `forKeyShare()`, with `nowait` or `skipLocked`. Each exists only if the contract requires its capability. The ORM client locks only the model's own rows. A lock with `include()`, `distinct()` or grouping is refused before anything is sent. An adapter writes a lock or refuses it.
- [ADR 278: Each database's packages live in one folder](../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md) (Packages and layering): The target, adapter, driver, test kit and facade of a database are packages in `packages/3-targets/<db>/`. Their folders are numbered, and a package imports only from lower numbers, which CI checks. Code shared by several databases stands in `0-shared/`. MariaDB stands inside `mysql/`. Extension packs stay in `packages/3-extensions/`, also if they work with only one database.
- [ADR 325: `init` gets everything about a database from its facade](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md) (Command line): `prisma orm init` installs the package for the chosen database first, and gets from its `init` entry point all that differs by database: starter contract, `db.ts`, drivers and more. The command line holds no templates. Any package can be named, but one outside our short list needs the keyword `prisma-orm-extension`. Our packages are installed at versions that fit the running one.
- [ADR 335: A contract lists the capabilities it requires](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) (Data contract): The author of a SQL contract lists every capability it requires, from lists such as `postgres17` and `postgresDriver`. Nothing is added, and there is no default. `db sign` and the migration commands refuse a database that lacks one. The client checks only its connection, and warns. A feature whose capability isn't listed is unavailable. A published list doesn't change within a major version.
- [ADR 337: A SQL driver does not resend a statement after its connection fails](../../architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md) (Runtime and middleware): If a connection fails or an answer takes too long, no SQL driver sends the statement again, because the server may have run it already. The caller gets the error, and an application that wants a retry repeats its own unit of work. Instead, a driver with a pool checks a connection that sat idle before it uses it, and this can't be switched off. MongoDB's driver does resend, by its own protocol.
- [ADR 339: Each target has a contract space for Prisma's own tables](../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md) (Migrations): Prisma's own tables in a user's database change by migrations that the installed package brings. Commands that change a database, such as `db migrate`, apply these first, even if the command is then refused. Commands that only read never do, and report outdated tables. Within a major version, such migrations only add. Hashes that were released never change, so every later release recognises them.
- [ADR 344: Storing contracts in the database is a family capability that a project setting controls](../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md) (Migrations): On PostgreSQL, each applied migration also stores its end contract in the database, before its row in the ledger, so that Prisma Studio can show what changed. `db.ledgerContracts: false` switches this off. `true` makes a command refuse if the database can't do it. Support is optional for each database's code, and readers must cope with a missing contract.

<!-- recall:end -->
