---
type: Subject Page
title: "Databases"
description: "How Prisma ORM works with databases that differ: what a database target consists of, what a family is, how a query finds out what a database can do, who writes the statement and who sends it, and what somebody has to write to add a database. For example: the adapter writes the SQL, and no shared code asks which database it is working with. How a database differs in one respect, such as its migrations, belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
x-presents: [POS-25954, POS-28075]
x-belongs-to: /design/overview.md
---

# Databases

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Prisma ORM works with PostgreSQL, MySQL, MariaDB, SQLite and MongoDB. For each of them, it has a *[target](../glossary.md#target)*: the code that supports this one database. All other code is shared. It works through the target, and doesn't know which database it is working with.[^POS-28075] So somebody can add a database without changing the shared code.[^POS-75993]

[^POS-28075]: **POS-28075.** Shared code must call an interface that each target implements, and never ask which database it is working with. *Applies to:* The framework and the families. Asking the adapter for the name of its database, and then deciding in the shared code, is the same mistake. *Why:* [Packages and layering](packages-and-layering.md#the-framework-and-the-families-call-targets-through-interfaces)
[^POS-75993]: **POS-75993.** It must be possible to add a database without changing the framework. *Applies to:* Every database. If it has the data model and query language of a family, the family stays as it is, too, and only a target is added. Otherwise it also needs a family. *Why:* [Packages and layering](packages-and-layering.md#an-extension-is-built-on-the-platform-packages)

This page follows one call of the *ORM client*, the part of Prisma ORM with which an application queries its models. The application keeps users in a SQL database, and no two of them have the same email address:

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

From these models, Prisma ORM makes the *[contract](../glossary.md#contract)*, a file that describes the data that the application needs ([Data contract](data-contract.md)). All other parts work from this file.[^POS-76997]

[^POS-76997]: **POS-76997.** All other parts of Prisma ORM must work from the contract, and take from it what they know of the application's data. *Applies to:* Queries, migrations, checks of a database and tools. Tools read the emitted file, and a client can also get the value that `defineContract` returns. *Why:* [Data contract](data-contract.md#data-contract)

The call creates a user with a certain email address, or makes the existing one an admin. It returns the user in both cases:

```ts
const user = await db.orm.User.upsert({
  create: { email, role: 'USER' },
  update: { role: 'ADMIN' },
  conflictOn: ['email'],
});
```

An application writes this on MySQL and on SQLite. On PostgreSQL, a database can have several schemas, so the application names the schema as well: `db.orm.public.User`.[^POS-66817] The rest of the call is the same. But PostgreSQL and MySQL need different SQL for it, and MySQL even needs two statements.

[^POS-66817]: **POS-66817.** On PostgreSQL, a query must always name the schema of a table, even if the contract has only one. *Applies to:* Every query in the ORM client and the query builder on PostgreSQL, such as `db.sql.public.users`. *Why:* [Data contract](data-contract.md#two-models-can-have-the-same-name-in-different-namespaces), [Plans, and new ways to write a query](queries/plans.md#the-schema-of-a-table-is-chosen-when-the-query-is-written-and-never-looked-up-again)

## A database target consists of a target descriptor, an adapter and a driver

Each of the three has one task:[^POS-57191]

[^POS-57191]: **POS-57191.** A database target must consist of a target descriptor, an adapter and a driver, kept separate so that one can be exchanged. *Applies to:* Every target. An application that reaches PostgreSQL over HTTP, for example, uses another driver with the same target descriptor and adapter. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#target-descriptor-adapter-and-driver-in-detail), [Supported platforms](supported-platforms.md#the-driver-connects-to-the-database-and-declares-the-connections-capabilities)

- The *target descriptor* describes the database: its types, the kinds of objects in it, how its schema is changed, and what each of its versions can do.[^POS-83521]
- The *[adapter](../glossary.md#adapter)* writes statements in the language of the database.[^POS-25954]
- The *[driver](../glossary.md#driver)* connects to the database, sends the statements, and receives the rows.[^POS-25855]

[^POS-83521]: **POS-83521.** The target descriptor must say everything that is true of the database itself: its types with their codecs, the kinds of objects in it, how its schema is changed, and what each of its versions can do. *Applies to:* Every target. The target descriptor here is the whole part that describes the database, and not only the descriptor object. What has to do with writing or sending a query belongs to the adapter and the driver.
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Applies to:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Why:* [Command line](command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves), [Queries](queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [The ORM client](queries/orm-client.md#the-orm-client), [Plans, and new ways to write a query](queries/plans.md), [Plans, and new ways to write a query: A new way to write queries is free in its form, but its plans follow the rules of all plans](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-25855]: **POS-25855.** Only the driver may connect to the database, send statements, and begin, commit or roll back transactions. *Applies to:* Every target. An application may give the driver a pool or a client of the database library that it has created itself, if this driver accepts one. Others can hold a connection, such as the runtime, an extension that extends it, or an application with `db.runtime().connection()`. But it is always one that the driver has given out, and everything that is sent on it goes through the driver. There are two exceptions: on MongoDB, the adapter for the commands works directly with the `Db` that the driver holds, and `prisma orm init --probe-db` reads the version of the server through a connection of its own. *Why:* [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it), [Supported platforms](supported-platforms.md#the-driver-connects-to-the-database-and-declares-the-connections-capabilities)

A query passes through them like this:

```mermaid
flowchart LR
  O["ORM client"] -- plan --> R["Runtime"]
  R -- plan --> A["Adapter"]
  A -- statement --> R
  R -- "statement, values" --> D["Driver"]
  D <--> DB[("Database")]
  D -- rows --> R
```

The ORM client turns the call into a *[plan](../glossary.md#plan)*, which says what a single statement is to do. The *runtime*, the part of Prisma ORM that runs queries, has the adapter write this statement, and hands it to the driver.[^POS-37903] *[Codecs](../glossary.md#codec)* convert the values, in both directions: the email address on its way to the database, and the columns of the user on the way back.[^POS-23866]

[^POS-37903]: **POS-37903.** The runtime must have the adapter write the statement of a plan, and pass it on to the driver without looking into it. *Applies to:* Every query on every database that no middleware stops or answers itself. On SQL databases, the statement of a prepared query is written only once, when it is prepared. On MongoDB, the adapter then writes it without its values, and puts these in at each run, before which the runtime checks the values of `$limit` and `$skip`.
[^POS-23866]: **POS-23866.** Codecs must convert the values between the application and the database, in both directions. *Applies to:* Every query on SQL databases, and on MongoDB the ORM client, the parameters of prepared statements, and those results of the query builder whose fields come unchanged from the contract. A computed field, and a row after a stage that reshapes it, such as `group`, reach the application as MongoDB's driver gives them, and so does the result of a raw command. Values that are written directly into MongoDB's query builder or a raw command are sent as they are, unless the author wraps them in a `MongoParamRef` with a codec. On SQL databases, a result column without a codec, such as some computed ones, reaches the application as the driver gives it, on PostgreSQL as the database's text. *Why:* [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it), [Types and values: Types and values](types-and-values.md#types-and-values), [Types and values: The codec converts each value on its way to the database and back](types-and-values.md#the-codec-converts-each-value-on-its-way-to-the-database-and-back)

The parts are separate, so that one can be exchanged.[^POS-57191] An application that reaches its PostgreSQL over HTTP, for example, uses another driver, and keeps the target descriptor and the adapter.

## The SQL databases share one family, and MongoDB has its own

PostgreSQL, MySQL, MariaDB and SQLite all store rows in tables, and are queried in SQL. They form the *SQL [family](../glossary.md#family)*.[^POS-62944] What follows from tables and SQL is written once, in the code of the family: how a contract describes tables, how a plan represents an `INSERT` or a `SELECT`, and the interfaces that each adapter and each driver of the family implements.[^POS-42177] A target adds only what its own database has.[^POS-42177]

[^POS-62944]: **POS-62944.** Databases with the same data model and query language must belong to one family. *Applies to:* PostgreSQL, MySQL, MariaDB and SQLite form the SQL family. MongoDB belongs to the family Mongo.
[^POS-42177]: **POS-42177.** What several databases of a family have in common must be written once, in the shared code, and a target must add only what its own database has. *Applies to:* Every family. For the SQL family, this is what follows from tables and SQL: how a contract describes tables, how a plan represents a statement, and the interfaces of adapters and drivers. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#a-family-has-layers-for-contracts-for-plans-and-for-running-queries)

So there are three levels of code:

1. The *framework* serves all databases. It knows no database and no query language.[^POS-19607]
2. A family knows one data model and one query language.
3. A target knows one database.

[^POS-19607]: **POS-19607.** The framework must know no database and no query language. *Applies to:* All code of the framework, which serves every database.

For a target, the first two are the *shared code*. Each level can use the ones before it, and never one after it.[^POS-24250] A family doesn't use another family.[^POS-13727] A target can use another target of its family, as MariaDB's does with [MySQL's](#the-mariadb-target-extends-the-mysql-target) ([Packages and layering](packages-and-layering.md)).[^POS-64716]

[^POS-24250]: **POS-24250.** Of the three levels of code, a family may use the framework, and a target the framework and its family, but never the other way round. *Applies to:* The framework, the families and the targets.
[^POS-13727]: **POS-13727.** A family must not use another family. *Applies to:* Every family.
[^POS-64716]: **POS-64716.** A target may use another target of its family, and then must not copy its code, but replace only what differs. *Applies to:* Every target, such as that of MariaDB, which uses MySQL's. A correction of the one then reaches the other. *Why:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#mysql-and-mariadb)

MongoDB belongs to a family of its own, *Mongo*.[^POS-62944] There is no family for document databases, because these share too little.[^POS-48261] MongoDB and Firestore, for example, have different query languages and organize their data differently, so Firestore would need another family. Mongo has only one target today. Family and target are kept apart all the same, so that a database that is compatible with MongoDB can get a target without a change to the family ([MongoDB](databases/mongodb.md)).[^POS-15132]

[^POS-48261]: **POS-48261.** There must be no common family for document databases. *Applies to:* MongoDB belongs to the family Mongo. Another document database with a query language of its own, such as Firestore, needs another family.
[^POS-15132]: **POS-15132.** The family Mongo and the MongoDB target must be kept apart, although the family has only one target. *Applies to:* A database that is compatible with MongoDB can then get a target without a change to the family.

## The target descriptor supplies a database's types, migration operations and capabilities

It is the place for everything that is true of the database itself, and has nothing to do with writing or sending a query:[^POS-83521]

- **The types,** with their codecs. In the model, `email` is only a `String`. The PostgreSQL target stores this as `text`, and MySQL's as `varchar(191)`, which MySQL can index.
- **The kinds of objects that only this database has.** PostgreSQL has policies for *row-level security*, which say which rows a user of the database can see or change. The framework and the SQL family have no word for them.[^POS-67617] The target adds them to the contract and to migrations, through interfaces that every target and extension can use ([PostgreSQL](databases/postgresql.md)).[^POS-67617]
- **How the schema is changed:** the operations of a migration, the *planner*, which works out which ones are needed, the *runner*, which carries them out, and the check whether a database satisfies a contract ([Migrations](migrations.md)).
- **The features of each version.** That PostgreSQL 17 can do something is true with every adapter and every driver.[^POS-74677]

[^POS-67617]: **POS-67617.** A target must add the kinds of objects that only its database has through interfaces that every target and extension can use, and the framework and the family must have no word for them. *Applies to:* Every such kind in the contract and in migrations, for example the policies for row-level security on PostgreSQL. *Why:* [Data contract](data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [PostgreSQL](databases/postgresql.md), [PostgreSQL: Row-level security policies are part of the contract, and only the PostgreSQL target interprets them](databases/postgresql.md#row-level-security-policies-are-part-of-the-contract-and-only-the-postgresql-target-interprets-them)
[^POS-74677]: **POS-74677.** The target must declare which capabilities a database has, and its driver which ones a connection has. *Applies to:* Every capability. The target's part is a table of versions beside its descriptor object, which itself has no field for capabilities. *Why:* [Capabilities](databases/capabilities.md#the-target-descriptor-declares-the-capabilities-of-a-database-and-the-driver-those-of-a-connection), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it), [Supported platforms](supported-platforms.md#the-driver-connects-to-the-database-and-declares-the-connections-capabilities)

## The contract lists the capabilities that the application requires, such as `RETURNING`

Some features exist only in some databases or versions, or only over some connections. PostgreSQL has `RETURNING`, for example, with which an `INSERT` returns the row that it has written. MySQL doesn't have it. Prisma ORM calls such a feature a *[capability](../glossary.md#capability)*.[^POS-39994] A version of a database or a connection *provides* it, and a contract *requires* it.

[^POS-39994]: **POS-39994.** A feature that not every database or connection offers must be a capability. *Applies to:* Every feature of a SQL database or its connection that Prisma ORM uses only where it exists. Operations and data types are none, and neither are the kinds of objects that a target itself adds to the contract, such as policies and extensions of PostgreSQL. Lists as columns and `@@check` do need a capability. A difference only in the words of a statement, which the adapter knows, is none either. *Why:* [Data contract: The team lists the required capabilities, and Prisma ORM adds none](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Data contract: Targets and extensions can add column types and database objects to the contract](data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [Capabilities](databases/capabilities.md#capabilities), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)

Each capability has a key. If the key begins with `db.`, the database has to provide the capability, as with `db.returning`.[^POS-26265] The target descriptor declares this for each version of the database.[^POS-74677] If it begins with `conn.`, the connection has to provide it.[^POS-26265] The driver declares this, because only the driver knows how it connects.[^POS-74677] `conn.interactiveTransactions`, for example, means that a transaction can stay open over several statements. Over HTTP, this isn't always possible.

[^POS-26265]: **POS-26265.** The key of a capability must begin with `db.` if the database has to provide it, and with `conn.` if the connection has to. *Applies to:* Every capability that Prisma ORM publishes. A contract may contain a key with another beginning, and nothing checks it. *Why:* [The contents of contract.json](data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)

The author of the contract writes the list of the capabilities that the application requires.[^POS-60726] Two lines are usually enough, because Prisma ORM supplies lists for the versions of each database and for each driver:[^POS-89890]

[^POS-60726]: **POS-60726.** The contract must list the capabilities that the application requires. *Applies to:* Every contract for a SQL database. *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Capabilities](databases/capabilities.md#capabilities), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-89890]: **POS-89890.** Prisma ORM must supply lists of capabilities, for versions of a database and for each driver, which the author of a contract can include. *Applies to:* SQL databases, for example `postgres18` and `postgresDriver`. PostgreSQL has a list for each supported version. The others have one for their oldest supported version, and a further one only when a feature needs a newer version, so MySQL has only `mysql8_4`. *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Capabilities](databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)

```prisma
capabilities {
  +mysql8_4
  +mysqlDriver
}
```

Prisma ORM adds nothing to what the author has written.[^POS-14665] Before it *signs* a database, which means recording in it that it satisfies the contract, it checks the version, and refuses if a required capability is missing.[^POS-88275] The client checks its connection.[^POS-61587] If something is missing there, creating the client is a type error, provided that TypeScript knows the type of the contract.[^POS-61587] At run time, the client logs a warning ([Capabilities](databases/capabilities.md)).[^POS-61587]

[^POS-14665]: **POS-14665.** Prisma ORM must never add a capability to those that the author of a contract has listed. *Applies to:* Every contract. So every key in a message can be found in the author's own source. *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Capabilities](databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)
[^POS-88275]: **POS-88275.** A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema. *Applies to:* `db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473). *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection), [Running a migration](migrations/running.md#before-the-first-operation), [Supported platforms](supported-platforms.md#prisma-orm-uses-newer-sql-only-if-the-contract-lists-the-capability)
[^POS-61587]: **POS-61587.** The client must check the capabilities of its connection against the contract: if one is missing, creating the client is a type error, and at run time it logs a warning. *Applies to:* Keys that begin with `conn.`, on SQL databases, when the client is first used. The type error needs TypeScript to know the type of the contract. The application can turn the warning off with `verifyContractSignature: false`. *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection), [Creating and closing a client](runtime-and-middleware/client.md#the-client-logs-to-the-console-if-the-application-passes-no-logger)

## If the contract lacks a capability, the ORM client takes another way or refuses the call

When the application makes the call, the ORM client reads the list in the contract.[^POS-16049] It doesn't ask the database.[^POS-16049] So which statements a call needs is known before the application connects. In the example, the contracts for PostgreSQL and MySQL list different capabilities, so the plans differ, too:

[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Applies to:* Every read and write of the ORM client on SQL databases. *Why:* [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client](queries/orm-client.md#a-read-is-one-statement-wherever-the-database-can-load-related-records-in-it)

| Capability in the contract | Contract for PostgreSQL | Contract for MySQL |
| --- | --- | --- |
| `db.insertOnConflictTarget`: the database can be told to react only to a conflict on certain columns | Listed. The plan says: if `email` is taken, update the role | Not listed, because MySQL lacks it. The plan says: if there is any conflict, update the role |
| `db.returning`: a statement can return the rows that it has written | Listed. The plan also asks for the user | Not listed, because MySQL lacks it. The ORM client makes a second plan, which reads the user by the email address |

Prisma ORM never uses a feature in the hope that it is there.[^POS-89958] If a capability is missing, one of three things happens ([Queries](queries.md)):

[^POS-89958]: **POS-89958.** Prisma ORM must never use a feature in the hope that the database or the connection has it. *Applies to:* Every feature that is a capability. If the contract doesn't list it, the ORM client takes another way or refuses the call, or a method doesn't exist.

- **The ORM client takes another way.** The second plan leads to the same result as `RETURNING`.[^POS-50893]
- **The ORM client refuses the call, if no other way is safe.**[^POS-35885] In the example, "any conflict" can only be one on `email`: the only other unique column is `id`, which the database generates. Suppose that `User` also had a unique `username`. MySQL would then make somebody an admin who has the same `username` and another email address. So the ORM client refuses the call on MySQL.[^POS-56711] The error names the missing capability, `db.insertOnConflictTarget`. No version of MySQL provides it, so it doesn't help there to add it to the list.
- **A method doesn't exist.** With the *query builder*, the user writes each statement, close to SQL, so it can't add a second one by itself. Without `db.returning`, it has no method `returning()`, and TypeScript shows this while the author types.[^POS-26766]

[^POS-50893]: **POS-50893.** If the contract doesn't list a capability, the ORM client must do what was asked in another way, where there is one. *Applies to:* Every call of the ORM client that would use the capability, such as a query of its own for each relation. Where there is no other way, the feature is refused. *Why:* [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Applies to:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Why:* [Data contract](data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-56711]: **POS-56711.** If the contract lacks `db.insertOnConflictTarget`, the ORM client must refuse an `upsert` when another unique key than the named one could be taken. *Applies to:* Every SQL database, whether it lacks the capability, as MySQL and MariaDB do, or the author has left it out. A key that the database generates can't be taken. The ORM client knows only the unique indexes that the contract lists. *Why:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#neither-database-can-roll-back-a-schema-change-and-an-upsert-matches-any-unique-key)
[^POS-26766]: **POS-26766.** Without `db.returning` in the contract, the query builder must have no method `returning()`. *Applies to:* The query builder on SQL databases. It can't add a second statement by itself, and TypeScript shows this while the author types.

If nobody has chosen the other way, by leaving out a capability that the database has, Prisma ORM says that it took it, through a structured warning or a guardrail.[^POS-32237] Otherwise, people would notice the difference only when results diverge.

[^POS-32237]: **POS-32237.** If the ORM client takes another way because a capability is missing and nobody has chosen this, Prisma ORM must say so, through a structured warning or a guardrail. *Applies to:* Every call of the ORM client on SQL databases. An author who has left out a capability that the database has, such as `db.jsonAgg`, has chosen it, so no warning is needed.

The code that makes this choice asks for the capability, and not whether the database is MySQL.[^POS-72939] The capability is what the choice really depends on. So the same code is right for MariaDB, and for a database that somebody adds next year.

[^POS-72939]: **POS-72939.** What builds a query must go by the capabilities that the contract lists, and never by the name of the database. *Applies to:* The ORM client, the query builder and every way to write queries that a package adds, wherever databases differ. *Why:* [Packages and layering](packages-and-layering.md#the-control-plane-and-the-execution-plane-never-import-from-each-other), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it), [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)

## The adapter turns each plan into exactly one statement

Many differences need no capability, because the databases can do the same and only the words differ.[^POS-39994] The adapter knows these words.[^POS-25954] From the plans of the example, the two adapters write these statements. The one for PostgreSQL is shortened at the end, where it lists the columns to return:

```sql
-- PostgreSQL
INSERT INTO "public"."User" ("email", "role") VALUES ($1, $2)
  ON CONFLICT ("email") DO UPDATE SET "role" = $3 RETURNING …

-- MySQL, the first of two statements
INSERT INTO `User` (`email`, `role`) VALUES (?1, ?2) AS `new`
  ON DUPLICATE KEY UPDATE `role` = ?3
```

**One plan becomes one statement,** or on MongoDB one command.[^POS-90169] The adapter never makes two out of it.[^POS-83517] What needs two statements has two plans, as on MySQL. So it is predictable what a plan does, and all plans can be verified in the same way, whichever part has built them.

[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Applies to:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Why:* [Queries: Queries](queries.md#queries), [Queries: On MongoDB, the ORM client is used in the same way, and the query builder builds pipelines](queries.md#on-mongodb-the-orm-client-is-used-in-the-same-way-and-the-query-builder-builds-pipelines), [Queries on MongoDB](queries/mongodb.md#queries-on-mongodb), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-83517]: **POS-83517.** The adapter must neither change what the statement in a plan does nor make several statements of it. *Applies to:* Every plan on every database. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract), [Queries](queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs)

**The same plan always becomes the same statement,** as long as the contract and the version of the adapter are the same.[^POS-33500] The adapter puts nothing into the text that changes by itself, such as the time or a random name.[^POS-61670] So tests can compare the exact SQL, equal queries can be recognized by a hash, and an agent can predict what will be sent ([ADR 016](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)).

[^POS-33500]: **POS-33500.** With the same contract and the same version of the adapter, the same query must always give the same statement. *Applies to:* Every query on every database, also from a way to write queries that a package adds. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract), [Plans, and new ways to write a query](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-61670]: **POS-61670.** The adapter must put nothing into a statement that changes by itself, such as the time or a random name. *Applies to:* Every adapter, so that tests can compare the exact text and equal queries can be recognized by a hash. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract)

**The adapter writes no value into the statement.** It writes a placeholder, such as `$1` or `?1`, and the email address is handed to the driver separately.[^POS-45191] How the driver gets both to the database is its own affair ([ADR 155](../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)).[^POS-45191] Names of tables and columns do stand in the statement. The adapter quotes them by fixed rules, so that a name can't be taken for SQL.[^POS-98066]

[^POS-45191]: **POS-45191.** The adapter must write no value of a query into the statement, but a placeholder, and the values must reach the driver separately. *Applies to:* Values from the application, on SQL databases. How the driver gets them to the database is its own affair. *Why:* [Types and values](types-and-values.md#the-codec-converts-each-value-on-its-way-to-the-database-and-back)
[^POS-98066]: **POS-98066.** The adapter must quote the names of tables and columns by fixed rules, so that a name can't be taken for SQL. *Applies to:* Every adapter for a SQL database. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract)

**The adapter brings the answers to `EXPLAIN` into one form.**[^POS-99632] With `EXPLAIN`, a database says how it would run a query. The errors of all SQL databases reach the application in one form, too.[^POS-99698] So nobody has to know the database to read them ([Errors](errors.md)).

[^POS-99632]: **POS-99632.** The adapter must bring the answer of its database to `EXPLAIN` into the form that is common to all databases. *Applies to:* Every target.
[^POS-99698]: **POS-99698.** The errors of a SQL database must reach the application in a form that is common to all SQL databases. *Applies to:* Every SQL database: a query that fails there throws a `SqlQueryError` or a `SqlConnectionError`. An application on MongoDB doesn't get these two. *Why:* [Errors](errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database)

## The driver manages connections and transactions

The driver opens and closes connections, and begins, commits and rolls back transactions.[^POS-25855] Other parts, such as the runtime, can hold a connection only if the driver has given it out.[^POS-25855] In front of a database library such as `pg`, the driver is Prisma ORM's own layer, so the shared code doesn't depend on the library.[^POS-96953]

[^POS-96953]: **POS-96953.** The driver must be Prisma ORM's own layer in front of a database library, so that the framework and the families don't depend on this library. *Applies to:* Every driver, for example in front of `pg`. Other parts of a target may use classes of the library, such as `ObjectId`, which the facade exports again.

It doesn't write or change what a query says.[^POS-68567] It gets the finished statement from the adapter, by way of the runtime, which passes it on without looking into it.[^POS-37903] What a finished statement looks like is agreed between the adapter and the driver of a target.[^POS-10342] The driver for MySQL, for example, knows that `?1` is the first value, and gives its library the plain `?` that this library expects.

[^POS-68567]: **POS-68567.** The driver must not write a query or change what it says. *Applies to:* Every driver. It may bring the statement into the form that its library expects, for example turn `?1` into `?` on MySQL.
[^POS-10342]: **POS-10342.** The form of a finished statement must be agreed only between the adapter and the driver of a target. *Applies to:* Every target. No other part of Prisma ORM may rely on this form.

On MySQL, the two statements of the example belong to one write, so the ORM client asks for a transaction.[^POS-91882] The driver keeps it open on one connection until both have run.[^POS-91882] The runtime never adds a transaction by itself.[^POS-80294]

[^POS-91882]: **POS-91882.** The ORM client must run all statements of one write in one transaction, together with the reads for its result. *Applies to:* Every write of the ORM client that takes several statements, on SQL databases. If one fails, nothing of the write is left. *Why:* [Queries](queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client](queries/orm-client.md#a-write-that-takes-several-statements-runs-in-one-transaction), [Runtime and middleware](runtime-and-middleware.md#a-transaction-commits-when-the-function-passed-to-it-has-finished-and-rolls-back-when-the-function-throws)
[^POS-80294]: **POS-80294.** The runtime must never add a transaction by itself. *Applies to:* Every query. The ORM client asks for one if a write takes several statements. *Why:* [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)

The driver also decides how many queries can run at the same time.[^POS-62665] With a pool of connections, it is several. With a single connection, the next query waits or is refused. Over HTTP, each query is a request of its own.

[^POS-62665]: **POS-62665.** The driver must decide how many queries can run at the same time. *Applies to:* Every driver. With a pool, it is several, with a single connection the next query waits or is refused, and over HTTP each query is a request of its own.

If an application leaves the loop over the rows of a result early, the driver ends the query, and gives back the connection if it had taken one for it.[^POS-89659] An `INSERT`, `UPDATE` or `DELETE`, and a write on MongoDB, still runs to its end.[^POS-89659]

[^POS-89659]: **POS-89659.** If an application leaves the loop over the rows of a result early, the driver must end the query, and give back the connection if it had taken one for it. *Applies to:* Every driver, if the application leaves the loop, also by an error, or calls `return()`. An `INSERT`, `UPDATE` or `DELETE`, and a write on MongoDB, still runs to its end. A `SELECT` that writes through a function doesn't: with `stream`, MySQL and MariaDB cancel it, and its writes are undone. If the application only stops asking for rows, nobody notices. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#in-an-application-the-driver-is-created-without-a-url-and-connected-later-with-connect), [Runtime and middleware](runtime-and-middleware.md#the-application-reads-the-rows-of-a-result-one-by-one-or-all-at-once)

## The framework and the families never check which database they work with

The upsert of the example shows why. MySQL doesn't know `ON CONFLICT`, and PostgreSQL doesn't know `ON DUPLICATE KEY UPDATE`. If shared code wrote the statement itself, with an `if` for each database, nobody could add a database without changing that code, and every other place like it.

So the SQL family only defines an interface: "write this plan as a statement". The adapter of each target implements it, and the runtime calls it without knowing which target answers.[^POS-28075] To ask the adapter for the name of its database, and then decide in the shared code, would be the same `if` again.[^POS-28075]

There is such an interface only where databases really differ.[^POS-70828] What is the same for all is written once, in the shared code, and what only one database will ever need stands only in its target.[^POS-42177][^POS-70828]

[^POS-70828]: **POS-70828.** Shared code may have an interface for targets only where databases really differ, and what only one database will ever need must stand only in its target. *Applies to:* Every interface between shared code and targets. If a second target comes to need it, there is one. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#not-every-difference-between-databases-gets-an-adapter-method)

This is what two of the [principles](../principles.md) mean: "Thin core, fat targets", and "The framework provides affordances; targets implement specifics".

## An application usually imports its database target through a facade such as `@prisma/orm-mysql`

An application names its database in two files: `prisma.config.ts`, for commands such as `db migrate`, and the file that creates the client, for queries. The commands belong to the *control plane* of Prisma ORM, and queries to its *execution plane* ([Overview](../overview.md)). Prisma ORM doesn't detect the database, so these files show what is in use.[^POS-94082]

[^POS-94082]: **POS-94082.** Prisma ORM must not detect which database an application uses: `prisma.config.ts` names it for the commands, and the file that creates the client for queries. *Applies to:* Every application.

Usually, both import a single package, such as `@prisma/orm-mysql`. It is called the *[facade](../glossary.md#facade)* of the database, and has already put the target descriptor, the adapter and the driver together:[^POS-46241]

[^POS-46241]: **POS-46241.** The facade of a database must put its target descriptor, adapter and driver together, so that an application imports a single package. *Applies to:* Every database, for example `@prisma/orm-mysql`. *Why:* [Packages and layering](packages-and-layering.md#packages-and-layering)

```ts
import mysql from '@prisma/orm-mysql/runtime';

const db = mysql({ contract, url });
```

The two planes import different parts of this package, so the application doesn't load the code for migrations.[^POS-84914]

[^POS-84914]: **POS-84914.** An application that only runs queries must not load the code for migrations. *Applies to:* Every facade. The control plane and the execution plane import different parts of it.

An adapter for PostgreSQL can't be combined with the target descriptor of MySQL: this is a type error.[^POS-88731] The contract also names its target, as in `"target": "mysql"`.[^POS-36459] If an application gives this contract to `postgres()`, the client refuses it.[^POS-93258] The contract doesn't name an adapter or a driver.[^POS-96624] So the application can change to another driver with the same contract, if this driver provides all that the contract requires of a connection.[^POS-96624] If it can't keep a transaction open, for example, `conn.interactiveTransactions` has to come off the list first ([ADR 151](../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md), [ADR 152](../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)).

[^POS-88731]: **POS-88731.** Parts of different databases must not be combinable: this must be a type error. *Applies to:* Target descriptors, adapters and drivers, whose descriptors name their target by an ID with a literal type. *Why:* [Target descriptor, adapter and driver in detail](databases/parts.md#descriptors-can-be-imported-without-connecting-to-a-database)
[^POS-36459]: **POS-36459.** The contract must name its target. *Applies to:* Every contract. MySQL and MariaDB are two targets. *Why:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)
[^POS-93258]: **POS-93258.** A client and every command must refuse a contract that names another target than their own. *Applies to:* Every client, and every command for the contract of the application and those of its extensions. This says nothing about the snapshots of contracts in migrations. *Why:* [The contents of contract.json](data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes), [MySQL and MariaDB](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)
[^POS-96624]: **POS-96624.** The contract must not name an adapter or a driver. *Applies to:* Every contract. An application can change to another driver with the same contract if this driver provides what the contract requires of a connection.

## The MariaDB target extends the MySQL target

MariaDB descends from MySQL and still resembles it. Its target uses the code for MySQL, without copying it, and replaces single values and methods.[^POS-64716] A target for CockroachDB could build on PostgreSQL's in the same way. If something is corrected for MySQL, the correction reaches MariaDB, too.

The example needs one replacement. In every upsert, MySQL's adapter names the new row `new`, so that an update can use its values, as in `` `new`.`role` ``.[^POS-83199] MariaDB doesn't accept a name there. Its adapter leaves it out, and writes `` VALUES(`role`) `` for such a value.[^POS-83199] The update here needs neither, because it sets a fixed role:

[^POS-83199]: **POS-83199.** In an upsert, MySQL's adapter must read the values of the new row with the name `new`, and MariaDB's with `VALUES()`. *Applies to:* Every upsert on the two databases, because MariaDB doesn't accept a name there. *Why:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#the-mariadb-target-overrides-some-adapter-methods-the-capabilities-and-schema-introspection)

```sql
-- MariaDB, the first of two statements
INSERT INTO `User` (`email`, `role`) VALUES (?1, ?2)
  ON DUPLICATE KEY UPDATE `role` = ?3
```

The plans are the same as for MySQL, because the contract for MariaDB lacks the same two capabilities. MariaDB does have `RETURNING` for `INSERT` and `DELETE`, but not for `UPDATE`. The key `db.returning` stands for all three, so MariaDB doesn't provide it.[^POS-83633] So the ORM client makes a second plan here, too.

[^POS-83633]: **POS-83633.** The key `db.returning` must stand for `RETURNING` on `INSERT`, `UPDATE` and `DELETE` together. *Applies to:* Every SQL database. MariaDB has it only for `INSERT` and `DELETE`, so it doesn't provide the capability. *Why:* [MySQL and MariaDB](databases/mysql-and-mariadb.md#the-mariadb-target-overrides-some-adapter-methods-the-capabilities-and-schema-introspection)

MariaDB still has a target of its own, and isn't an option of MySQL's.[^POS-83930] This way, the contract says for which of the two databases it was made, and the client for the one refuses a contract for the other ([MySQL and MariaDB](databases/mysql-and-mariadb.md)).[^POS-36459][^POS-93258]

[^POS-83930]: **POS-83930.** MariaDB must have a target of its own, and not be an option of MySQL's. *Applies to:* Every project on MariaDB, so that the contract says for which of the two databases it was made. *Why:* [MySQL and MariaDB](databases/mysql-and-mariadb.md), [MySQL and MariaDB: MariaDB is a separate target, and not an option of MySQL](databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)

## A new database needs a new target, and sometimes a new family

The framework stays as it is.[^POS-75993] A new target implements the same interfaces as those that Prisma maintains, and stands in packages of its own.[^POS-80792] So anyone can add one ([Extensions](extensions.md)).

[^POS-80792]: **POS-80792.** A target that somebody else writes must implement the same interfaces as those that Prisma maintains, and stand in packages of its own. *Applies to:* Every target, so that anyone can add one.

How much there is to write depends on the new database. If it resembles one that has a target, only the differences are written.[^POS-64716] If it is another SQL database, it needs a full target, and uses the SQL family. If it has another data model or query language, it also needs a family.[^POS-75993]

For a full target, the target descriptor needs types and codecs, the capabilities of each version, and the operations and the planner for migrations.[^POS-40031] The adapter has to write statements, and bring the answer to `EXPLAIN` into the common form. The driver has to connect, to send and to handle transactions, and declares the capabilities of its connection.[^POS-40031] It can also pass on an `EXPLAIN`.[^POS-40031] The errors of the database have to be brought into the common form.[^POS-99698] Tests compare the exact statements and the form of the `EXPLAIN`.[^POS-40031] And a facade puts all of this together for applications.[^POS-46241] [Target descriptor, adapter and driver in detail](databases/parts.md) has the interfaces.

[^POS-40031]: **POS-40031.** A full target must provide types and codecs, the capabilities of each version, the operations and the planner for migrations, an adapter, a driver, the errors of the database in the common form, tests of the exact statements and of the form of the `EXPLAIN`, and a facade. *Applies to:* Every SQL database that doesn't build on another target. The driver may also pass on an `EXPLAIN`.

A family needs its own way to describe storage in a contract, its own form of plans, a way to write queries, operations for migrations, and the interfaces for its adapters and drivers.[^POS-34415] Its plans carry the same accompanying information as those of other families, so *middleware*, code that users add to observe or change queries, works with them, too.[^POS-14724]

[^POS-34415]: **POS-34415.** A family must bring its own way to describe storage in a contract, its own form of plans, a way to write queries, operations for migrations, and the interfaces for its adapters and drivers. *Applies to:* Every family. *Why:* [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#a-family-has-layers-for-contracts-for-plans-and-for-running-queries)
[^POS-14724]: **POS-14724.** The plans of every family must carry the same accompanying information, so that middleware works with them all. *Applies to:* Every plan of every family.

MongoDB was added in this way, although it has documents instead of rows, and no foreign keys. In its contract, only the part on storage has another form than for a SQL database.[^POS-86568] So a tool can read the models of any contract without knowing the database.[^POS-86568]

[^POS-86568]: **POS-86568.** Only the part of a contract on storage may have another form for another family. *Applies to:* Every contract. A tool can read the models of any contract without knowing the database. *Why:* [The contents of contract.json](data-contract/contract-json.md#contractjson-has-separate-sections-for-the-models-their-storage-and-the-required-capabilities), [MongoDB](databases/mongodb.md#mongodb)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Capabilities](databases/capabilities.md): What a capability is, who declares it, how the author of a contract lists what it requires, and when the list is checked against the database and the connection. For example: a list for a version of a database doesn't change within a major version of Prisma ORM. What a query does if a capability is missing is explained on Databases, and all keys are in the capabilities reference.
- [MongoDB](databases/mongodb.md): How a database with documents instead of rows fits into the design of Prisma ORM: which data stands together in one document, how the contract is enforced in MongoDB, what the application has to do itself, and how migrations run without transactions for the schema. For example: Prisma ORM doesn't enforce referential integrity on MongoDB. What queries can express belongs to "Queries on MongoDB", and which versions are supported to "Supported platforms".
- [MySQL and MariaDB](databases/mysql-and-mariadb.md): How the MariaDB target reuses MySQL's, what differs between the two and in which part each difference stands, and what is the same for both. For example: MariaDB has a target of its own, and isn't an option of MySQL's. How the two differ from other databases in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
- [Target descriptor, adapter and driver in detail](databases/parts.md): What the parts of a target have to provide, for somebody who writes one: descriptors, the interfaces that the shared code calls, how an adapter keeps its output constant, how a driver connects and stops, and how the commands find out what a family supports. For example: in an application, a driver is created without the address of a database, and gets it later. What the parts are for is explained on Databases.
- [PostgreSQL](databases/postgresql.md): What is particular to PostgreSQL among the databases of Prisma ORM: it is the reference for all others, and its target adds row-level security, for which the shared code has no word. For example: policies are compared by a name that contains a hash of their content. How PostgreSQL differs in another respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".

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
