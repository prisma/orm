---
type: Principles
title: "Principles"
description: "The ideas on which Prisma ORM is built, each with its reason and, for some, its price: it works from a contract and from plans, tells users what it does and what is wrong, lets them work with models across databases, and is extended by packages. For example: every part works from one contract, and advice fits who gets it, where, and how often. How the parts work together is on Overview."
x-belongs-to: /README.md
---

# Principles

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

Prisma ORM is built on the ideas on this page. Each section says what we do because of one idea, and why. Some also say what we gave up for it.

The [overview](overview.md) explains how the parts of Prisma ORM work together. Two of its terms come up again and again here: the *[contract](glossary.md#contract)*, the file that describes the data an application needs, and a *[target](glossary.md#target)*, the support for one database, such as PostgreSQL.

## Prisma ORM works from a contract and from plans

### Contract-first: every part works from one description of the data

`contract.json` defines what is to exist in the database, what is allowed there, and what the application expects. The code that changes the schema and the code that runs queries work from the same contract, so there is one place that says how the database is meant to be.

The contract also decides whether something may go on. The database records with which contract it was last signed. Before a migration runs, Prisma ORM compares this *contract signature* with the contract from which the migration starts, and stops if they differ. The SQL runtime makes the comparison when it first uses the database, and warns.

A contract contains data and no code. So every tool can read it without running the application, and Prisma ORM can compare two contracts and see what has changed. The price is that something which only a function could decide has no place in the contract, for example a default value that the application's own code works out ([ADR 096](../architecture%20docs/adrs/ADR%20096%20-%20TS-authored%20contract%20parity%20%26%20purity%20rules.md), [Data contract](subjects/data-contract.md)).

### Plans are the product: each query and each migration is written out before it runs

What Prisma ORM makes from a query or a change to the models isn't yet an effect in the database. Its product is a *plan*, in which everything that has to be done is written down. Only then does something run. In this principle, a plan is meant in a wide sense. For a query, it is the plan that the overview shows, with its one statement. For a migration, it is the list of operations by which a database that satisfies one contract comes to satisfy another, with checks before and after each.

A plan is immutable. So it can be shown to somebody, identified by a hash, logged and audited, and it can be carried to another environment and still be the same. A call that did its work step by step could only be watched while it runs, and then it is too late to object.

That a plan for a query is only one statement makes the query predictable. Whoever reads the plan sees everything that Prisma ORM will do in the database for it, unless middleware changes it. The price is that whatever needs several statements needs several plans, and a query builder doesn't hide this ([ADR 002](../architecture%20docs/adrs/ADR%20002%20-%20Plans%20are%20Immutable.md), [ADR 003](../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md), [ADR 001](../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md)).

## Prisma ORM tells users what it does, and what is wrong

### Explicit over implicit: no hidden queries, no fallbacks, no guesses

Code must be explicit and unambiguous, and never magical. We design the interfaces of Prisma ORM so that the code which uses them shows what it does, to the person who reads it and to the agent that changes it. So the query builder and raw SQL never send a second query on their own, never switch to another way of getting a result, and leave to the adapter only how a statement is written, and not what it does or how many run. If a result can be reached in several ways, the user chooses one in the query, with a hint or an annotation, or it follows from the capabilities in the contract.

The [ORM client](glossary.md#orm-client) is a layer above this. One of its calls can run several statements, such as a write to several tables, or one query for each relation if the contract lacks the capabilities to load them together. This is no fallback and no guess: which way it takes follows from the call and the contract, before anything runs, and middleware sees each statement ([ADR 164](../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)). Everywhere else, the code shows several steps as a transaction or a pipeline.

The same applies to migrations. If the field `name` is gone and `fullName` is new, Prisma ORM doesn't take this for a rename. It asks. The price is that users write down some things that another tool would assume.

### Feedback before execution: a mistake is found as early as possible

Prisma ORM has checks for the time when code is written, for the pull request, and for the deploy. TypeScript marks a misspelled field while somebody types. `migration check` finds a damaged migration in the pull request, without a database. `db verify` stops a deploy if the database doesn't satisfy the contract. Each says what is wrong and how to correct it.

The later a mistake is found, the more it has already caused. And agents work in short rounds: they try something, read the answer, and try again.

When an application first uses an SQL database, the runtime compares its contract with the signature, and only warns if they differ. An application must not stop serving its users for this ([ADR 333](../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)).

### Safe to delegate to: Prisma ORM shows what it will do, checks its work, and asks before it destroys anything

This is above all about changes to the schema, because one can cost all the data in a table. So people can leave such work to a tool, or to an agent that uses the tool, only if they see beforehand what will happen, and if nothing is lost without their consent.

Prisma ORM therefore shows the operations before they run, and checks afterwards that they have had their effect. If a migration that it plans would lose data, it asks about each loss before it writes the migration. `db update` asks as well, unless the policy of the database permits or forbids all losses. The user can also answer in advance, in the command. If nobody can answer, the command stops. A loss that somebody writes into a migration by hand isn't asked about, so the review has to find it.

How strict the guardrails are depends on the database. Development databases are meant to be changed automatically, and staging and production only with strict guardrails and the approval of a person. The place for the approval is the review of a migration. The guardrails are two policies, which the team records in the database itself. The *change policy* says whether only migrations may change the schema. The *data protection policy* says whether a change may lose data, or widen who can read or write rows: never, only with consent, or freely. If a team records nothing, a production database is treated like any other: `db update` may change it, and a loss of data needs consent ([Changing a database](subjects/migrations/changing-a-database.md#which-changes-a-database-allows)).

### Advice the user can follow: it fits who gets it, where, and how often

Prisma ORM advises only what the one who gets the advice would do where it reaches them. Otherwise, it says what happened and what is uncertain. This holds for errors, warnings and the output of commands, and for documentation, upgrade instructions and skills. So whoever writes advice first works out who gets it, where, and how often:

- **An error while an application runs** reaches the code that catches it, while a request waits for an answer, perhaps a thousand times a day. The developer sees it later, in a log. Suppose that a write timed out. "Wait until the server has finished, check what was stored, and run again what is missing" is possible for a developer with a database console and time for one failure. But the code can't do it, and nobody does it for each of a thousand.
- **An error or a warning of a command** reaches somebody at a terminal, an agent, or the log of a CI job, once for each run. "Pass `--db`" is good advice for all of them. "Open this page in a browser" is none for a CI job.
- **A page about an error,** such as an entry of the error reference, is judged by the situation in which the error arrives, and not by that of somebody who has time to read.
- **A step of an upgrade instruction or a skill** is done once for each project, by a person or an agent, on all its code and data.

That each step is possible for somebody isn't enough. Advice that nobody follows where it arrives hides that nothing can be done. And a warning that comes back whatever its readers do teaches them to ignore warnings, also those that matter. So Prisma ORM leaves such advice out, and says, for example, that the write may be stored or not, and that Prisma can't tell which. What a reader can change once to prevent the next case, such as a setting or a mistake in the code, is good advice.

Some advice reaches different readers and suits only some of them, such as "open this page in a browser" at a terminal and in a CI job. Then it says whom it is for. But naming a reader isn't enough: the text has to reach this reader there regularly, and they have to be willing to do it as often as it comes. "If you have a database console and only one such failure" names a reader whom the error hardly ever reaches.

This limits advice, and not information. Prisma ORM still reports every error. If there is another way to deal with a fault that its reader would take there, the text names it. Prisma ORM also says what it has left out or couldn't check, because the user would otherwise take the result for complete. And a warning that only states a fact, and advises nothing, is still given ([ADR 224](../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)).

## Users work with models, across databases and JavaScript platforms

### Domain-first surfaces: users write about models, fields and relations, and not about tables

What an application is about is its *domain*. For a shop, that is customers and orders, and so its contract has the models `Customer` and `Order`. The *surfaces* of Prisma ORM are what its users work with, above all the contract and the ORM client. There, they define and query these models, and don't have to think about tables. For whoever wants to work with tables, there is the SQL query builder.

Details of the database can be set, too: the names of tables, the types of columns, indexes, or the names of foreign keys. But they come second. They have attributes and types of their own, such as `@@map` for the name of a table, or belong to the package for one database, and don't mix with what the user wants to say about the domain. So a contract can be read as a description of the domain, and moves more easily from one database to another ([ADR 172](../architecture%20docs/adrs/ADR%20172%20-%20Contract%20domain-storage%20separation.md), [ADR 178](../architecture%20docs/adrs/ADR%20178%20-%20Value%20objects%20in%20the%20contract.md)).

### Familiar with one database, fluent in another: the interface is as similar as the databases allow

Whoever has learned Prisma ORM on PostgreSQL should find their way on MongoDB, too. So we aim for a symmetrical interface on all databases. PostgreSQL is the reference: the other targets follow its patterns, and aim to support all its features.

They differ in two cases only: where the database itself makes a feature impossible, and where another way is more natural there. So the interface is meant to be symmetrical, and not identical.

### Escape hatches: what an abstraction can't express, users can still write themselves

No abstraction covers every case. A query that the query builder can't express is written in raw SQL. It becomes a plan like any other, and the same runtime and middleware handle it ([ADR 247](../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)). Without such a way out, users would have to leave Prisma ORM for a single query. So every abstraction on a high level needs one.

### Prisma ORM must run wherever its users' JavaScript runs

Users shouldn't have to choose their platform by their ORM. So Prisma ORM must run on a server as well as in a serverless function or at the edge, and work with the frameworks and build tools that users already have, today and as they change.

This looks forward, and not back. We support current versions, and an older one only if somebody really needs it. CommonJS isn't supported ([Supported platforms](subjects/supported-platforms.md)).

## Databases and features are added as packages around a small core

### Thin core, fat targets: the core stays small, and what is specific to a database is in its target

The core defines what a contract and a plan are, the steps in which a query runs, and where policies are applied. The framework, which is the core with the tools that all databases share, fundamentally knows nothing about any database, query language, or schema format. Whatever belongs to one database is in its target, with the adapter, or in an extension for it. What can be built as an extension, or by users in their own code, isn't built into the core.

A small core is a stable one. All other parts rest on it, so each change there can break any of them. In Prisma 7, where everything was connected, new features were risky for this reason.

Databases still differ in what they can do. This is explicit: the contract lists the *[capabilities](glossary.md#capability)* that an application requires, and Prisma ORM checks that the database and the connection provide them. So a target can be added or exchanged without touching the core.

The price is that some features which users ask for don't come with the core, such as rules for validating models. They need an extension, or code in the application ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md), [ADR 293](../architecture%20docs/adrs/ADR%20293%20-%20Validations%2C%20soft%20delete%20and%20lifecycle%20hooks%20are%20not%20in%20the%20core.md)).

### The framework provides affordances; targets implement specifics: the shared code asks, and each target answers

The framework offers the author of a target *affordances*: interfaces and base classes that show what has to be filled in. The *specifics* are what only this target knows, such as how it writes a statement, which types it has, or a kind of object that no other database has.

For example, shared code needs a value converted to another type. PostgreSQL writes this as `expr::type`, and SQLite as `CAST(expr AS type)`. So the shared code doesn't write the conversion itself. It calls an interface, and each target supplies its answer.

The framework never asks which target it is working with, has no fields that only one target needs, and never does what is the target's task. An `if (target === 'postgres')` in shared code would mean that each new target needs changes there, and somebody outside Prisma couldn't make them. With interfaces, an author who fills them in arrives at the intended design without having to know it first. The price is that a new difference between databases first needs an interface, where the `if` would have been quicker ([ADR 185](../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md), [ADR 225](../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).

### Familiar with one target, fluent in another: whoever builds targets finds them all in the same form

All targets fill in the same interfaces. So a developer who knows the code of one can read the next in the same way, and has to learn only its specifics, and not a new architecture. A schema is verified through the same interface on SQL and on MongoDB, and a stored contract is read back in the same way. And the idea of a *namespace*, a group of tables or collections with names of its own, is the same, whether it is a schema of PostgreSQL, a database of MySQL or one of MongoDB.

This is what lets an ecosystem grow. Somebody can build a target for CockroachDB that extends PostgreSQL's, or one for MongoDB Atlas that extends MongoDB's. It takes over the form, and its author doesn't have to invent an architecture ([Databases](subjects/databases.md)).

### Compose, don't configure: users add behavior by adding a part, and not by setting a switch

Behavior that an application needs beyond the core comes from targets with their adapters, from extensions and from middleware. There are no global flags, and no magic modes that change what the rest of the code does. So the code shows which parts are in use, and a new one needs no change in the core. An extension can add types, functions and operations, and middleware can log queries or cache their results.

The ORM client is such a part, too. It is optional, and builds the same kind of query tree as the SQL query builder. So an application can use either, or both ([ADR 015](../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)). What we gave up for this is some convenience: users assemble a few things themselves. To log every query, for example, they add a middleware.

### Modular, composable packages: only what an application imports ends up in it

Importing a package has no side effects, and each package has several entry points with named exports. So a bundler can leave out everything that isn't imported.

We ship ES modules, and the TypeScript source with them, because modern build tools work best with these ([Packages and layering](subjects/packages-and-layering.md)).

### No advantage for Prisma's own products

All of Prisma's products build on the same interfaces of Prisma ORM that are available to everybody else. No interface is reserved for them. If one of our products needs an interface that Prisma ORM doesn't have, we add it for everybody. A service that tries out a migration before a deploy, for example, can come from Prisma or from anybody else, and has to use the same interface ([ADR 365](../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 005: Thin Core, Fat Targets](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md): The core holds contracts, plans, the lifecycle and verification, and no behaviour of one database. What is specific to a database stands in its target and adapter, behind interfaces. Query code asks which capabilities the contract requires, and never which database it runs on. Targets and drivers declare capabilities, adapters don't. Its package names and list of hooks are out of date.

<!-- recall:end -->
