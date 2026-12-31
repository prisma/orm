---
type: Subject Page
title: "Capabilities"
description: "What a capability is, who declares it, how you list what your contract requires, and when the list is checked against the database and the connection. For example: a list for a version of a database doesn't change within a major version of Prisma ORM. What a query does if a capability is missing is explained on Databases, and all keys are in the capabilities reference."
x-presents: [POS-21181]
x-belongs-to: /design/subjects/databases.md
---

# Capabilities

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

A *capability* is a feature that some versions of databases or some connections have, and others don't, such as `RETURNING` in SQL.[^POS-39994] The words are those of package managers: a database or a connection *provides* a capability, and a contract *requires* it.[^POS-60726] A capability is thus a dependency of the contract, like a package in `package.json`.

[^POS-39994]: **POS-39994.** A feature that not every database or connection offers must be a capability. *Applies to:* Every feature of a SQL database or its connection that Prisma ORM uses only where it exists. Operations and data types are none, and neither are the kinds of objects that a target itself adds to the contract, such as policies and extensions of PostgreSQL. Lists as columns and `@@check` do need a capability. A difference only in the words of a statement, which the adapter knows, is none either. *Why:* [Data contract: The team lists the required capabilities, and Prisma ORM adds none](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Data contract: Targets and extensions can add column types and database objects to the contract](../data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [Databases: The contract lists the capabilities that the application requires, such as `RETURNING`](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](../queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-60726]: **POS-60726.** The contract must list the capabilities that the application requires. *Applies to:* Every contract for a SQL database. *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Queries](../queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)

Prisma ORM takes the capabilities from the contract, and never tries to find them out in the database while your application runs. Before it signs a database with the contract, it checks that the database provides those that concern it. For the others, the client compares the contract with what its driver provides, and warns if something is missing. The ORM client therefore knows before it connects in which way it will get a result, because this follows from the contract.[^POS-16049] And no start of the application costs a further query to the database, which matters on serverless platforms ([ADR 335](../../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Applies to:* Every read and write of the ORM client on SQL databases. *Why:* [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client](../queries/orm-client.md#a-read-is-one-statement-wherever-the-database-can-load-related-records-in-it)

## The target lists what each version of its database can do, and the driver what its connection can do

Only the target descriptor and the driver declare capabilities, because each knows its own facts:[^POS-74677]

| Key | What it is about | Declared by |
| --- | --- | --- |
| `db.…`, such as `db.lateral` | What the database can do | The [target descriptor](../databases.md#a-target-has-three-parts-the-target-descriptor-the-adapter-and-the-driver), in a table with lists for the versions of the database |
| `conn.…`, such as `conn.interactiveTransactions` | What the connection can do | The driver |

[^POS-74677]: **POS-74677.** The target must declare which capabilities a database has, and its driver which ones a connection has. *Applies to:* Every capability. The target's part is a table of versions beside its descriptor object, which itself has no field for capabilities. *Why:* [Databases: The target descriptor supplies a database's types, migration operations and capabilities](../databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities), [Databases: The contract lists the capabilities that the application requires, such as `RETURNING`](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Queries](../queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)

The adapter declares none, because there is no such fact about an adapter.[^POS-58086] Neither does an extension.[^POS-58086] What an extension adds, such as functions and types, is simply there as soon as you have added it.[^POS-58086]

[^POS-58086]: **POS-58086.** Neither an adapter nor an extension may declare capabilities. *Applies to:* Every adapter and every extension. What an extension brings is there as soon as the team has added it. *Why:* [Data contract](../data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it)

A connection is the whole way to the database.[^POS-61980] If a *pooler* stands in between, a program that shares a few connections among many clients, it counts, too.[^POS-61980] Some poolers keep one connection for a client as long as its transaction lasts, and then the driver's list is right. In a mode that allows only single statements, there are no interactive transactions, whatever the driver can do. If your application changes to a way that provides less, you have to change the list, and the database has to be signed again, because the signature also covers the list.[^POS-52242]

[^POS-61980]: **POS-61980.** A connection must be understood as the whole way to the database, a pooler in between included. *Applies to:* Capabilities that begin with `conn.`. Where a pooler allows only single statements, there are no interactive transactions, whatever the driver can do.
[^POS-52242]: **POS-52242.** If an application changes to a connection that provides less, the author has to change the list in the contract, and the database has to be signed again. *Applies to:* Every contract for a SQL database, because the contract signature also covers the list.

## You list the required capabilities yourself, usually with a supplied list such as `postgres18`

You write the list beside the models: in a `capabilities` block in the Prisma schema, or in `requiredCapabilities` in TypeScript.[^POS-90451] With a Prisma 7 schema, you write it in the config.[^POS-90451] Until Prisma 9, a Prisma schema may have its list there as well, but not in both places.[^POS-90451]

```prisma
capabilities {
  +postgres18
  +postgresDriver
}
```

[^POS-90451]: **POS-90451.** The capabilities must be listed beside the models: in a `capabilities` block in the Prisma schema, or in `requiredCapabilities` in TypeScript. *Applies to:* Contracts for SQL databases. There are three exceptions: a Prisma 7 schema has its list in the options of `prisma7Schema`, until Prisma 9 a Prisma schema may have it in the config instead, but not in both places, and a source that the config builds itself may have it in its options.

`+postgres18` stands for all that PostgreSQL 18 provides, and `+postgresDriver` for what the driver's connection provides. Such a list comes with the package for the database, and is called a [supplied mixin](../../glossary.md#supplied-mixin).[^POS-89890] `contract.json` contains the single keys, and no version of a database.[^POS-62686]

[^POS-89890]: **POS-89890.** Prisma ORM must supply lists of capabilities, for versions of a database and for each driver, which the author of a contract can include. *Applies to:* SQL databases, for example `postgres18` and `postgresDriver`. PostgreSQL has a list for each supported version. The others have one for their oldest supported version, and a further one only when a feature needs a newer version, so MySQL has only `mysql8_4`. *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning)
[^POS-62686]: **POS-62686.** `contract.json` must contain the single keys of the capabilities, and no version of a database. *Applies to:* Every contract. A supplied list such as `postgres18` is written out as its keys. *Why:* [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it)

The packages for SQL databases refuse a contract without a list, or with an empty one, and Prisma ORM never adds a key to one.[^POS-14665][^POS-33714][^POS-69119] If Prisma ORM added one, a message could later name a capability that you have never asked for, and advise to remove it. As it is, each key in a message comes from what you have written, by itself or with a supplied list.[^POS-14665] (The functions of the SQL family, on which these packages build, are less strict: they accept an empty list, by which somebody states that the contract requires nothing.[^POS-69119])

[^POS-14665]: **POS-14665.** Prisma ORM must never add a capability to those that the author of a contract has listed. *Applies to:* Every contract. So every key in a message can be found in the author's own source. *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning)
[^POS-33714]: **POS-33714.** A contract for a SQL database must have a list of capabilities, and Prisma ORM must refuse one without it. *Applies to:* The packages for SQL databases, and a source that the config builds itself with `prismaContract` or `prisma7Contract`. There is no default. The exception is whoever calls the contract builders of the SQL family directly: the contract then requires nothing. *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it)
[^POS-69119]: **POS-69119.** The packages for SQL databases must refuse an empty list of capabilities. *Applies to:* Every contract for a SQL database. The functions of the SQL family accept an empty list, by which somebody states that the contract requires nothing.

You can also leave out a key that the database or the connection has.[^POS-26767] Then the features that need it are gone, or take another way.[^POS-26767] Without `db.jsonAgg`, for example, the ORM client loads related records with a query for each relation, and not all in one.

[^POS-26767]: **POS-26767.** The author of a contract may leave out a capability that the database or the connection has. *Applies to:* Every contract for a SQL database. The features that need it are then unavailable, or the ORM client takes another way. *Why:* [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it)

If the database itself lacks a capability, nobody has chosen the other way that the ORM client takes. Then Prisma ORM must report it.[^POS-32237] Otherwise, you would discover it only when the results differ.

[^POS-32237]: **POS-32237.** If the ORM client takes another way because a capability is missing and nobody has chosen this, Prisma ORM must say so, through a structured warning or a guardrail. *Applies to:* Every call of the ORM client on SQL databases. An author who has left out a capability that the database has, such as `db.jsonAgg`, has chosen it, so no warning is needed.

## The commands refuse a database that lacks a required capability, and the client warns if its connection lacks one

Before Prisma ORM *signs* a database, which means recording in it which contract it was checked against, it checks the keys that begin with `db.`.[^POS-24456] The client checks those that begin with `conn.`.[^POS-61587] A key with any other beginning is stored in the contract, but nothing checks it.[^POS-26265] Prisma ORM itself publishes none.[^POS-26265]

[^POS-24456]: **POS-24456.** Every command that signs a database, verifies it or changes its schema for a contract must read the version of the database and check the capabilities that begin with `db.`. *Applies to:* `db verify`, `db sign`, `db init`, `db update` and `db migrate`, on SQL databases. `db verify` fails if one is missing. `db migrate --dry-run` and `db verify --signature-only` don't check them. No setting turns the check off.
[^POS-61587]: **POS-61587.** The client must check the capabilities of its connection against the contract: if one is missing, creating the client is a type error, and at run time it logs a warning. *Applies to:* Keys that begin with `conn.`, on SQL databases, when the client is first used. The type error needs TypeScript to know the type of the contract. The application can turn the warning off with `verifyContractSignature: false`. *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning)
[^POS-26265]: **POS-26265.** The key of a capability must begin with `db.` if the database has to provide it, and with `conn.` if the connection has to. *Applies to:* Every capability that Prisma ORM publishes. A contract may contain a key with another beginning, and nothing checks it. *Why:* [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it), [Databases](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning)

**The commands check the `db.` keys.** `db sign`, every command that changes the schema for a contract, and `db verify`, unless it is to check only the signature, read the version of the database.[^POS-24456] They refuse if this version doesn't provide everything that the contract requires:[^POS-88275][^POS-24456]

```text
Your contract requires database capabilities first available in SQLite 3.39 (db.fullJoin, db.rightJoin), but this database runs SQLite 3.38.5. Either upgrade the database, or remove them from your contract's required capabilities.
```

[^POS-88275]: **POS-88275.** A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema. *Applies to:* `db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473). *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Running a migration](../migrations/running.md#before-the-first-operation)

Here, the contract includes `+sqlite3_39`, because the application uses a full join. This refusal isn't reported as drift, and the message suggests no command, because none can upgrade a server.[^POS-95954][^POS-80263] No setting turns the check off.[^POS-24456]

- A key that no known version provides, such as a typing error, is refused in the same way.[^POS-84666] So Prisma ORM needs no list of all valid keys.[^POS-84666]
- A database older than the oldest supported version is always refused.[^POS-60946]
- A database newer than those in the table counts as the newest one there.[^POS-15242]
- A server that calls itself MySQL is judged by the version that it reports.[^POS-66896] If it reports a version older than the oldest supported one, it is refused. Then the server has to be upgraded, or set to report the version as which it behaves.[^POS-66896]

[^POS-95954]: **POS-95954.** A capability that the server lacks must be reported as a refusal of its own, and never as drift. *Applies to:* Every command that compares a database with a contract, on every SQL database. *Why:* [Running a migration](../migrations/running.md#before-the-first-operation)
[^POS-80263]: **POS-80263.** The refusal of a database that lacks a capability must suggest no command, and advise to upgrade the database or to remove the capability from the contract. *Applies to:* Every command that checks the capabilities, because no command can upgrade a server. For a key that no known version provides, it advises only to remove it. For a database that is older than the oldest supported version, it advises only to upgrade, and if the version can't be read, to check the connection.
[^POS-84666]: **POS-84666.** A key that no known version of the database provides must be refused like a missing capability. *Applies to:* Keys that begin with `db.`, such as one with a typing error. Prisma ORM keeps no list of all valid keys.
[^POS-60946]: **POS-60946.** A database older than the oldest supported version must always be refused. *Applies to:* `db sign`, `db init`, `db update`, `db migrate` and `db verify`, on SQL databases, whatever the contract requires. `db migrate --dry-run` and `db verify --signature-only` don't check the version, and neither does a client.
[^POS-15242]: **POS-15242.** A database newer than those in the table of its target must count as the newest one there. *Applies to:* Every command that checks the capabilities, on SQL databases.
[^POS-66896]: **POS-66896.** A server that calls itself MySQL must be judged by the version that it reports. *Applies to:* Every such server. If it reports a version older than the oldest supported one, it has to be upgraded, or set to report the version as which it behaves.

**The client checks the `conn.` keys** against its driver. If one is missing, creating the client is a type error, provided that TypeScript knows the type of the contract.[^POS-61587] At run time, the client logs a warning when it is first used.[^POS-61587] You can turn this warning off, together with the one about the signature, with `verifyContractSignature: false`.[^POS-61587] The client doesn't check the capabilities of the database again.[^POS-72110] A [contract signature](../../glossary.md#contract-signature) in the database says that this was done.

[^POS-72110]: **POS-72110.** The client must not check the capabilities of the database. *Applies to:* Every client on a SQL database. The contract signature says that a command has checked them.

**A feature whose capability isn't on the list is refused, unless the ORM client has another way.**[^POS-35885] Where TypeScript can see this, using the feature is a type error. Otherwise, the call is refused when it is made, and the error names the missing key.[^POS-35885] If the database and the connection provide it, you add it to the list.[^POS-33127] Only one such error first advises something else: if an index is to place `NULL` values first or last on a database that can't store this, it says to leave this out of the index.[^POS-33127] Some calls need a capability only in certain cases, and are refused only then.[^POS-38063] The [example on the page Databases](../databases.md#if-the-contract-doesnt-list-a-capability-the-orm-client-takes-another-way-or-refuses-the-call) is one.

[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Applies to:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Databases](../databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [Queries](../queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-33127]: **POS-33127.** The error for a feature whose capability isn't listed must name the key, which the author adds if the database and the connection provide it. *Applies to:* Every such error. The one exception is an index that is to place `NULL` values first or last on a database that can't store this: its error first advises to leave this out of the index.
[^POS-38063]: **POS-38063.** A call that needs a capability only in certain cases must be refused only in these cases. *Applies to:* Calls of the ORM client and the query builder on SQL databases, such as `upsert` without `db.insertOnConflictTarget`.

## A capability never changes its meaning, and a supplied list changes only in a major version

**A key, such as `db.returning`, never gets another meaning.** If a new meaning is needed, there is a new key.[^POS-74545]

[^POS-74545]: **POS-74545.** A published capability must keep its meaning for good, and a new meaning needs a new key. *Applies to:* Every key that Prisma ORM publishes. *Why:* [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it)

**A supplied list, such as `postgres17`, doesn't change within a major version of Prisma ORM.**[^POS-21181] If a key were added to `postgres17`, every contract with `+postgres17` would require more than before, although nobody has changed it, and each database would have to be signed again. So a new capability can come in a minor release only together with the list for a newly supported version of a database.[^POS-21181]

[^POS-21181]: **POS-21181.** A supplied list of capabilities must not change within a major version of Prisma ORM. *Applies to:* Every list for a version of a database, such as `postgres17`, and for a driver, such as `postgresDriver`. A new capability of a database can come in a minor release only together with a new list, such as the one for a newly supported version. *Why:* [The contents of contract.json](../data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it)

## A capability states what a database or a connection can do, and not what Prisma ORM does with it

A capability stands for one fact.[^POS-79829] `db.returning`, for example, says that a database can return the rows that it writes, and not what Prisma ORM does with this. So two facts get two keys, even if one method needs both.[^POS-79829] Skipping rows that collide with existing ones is one example. `db.insertOnConflictSkip` says that a database can do it. `db.insertOnConflictWithoutTarget` says that it can do it without being told which constraint is meant. For a database that has only the first, you name the columns in an optional argument that already exists.

[^POS-79829]: **POS-79829.** A capability must stand for one fact about a database or a connection, and not for what Prisma ORM does with it. *Applies to:* Every capability. Two facts get two keys, even if one method needs both.

Not everything that varies is a capability:

- **What every supported database can do** normally has no key.[^POS-78433] A check that always succeeds tells nobody anything.
- **What the contract itself needs in order to be valid** is required by its TypeScript type.[^POS-18380] A capability is for features that an application can do without.
- **A new function or data type** isn't one either.[^POS-91696] The target or the extension that brings it registers the function, and has a codec for the type.[^POS-91696]
- **A mere choice** is an option, such as whether rows are fetched with a cursor or all at once.[^POS-45670] No fact about the database stands behind it. In the same way, the number of values that the ORM client puts into one statement at most is a fixed number of its own.[^POS-45670]

[^POS-78433]: **POS-78433.** What every supported database can do should not be a capability. *Applies to:* Every feature. A check that always succeeds tells nobody anything. `db.jsonAgg` is a key although every supported SQL database provides it, because an author can leave it out to turn off loading related records in one statement.
[^POS-18380]: **POS-18380.** What a contract needs in order to be valid must be required by its TypeScript type, and not by a capability. *Applies to:* Every contract. A capability is for a feature that an application can do without.
[^POS-91696]: **POS-91696.** A new function or data type must not be a capability: the target or the extension that brings it registers the function, and has a codec for the type. *Applies to:* Every function and every data type of a target or an extension.
[^POS-45670]: **POS-45670.** A mere choice, behind which no fact about the database or the connection stands, must not be a capability. *Applies to:* For example whether rows are fetched with a cursor or all at once, which is an option, or how many values the ORM client puts into one statement at most, which is a fixed number.

The keys and the lists of each database are in the [capabilities reference](../../../reference/capabilities.md), and the reasons for this design, with what was tried before, in [ADR 335](../../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md).
