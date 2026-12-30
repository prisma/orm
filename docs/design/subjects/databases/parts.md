---
type: Subject Page
title: "Target descriptor, adapter and driver in detail"
description: "What the parts of a target have to provide, for somebody who writes one: descriptors, the interfaces that the shared code calls, how an adapter keeps its output constant, how a driver connects and stops, and how the commands find out what a family supports. For example: in an application, a driver is created without the address of a database, and gets it later. What the parts are for is explained on Databases."
x-presents: [POS-22437]
x-belongs-to: /design/subjects/databases.md
---

# Target descriptor, adapter and driver in detail

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

A *target*, the support for one database, consists of a target descriptor, an adapter and a driver.[^POS-57191] [Databases](../databases.md) says what each is for. This page says what somebody has to provide who writes one, and what the shared code, that of the *framework* and of the *[family](../../glossary.md#family)*, relies on.

[^POS-57191]: **POS-57191.** A database target must consist of a target descriptor, an adapter and a driver, kept separate so that one can be exchanged. *Applies to:* Every target. An application that reaches PostgreSQL over HTTP, for example, uses another driver with the same target descriptor and adapter. *Why:* [Databases](../databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Supported platforms](../supported-platforms.md#the-driver-connects-to-the-database-and-declares-the-connections-capabilities)

## Descriptors can be imported without connecting to a database

A *[descriptor](../../glossary.md#descriptor)* is an immutable object that says what a part contributes and to which family and target it belongs.[^POS-13269] Its function `create()` makes the part that does the work, the *instance*.[^POS-13269] Everything that changes, such as an open connection, is in the instance.[^POS-13269] So a tool can import the config of an application and read it, without connecting to a database.[^POS-47571]

[^POS-13269]: **POS-13269.** The descriptor of a part must be an immutable object that says what the part contributes and to which family and target it belongs, and everything that changes must be in the instance. *Applies to:* Target descriptors, adapters and drivers. The function `create()` makes the instance.
[^POS-47571]: **POS-47571.** Importing a part of a target must neither connect to a database nor change anything. *Applies to:* Every descriptor, so that a tool can read the config of an application. The one exception is the entry point for the commands, `/control`, which sets the fallback for `Temporal`.

Each part has two descriptors, in entry points of their own: one for the commands, which belong to the *control plane* (`/control`), and one for queries in the application, the *execution plane* (`/runtime`).[^POS-35739] This is also true of the target descriptor.[^POS-35739] The IDs are literal types in TypeScript. That is what makes it a type error to combine parts of different databases ([ADR 151](../../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md), [ADR 152](../../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)).[^POS-88731]

[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Applies to:* Target descriptors, adapters and drivers. *Why:* [Writing a command](../command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config), [Packages and layering](../packages-and-layering.md#the-control-plane-and-the-execution-plane-never-import-from-each-other), [Where the code of Prisma ORM stands](../packages-and-layering/where-the-code-stands.md#a-package-for-both-planes-has-the-entry-points-control-and-runtime)
[^POS-88731]: **POS-88731.** Parts of different databases must not be combinable: this must be a type error. *Applies to:* Target descriptors, adapters and drivers, whose descriptors name their target by an ID with a literal type. *Why:* [Databases](../databases.md#an-application-usually-imports-its-database-target-through-a-facade-such-as-prismaorm-mysql)

An instance is known only by its interface.[^POS-23428] The class behind it isn't exported, so it can be exchanged.[^POS-23428] One exception is a class that another package has to extend.[^POS-23428]

[^POS-23428]: **POS-23428.** An instance must be known only by its interface, and the class behind it must not be exported. *Applies to:* Every part of a target. A class that another package has to extend is exported for that alone, and never to depend on it as a type.

## The commands reach a target's planner, runner and schema checks through its target descriptor

Each property of the target descriptor is the implementation of an interface.[^POS-72172] The framework defines those for planning and running migrations, for reading and writing contracts, and for checking a schema.[^POS-72172] The family defines the one that reads the structure of a database, and reads and writes the *contract signature*, the record of which contract the database satisfies.[^POS-72172] Nothing has to be registered anywhere else.[^POS-72172]

[^POS-72172]: **POS-72172.** What the commands need from a target must be a property of its target descriptor that implements an interface, and nothing may have to be registered elsewhere. *Applies to:* Every target. The framework defines the interfaces for migrations, for reading and writing contracts and for checking a schema, and the family those for reading the structure of a database and its contract signature.

If something new is needed from a target, the target descriptor gets one more property.[^POS-67250] The targets that exist, and the code that uses them, stay as they are.[^POS-67250] A target that builds on PostgreSQL's can take over its descriptor and replace a single property. The MySQL target offers another way: functions that make a descriptor from the values that differ. MariaDB's descriptors are made with these.

[^POS-67250]: **POS-67250.** If something new is needed from targets, the target descriptor must get one more property, and the targets that exist must not have to change. *Applies to:* Every extension of what commands need from a target.

## Not every difference between databases gets an adapter method

If each place in the shared code that needs something added a method to the interface of the adapter, the interface would grow with every caller, and an adapter would become harder and harder to write. So before a method is added, the question is whether the code that calls it really has to be shared.[^POS-78235] If an interface has grown too large, it is divided.[^POS-78235]

[^POS-78235]: **POS-78235.** The interfaces that targets implement must be kept small, so a method may be added only if the code that calls it really has to be shared. *Applies to:* Every interface for targets, above all that of the adapter. One that has grown too large is divided.

And it isn't the only means. If the shared code can describe the variation itself, for example with a base class whose methods a target fills in, it does that.[^POS-90400] If only one database will ever implement an interface, there is none, until a second one comes.[^POS-70828]

[^POS-90400]: **POS-90400.** If the shared code can describe itself what varies between databases, it must do so instead of calling an interface. *Applies to:* For example with a base class whose methods a target fills in. *Why:* [Structures that recur in the code](../packages-and-layering/recurring-structures.md#an-inner-layer-defines-an-interface-that-outer-layers-implement)
[^POS-70828]: **POS-70828.** Shared code may have an interface for targets only where databases really differ, and what only one database will ever need must stand only in its target. *Applies to:* Every interface between shared code and targets. If a second target comes to need it, there is one. *Why:* [Databases](../databases.md#the-framework-and-the-families-never-check-which-database-they-work-with)

Query code goes one step further: it states what is meant, such as a lateral join, and leaves the rest to the adapter.[^POS-35685] If it needs something from an extension, it uses the functions that this extension exports, and doesn't look for the extension's name.[^POS-19068]

[^POS-35685]: **POS-35685.** The ORM client and the query builder must not decide for themselves how a certain database is to be treated. *Applies to:* Every query on every database. What builds a query doesn't have to know how a database wants its SQL. *Why:* [Queries](../queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Plans, and new ways to write a query](../queries/plans.md#a-query-plan-says-what-a-query-means-and-an-execution-plan-has-the-sql-text)
[^POS-19068]: **POS-19068.** Query code that needs something from an extension must use the functions that the extension exports, and never look for the extension's name. *Applies to:* All code that builds queries.

## The adapter always writes the same statement for the same plan and contract

[Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement) says why this matters. For whoever writes an adapter, it means ([ADR 016](../../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)):

- Names are always quoted in the same way, aliases are formed in the same way, and columns, conditions and joins come in a fixed order.[^POS-98066][^POS-92990]
- Nothing that changes by itself, such as a time or a random ID, gets into the text.[^POS-61670]
- Only the plan, the contract and the version of the adapter may have an influence on it.[^POS-33500] The values of a query must have none: the adapter decides from the types of the values what to write, and never from the values themselves ([ADR 155](../../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)).[^POS-15498] The adapter has an ID for its own version, which helps with diagnosis, but no code decides anything by it.[^POS-89787]

[^POS-98066]: **POS-98066.** The adapter must quote the names of tables and columns by fixed rules, so that a name can't be taken for SQL. *Applies to:* Every adapter for a SQL database. *Why:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement)
[^POS-92990]: **POS-92990.** The adapter must form aliases in the same way every time, and write columns, conditions and joins in a fixed order. *Applies to:* Every adapter for a SQL database.
[^POS-61670]: **POS-61670.** The adapter must put nothing into a statement that changes by itself, such as the time or a random name. *Applies to:* Every adapter, so that tests can compare the exact text and equal queries can be recognized by a hash. *Why:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement)
[^POS-33500]: **POS-33500.** With the same contract and the same version of the adapter, the same query must always give the same statement. *Applies to:* Every query on every database, also from a way to write queries that a package adds. *Why:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Plans, and new ways to write a query](../queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)
[^POS-15498]: **POS-15498.** The adapter must decide from the types of the values in a query what to write, and never from the values themselves. *Applies to:* Every adapter for a SQL database. *Why:* [Types and values](../types-and-values.md#the-codec-converts-each-value-on-its-way-to-the-database-and-back)
[^POS-89787]: **POS-89787.** No code may decide anything by the ID that an adapter has for its own version. *Applies to:* Every adapter. The ID helps with diagnosis.

Tests compare the text exactly for a set of typical queries.[^POS-43751] Where a query depends on a capability, they compare it with the capability and without it.[^POS-43751] A change in what a query does or returns is a breaking change.[^POS-97380] The text alone may change in any release.[^POS-97380]

[^POS-43751]: **POS-43751.** Tests must compare the exact text that an adapter writes for a set of typical queries, with and without a capability where one matters. *Applies to:* Every adapter. On MongoDB, the tests compare the command.
[^POS-97380]: **POS-97380.** A change in what a query does or returns is a breaking change, while the text of its statement alone may change in any release. *Applies to:* Every adapter for a SQL database.

An adapter adds nothing to the contract and changes nothing in it.[^POS-50099] Nor does it have to choose by the capabilities in it: this has happened before, when the plan was built.[^POS-11371] It may read them to refuse a plan that the contract doesn't allow.[^POS-11371] PostgreSQL's adapter does so with locks on rows, in case somebody has put a plan together by hand.

[^POS-50099]: **POS-50099.** An adapter must add nothing to the contract and change nothing in it. *Applies to:* Every adapter.
[^POS-11371]: **POS-11371.** An adapter may read the capabilities in the contract only to refuse a plan that the contract doesn't allow, and must not choose by them. *Applies to:* Every adapter. What a query needs was chosen when the plan was built. PostgreSQL's adapter refuses row locks in this way.

If an adapter can't write something, it reports an error that says so.[^POS-99760] It may choose another form by itself only if this is still one statement with the same meaning.[^POS-83517]

[^POS-99760]: **POS-99760.** If an adapter can't write something, it must report an error that says so. *Applies to:* Every adapter. It may choose another form by itself only if this is still one statement with the same meaning. *Why:* [Packages and layering](../packages-and-layering.md#code-belongs-to-a-domain-the-framework-a-family-the-targets-or-the-extensions)
[^POS-83517]: **POS-83517.** The adapter must neither change what the statement in a plan does nor make several statements of it. *Applies to:* Every plan on every database. *Why:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](../queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs)

<<<<<<< HEAD
What only the adapter can know, it decides.[^POS-26275] PostgreSQL can't always tell the type of a parameter, so its adapter writes a cast, such as `$1::vector`, unless the type is one that PostgreSQL recognizes reliably.[^POS-26275] A list always gets one, unless it belongs to a raw column. The author of a type has nothing to set for this ([ADR 205](../../../architecture%20docs/adrs/ADR%20205%20-%20SQL%20cast%20emission%20is%20adapter%20policy.md)).[^POS-26275]

[^POS-26275]: **POS-26275.** The adapter must decide by itself where a statement needs a cast, and the author of a type must have nothing to set for this. *Applies to:* PostgreSQL. Its adapter casts a parameter unless its type is one that PostgreSQL recognizes reliably, and casts a list. The exception is a value for a raw column, also a list, which never gets a cast, because a cast could cut it. *Why:* [Adding a type](../types-and-values/adding-a-type.md#a-codec-doesnt-rely-on-the-drivers-library-and-leaves-the-sql-to-the-adapter)
=======
What only the adapter can know, it decides.[^POS-26275] PostgreSQL can't always tell the type of a parameter, so its adapter writes a cast, such as `$1::vector`, unless the type is one that PostgreSQL recognizes reliably.[^POS-26275] A list always gets one, unless it belongs to a raw column.[^POS-26275] The author of a type has nothing to set for this ([ADR 205](../../../architecture%20docs/adrs/ADR%20205%20-%20SQL%20cast%20emission%20is%20adapter%20policy.md)).[^POS-26275]

[^POS-26275]: **POS-26275.** The adapter must decide by itself where a statement needs a cast, and the author of a type must have nothing to set for this. *Applies to:* PostgreSQL. Its adapter casts a parameter unless its type is one that PostgreSQL recognizes reliably, and casts a list. The exception is a value for a raw column, also a list, which never gets a cast, because a cast could cut it.
>>>>>>> origin/wmadden-electric/docs-subjects-1

## In an application, the driver is created without a URL and connected later with `connect`

The driver for queries is created without a URL, and without reading the environment.[^POS-22437] The function `connect` then tells it where the database is: with a URL, or with a pool or client that the application already has, whatever this driver accepts.[^POS-22437] If it is used before, it reports this at once.[^POS-43646] So all parts of an application can be put together, and queries can be built, where no database is within reach. The driver for the commands is different: its `create()` takes the URL and connects ([ADR 151](../../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md), [ADR 159](../../../architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)).[^POS-22437]

[^POS-22437]: **POS-22437.** The driver for queries must be created without a URL and without reading the environment, and get the database later through `connect`. *Applies to:* Every driver in an application. `connect` takes a URL, or a pool or client that the application already has, whatever this driver accepts. The driver for the commands connects in its `create()`.
[^POS-43646]: **POS-43646.** A driver for queries that is used before `connect` must report this at once. *Applies to:* Every driver in an application.

**The target descriptor says which settings a session needs, and the driver applies them.**[^POS-17322] The codecs for dates on PostgreSQL, for example, read the ISO form, so the target descriptor of PostgreSQL asks for `DateStyle=ISO`. The driver makes sure of it on every connection, also on those of a pool that the application has supplied.[^POS-17322] A target descriptor asks only for settings that a driver can make at the start of a connection on every server, also through a pooler.[^POS-56199] A codec never changes a setting.[^POS-32814] If it can't read a value because of one, it refuses the value and names the setting.[^POS-32814]

[^POS-17322]: **POS-17322.** The target descriptor must say which settings a session needs, and the driver must apply them on every connection. *Applies to:* Every target, also on the connections of a pool that the application has supplied.
[^POS-56199]: **POS-56199.** A target descriptor may ask only for settings that a driver can make at the start of a connection on every server, also through a pooler. *Applies to:* Every target.
[^POS-32814]: **POS-32814.** A codec must never change a setting of the session, and if it can't read a value because of one, it must refuse the value and name the setting. *Applies to:* Every codec. *Why:* [How a default is written and stored](../types-and-values/values-in-the-contract.md#prisma-orm-refuses-dates-and-money-values-in-an-ambiguous-format)

**The driver cleans up when an application leaves a result early,** by breaking out of the loop over the rows or calling `return()`.[^POS-89659] The driver then closes what is still open on the server, and gives the connection back if it had taken one for this query.[^POS-89659] This can happen twice, so doing it again must do no harm.[^POS-37867] A write still runs to its end.[^POS-89659] And if an application only stops asking for rows, without leaving the loop, nobody notices.[^POS-89659]

[^POS-89659]: **POS-89659.** If an application leaves the loop over the rows of a result early, the driver must end the query, and give back the connection if it had taken one for it. *Applies to:* Every driver, if the application breaks out of the loop or calls `return()`. A write still runs to its end. If the application only stops asking for rows, nobody notices. *Why:* [Databases](../databases.md#the-driver-manages-connections-and-transactions), [Runtime and middleware](../runtime-and-middleware.md#the-application-reads-the-rows-of-a-result-one-by-one-or-all-at-once)
[^POS-37867]: **POS-37867.** Ending a query early must do no harm if it happens twice. *Applies to:* Every driver.

**Limits of the way to the database are the driver's concern,** such as the largest request that an HTTP proxy lets through.[^POS-16326] It can send in portions or compress, or it reports an error that Prisma ORM's errors can express.[^POS-16326] A driver that can't keep a transaction open doesn't declare `conn.interactiveTransactions`.[^POS-78094]

[^POS-16326]: **POS-16326.** The driver must deal with the limits of the way to the database: it sends in portions or compresses, or reports an error that Prisma ORM's errors can express. *Applies to:* Every driver, for example with the largest request that an HTTP proxy lets through. *Why:* [Supported platforms](../supported-platforms.md#the-driver-connects-to-the-database-and-declares-the-connections-capabilities)
[^POS-78094]: **POS-78094.** A driver that can't keep a transaction open must not declare `conn.interactiveTransactions`. *Applies to:* Every driver.

## Database libraries such as `pg` are peer dependencies, each supported in one major version

Libraries such as `pg` and `mongodb` are *peer dependencies*: the application lists them itself, and so sees and chooses the version.[^POS-56197] Prisma ORM supports one major version of each at a time.[^POS-22820] A new major version of the library is therefore a breaking release of Prisma ORM ([ADR 219](../../../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md)).[^POS-22820]

[^POS-56197]: **POS-56197.** The library for a database, such as `pg` or `mongodb`, must be a peer dependency, which the application lists itself. *Applies to:* Every such library, so that the application sees and chooses the version.
[^POS-22820]: **POS-22820.** Prisma ORM must support one major version of each database library at a time, and support for a new one is a breaking release. *Applies to:* Every library that is a peer dependency.

The application exchanges some objects of these libraries with Prisma ORM, such as an `ObjectId`. Prisma ORM exports these classes again, as they are, so that the application imports them from the package for its database.[^POS-67159] A few have no such export yet, such as `Pool` and `Client` of `pg`, and are imported from the library.[^POS-67159] Prisma ORM doesn't wrap the classes, because then each value would have to be converted at the boundary.[^POS-67159] This works only with a single major version, because classes of two versions aren't the same for `instanceof`. Types for the options of a library aren't exported again, and no public type of Prisma ORM is meant to be built from them, because they would change with the installed version.[^POS-66459]

[^POS-67159]: **POS-67159.** Prisma ORM must export the classes of a database library whose objects the application exchanges with it, as they are and without wrapping them. *Applies to:* For example `ObjectId`. A few have no such export yet, such as `Pool` and `Client` of `pg`.
[^POS-66459]: **POS-66459.** Prisma ORM must not export the types for the options of a database library, and is meant to build no public type from them. *Applies to:* Every library that is a peer dependency, because these types change with the installed version. The exceptions are `createPgPool` and `createPgClient` of PostgreSQL's driver.

## Some commands, such as `contract infer`, work only with some families

Every family can read a contract, read the structure and the signature of a database, and verify and sign it.[^POS-38941] Some things make sense only for some families, such as writing a contract from an existing database. Such a thing is an optional interface that a family implements or not.[^POS-22999] The commands ask whether it is there.[^POS-22999] They never ask which family they have.[^POS-22999] If it is missing, the error names what is missing, and not the family ([ADR 207](../../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).[^POS-22999] So the commands need no change for a new family.

[^POS-38941]: **POS-38941.** Every family must be able to read a contract, read the structure and the signature of a database, and verify and sign it. *Applies to:* Every family.
[^POS-22999]: **POS-22999.** What makes sense only for some families must be an optional interface, and the commands must ask whether it is there, and never which family they have. *Applies to:* Every command, for example `contract infer`. If the interface is missing, the error names what is missing, and not the family. *Why:* [Command line](../command-line.md#the-config-names-the-contract-source-the-database-and-the-extensions), [Writing a command](../command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config)

The interface of a family has methods of two kinds. *Actions* stand for what a user wants, such as verifying a database, and report on it.[^POS-40798] *Primitives* only return data, such as the structure of a database.[^POS-40798] An action uses primitives, and never another action.[^POS-40798] Otherwise, one wish of the user would be reported as two ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md)).

[^POS-40798]: **POS-40798.** In the interface of a family, an action must use primitives, and never another action. *Applies to:* Actions stand for what a user wants, such as verifying a database, and report on it. Primitives only return data. *Why:* [Writing a command](../command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config)
