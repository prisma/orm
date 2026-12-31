---
type: Purpose
title: "Purpose"
description: "What Prisma ORM is for: it connects a TypeScript application to its database, is designed for software agents first and then for the people who work with them, and is an open framework on which others build. For whom it is: software agents, developers, teams that come from Prisma 7, and authors of extensions. What it optimises for and what not, such as CommonJS, and what nobody should assume, such as that a missing feature is unwanted."
x-belongs-to: "/README.md"
x-presents: [GOL-289521, GOL-107869, GOL-735050, GOL-700366]
---

# Project intent

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

Prisma ORM connects a TypeScript application to its database.[^GOL-289521] It is designed for software agents first, and then for the people who work with them.[^GOL-107869] And it is an open framework, on which others build without waiting for us and without changing its core.[^GOL-735050] What follows from this for its design is on [Principles](principles.md).

[^GOL-289521]: **GOL-289521.** **Connect an application to its database** Developers who write TypeScript or JavaScript can connect their application to its database.
[^GOL-107869]: **GOL-107869.** **Made for software agents first** Prisma ORM is designed for software agents first, and then for the people who work with them, so that they can do their work on the database of an application. *Explained in:* [Principles](principles.md#principles)
[^GOL-735050]: **GOL-735050.** **An open framework** Others can build on Prisma ORM without waiting for its core team and without changing its core. *Explained in:* [Principles](principles.md#principles)

Its centre is the data contract: one `contract.json`, with a matching `contract.d.ts`, that says what the database must provide and what the application may use.[^PRI-272052] Queries that Prisma ORM builds compile into plans[^POS-23945] that are checked against the contract before they touch data.[^POS-11784] This page is about Prisma 8, the present version, which is a rewrite of Prisma ORM in TypeScript.

[^PRI-272052]: **PRI-272052.** **Contract-first** A contract binds an application and its database, and Prisma ORM enforces it: the database must provide everything that the contract lists, and the application may use nothing else. *Explained in:* [Principles](principles.md), [Principles: Principles](principles.md#principles), [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract: Data contract](subjects/data-contract.md#data-contract), [Data contract: The contract lists what the database must have and your queries may use](subjects/data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [The contents of contract.json](subjects/data-contract/contract-json.md#the-contents-of-contractjson), [Migrations](subjects/migrations.md#a-contract-lists-what-the-database-must-have), [Running a migration](subjects/migrations/running.md#db-migrate-signs-the-database-only-after-a-migration-has-succeeded), [Verifying and signing a database](subjects/migrations/verifying.md#verifying-and-signing-a-database)
[^POS-23945]: **POS-23945.** A query must become a plan before it runs. *Scope:* Every query on every database, from the ORM client, the query builder or a raw query, and from a way to write queries that a package adds. *Explained in:* [Queries](subjects/queries.md#queries), [Queries on MongoDB](subjects/queries/mongodb.md#queries-on-mongodb)
[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Explained in:* [Principles](principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](subjects/data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Queries: For a single query, you can use the builder or SQL instead](subjects/queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Queries: Every query passes your middleware, however you write it](subjects/queries.md#every-query-passes-your-middleware-however-you-write-it), [Queries: MongoDB has the same three ways to write a query](subjects/queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [The ORM client](subjects/queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan), [Plans, and new ways to write a query](subjects/queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](subjects/runtime-and-middleware.md#runtime-and-middleware), [Extending the runtime](subjects/runtime-and-middleware/extending.md#your-own-runtime-must-check-each-plan-and-call-all-middleware)

The [vision](./00-purpose/vision.md) says what the maintainers value and where they invest. The page [Declined features](subjects/declined-features.md) lists the requests the maintainers have declined, with what to use instead.

When other docs or code conflict with this page, treat this page as the project's intent.

## What this project is

- **A framework in which every part is an extension.** Support for each database, the ORM client and the query builders are extensions. They are built on the same public interface that any extension author uses.[^POS-36793]
- **A small core that the core team maintains.** The core does not take a feature that an extension or user code can provide.[^PRI-852760] Will Madden, 2026-10-22: "we will not build in the core features which can be built in extension/user space."
- **Composed, not configured.** New behaviour comes from extensions and middleware, not from patching the core or adding global flags ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)).[^PRI-913578]

[^POS-36793]: **POS-36793.** The support for each database, the query builders and the ORM client must be built on the same public interfaces that anybody can use for an extension. *Scope:* Prisma's own packages. *Explained in:* [Glossary](glossary.md#extension), [Principles: An open framework: the core team must never be the bottleneck](principles.md#an-open-framework-the-core-team-must-never-be-the-bottleneck), [Principles: Stewards, not gatekeepers: we don't decide what others build on Prisma ORM](principles.md#stewards-not-gatekeepers-we-dont-decide-what-others-build-on-prisma-orm), [Extensions](subjects/extensions.md#extensions)
[^PRI-852760]: **PRI-852760.** **Thin core, fat targets** What can be built outside the core of Prisma ORM isn't built into it, and what is particular to a database stands in the extension for this database. *Explained in:* [Principles](principles.md), [Principles: Thin core, fat targets: what can be built outside the core isn't built into it](principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Extensions](subjects/extensions.md#extensions), [The planner and the runner](subjects/migrations/planner-and-runner.md#you-can-add-support-for-another-database-without-changing-the-framework), [Checking a migration before the deploy](subjects/migrations/previewing.md#prisma-orm-checks-migrations-without-a-shadow-database), [Packages and layering: Packages and layering](subjects/packages-and-layering.md#packages-and-layering), [Packages and layering: New code goes into the core only if it can't be built outside](subjects/packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside), [Runtime and middleware](subjects/runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries)
[^PRI-913578]: **PRI-913578.** **Compose, don't configure** To change how Prisma ORM behaves, you add a part to your application, and set no global flag that changes what code elsewhere does. *Explained in:* [Principles](principles.md#compose-dont-configure-you-add-parts-and-set-no-global-flags), [Runtime and middleware](subjects/runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries)

## Who it is for

- **Software agents, and the people who work with them.**[^GOL-107869] Agents need predictable behaviour, machine-readable structure and fast feedback.[^ASM-149556] The packages ship skills that agents load to do the work.
- **TypeScript and JavaScript developers** who build applications on a database.[^GOL-289521]
- **Teams moving from Prisma 7, one step at a time.**[^GOL-700366] Prisma 8 can read a Prisma 7 schema as its contract source while Prisma 7 still owns the database[^POS-92082] ([ADR 252](../architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)).
- **Extension authors**, who add a database, a tool or a library to Prisma 8 through an extension.[^GOL-735050]

[^ASM-149556]: **ASM-149556.** Software agents need a tool that behaves predictably, has a structure that programs can read, and gives feedback fast.
[^GOL-700366]: **GOL-700366.** **From Prisma 7 one step at a time** A team that uses Prisma 7 can move to Prisma 8 one step at a time.
[^POS-92082]: **POS-92082.** A project that still runs Prisma 7 must be able to name its `schema.prisma` as the source of its contract for Prisma 8, as long as Prisma 7 is supported. *Scope:* Projects on PostgreSQL, for the transition only. On MongoDB, the same applies to the schema of a Prisma 6 project. When the project stops running Prisma 7, it converts its schema. *Explained in:* [Glossary](glossary.md#contract-provider), [Setting up a project](subjects/command-line/setting-up-a-project.md#orm-init-can-keep-your-prisma-7-schema), [Emitting the contract](subjects/data-contract/emitting.md#you-can-start-from-an-existing-database-or-an-earlier-prisma-schema), [Verifying and signing a database](subjects/migrations/verifying.md#db-sign-signs-a-database-that-has-tables-already)

Optimise for:

- **Deterministic behaviour.** Declarative artifacts define every execution path, and checks run before data is touched.[^PRI-676843]
- **Explicit behaviour.** No hidden extra round-trips, fallbacks or guesses.[^PRI-318604] One query builder call compiles to one SQL statement[^POS-90169] ([ADR 003](../architecture%20docs/adrs/ADR%20003%20-%20One%20Query%20One%20Statement.md)).
- **Feedback before execution.** Offline checks and contract signature verification say what is wrong and how to fix it before anything runs.[^PRI-245748]

[^PRI-676843]: **PRI-676843.** **Deterministic behaviour** Prisma ORM behaves in the same way every time, because declared files define what it does, it checks before it touches data, and it says what it does in a form that programs can read. *Explained in:* [Principles](principles.md#principles)
[^PRI-318604]: **PRI-318604.** **Explicit over implicit** Prisma ORM makes no hidden round trips for queries, doesn't silently fall back to another way of getting a result, and doesn't guess. *Explained in:* [Principles: Explicit over implicit: no hidden queries, no silent fallbacks, no guesses](principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Principles: Developer experience must be exceptional: code says what it means](principles.md#developer-experience-must-be-exceptional-code-says-what-it-means), [The ORM client](subjects/queries/orm-client.md#the-orm-client-chooses-its-statements-by-the-contract-not-the-database)
[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Scope:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Explained in:* [Glossary](glossary.md#plan), [Principles](principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Databases: A target consists of a descriptor, an adapter and a driver](subjects/databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](subjects/databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries: Queries](subjects/queries.md#queries), [Queries: MongoDB has the same three ways to write a query](subjects/queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](subjects/queries/mongodb.md#queries-on-mongodb), [Plans, and new ways to write a query](subjects/queries/plans.md#plans-and-new-ways-to-write-a-query), [Runtime and middleware: Runtime and middleware](subjects/runtime-and-middleware.md#runtime-and-middleware), [Runtime and middleware: The runtime takes every plan through the same steps](subjects/runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)
[^PRI-245748]: **PRI-245748.** **Feedback before execution** Prisma ORM reports a mistake as early as it can: when code is written, when a change is planned, or when it is about to be carried out. *Explained in:* [Principles](principles.md#feedback-before-execution-a-mistake-is-reported-as-early-as-possible), [Errors](subjects/errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can), [Migrations](subjects/migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next)

It does not need to optimise for:

- **CommonJS or older runtimes.** Packages are ES modules only.[^POS-36928] The supported version of each runtime and database starts at the latest release the project tests against[^POS-68234], and is lowered only when a concrete user need justifies it[^POS-15581] ([ADR 222](../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)).
- **Reproducing Prisma 7 query behaviour.** A Prisma 7 schema used as a contract source describes a database. It does not commit Prisma 8 to behaving like Prisma 7[^POS-526171] ([GA plan, principle 4](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/decisions.md#principles)).

[^POS-36928]: **POS-36928.** Prisma ORM must be published only as ES modules, without entry points for CommonJS. *Scope:* Every published package, also of extensions. *Explained in:* [Principles: Prisma ORM must run wherever your JavaScript runs, and change with it](principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it), [Principles: Your application carries only what it imports](principles.md#your-application-carries-only-what-it-imports), [What a published package contains](subjects/packages-and-layering/published-packages.md#bundlers-can-leave-out-what-an-application-doesnt-need), [Supported platforms](subjects/supported-platforms.md#a-project-has-to-use-es-modules)
[^POS-68234]: **POS-68234.** The oldest supported version should at first be the latest stable release that our tests run against. *Scope:* Node.js, Bun, TypeScript and the databases, when we begin to support one. ADR 222 names the exceptions, such as the long-term support lines of MySQL and MariaDB. *Explained in:* [Supported platforms](subjects/supported-platforms.md#we-support-older-versions-only-if-users-need-them)
[^POS-15581]: **POS-15581.** We may add support for an older version only if users have a concrete need for it. *Scope:* Node.js, Bun, TypeScript and the databases. The tests must then run against this version. *Explained in:* [Principles](principles.md#prisma-orm-must-run-wherever-your-javascript-runs-and-change-with-it), [Supported platforms](subjects/supported-platforms.md#we-support-older-versions-only-if-users-need-them)
[^POS-526171]: **POS-526171.** Prisma 8 isn't bound to behave like Prisma 7 where a project keeps its Prisma 7 schema. *Scope:* Queries in projects whose contract source is a Prisma 7 schema, because this schema describes a database, and not how queries behave.

## What not to assume

- **Do not assume a Prisma 7 feature exists in Prisma 8.** Check the [`prisma-8` skill](../../skills/prisma-8/).
- **Do not assume a missing feature is unwanted.** Only a recorded decision rules a feature out: an entry on [Declined features](subjects/declined-features.md), or an accepted ADR.[^POS-758402]
- **Do not assume the folders under `projects/` are a roadmap.** They describe work in progress.
- **Do not assume the ORM client is the only way to query.** The ORM is optional[^POS-35435] and builds the same relational AST as the SQL query builder, and there is a raw SQL lane ([ADR 015](../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md), [ADR 247](../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)). A request is often answered by a surface that already exists.

[^POS-758402]: **POS-758402.** A feature that Prisma ORM lacks may be taken as unwanted only if a recorded decision refuses it. *Scope:* Everybody who judges or proposes a feature. The decision is an entry on "Declined features" or an accepted ADR, and not the folder `projects/`, which describes work in progress. *Explained in:* [Declined features](subjects/declined-features.md#declined-features)
[^POS-35435]: **POS-35435.** An application must be able to query without using the ORM client. *Scope:* Every application on a SQL database, with the query builder or raw SQL. The facade contains the ORM client all the same. *Explained in:* [Principles](principles.md#compose-dont-configure-you-add-parts-and-set-no-global-flags), [Packages and layering](subjects/packages-and-layering.md#each-database-has-packages-of-its-own-around-one-framework), [Queries](subjects/queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns)

## Agent guidance

If you are an agent working in this repo:

- Read this file before making product-level decisions.
- Before you judge a feature request or a pull request, or propose a feature, read the [vision](./00-purpose/vision.md) too, and judge it by [direction fit](../oss/pr-triage.md#step-5--direction-fit).
- Open [Declined features](subjects/declined-features.md) before you propose a new surface. If an entry there covers the request, cite it.[^POS-322466]

[^POS-322466]: **POS-322466.** Whoever judges or proposes a feature of Prisma ORM must first compare it with the purpose, the vision and the declined features. *Scope:* Agents that work in Prisma ORM's repository, for feature requests, pull requests and proposals of their own. *Explained in:* [Declined features](subjects/declined-features.md#declined-features)

<!-- recall:begin -->

## More on this subject

**Purpose**

- [Vision](00-purpose/vision.md): Where Prisma ORM is going, in two parts. The values are what every design has to weigh: for example, nothing in the core that an extension can provide, code that is explicit and never magical, and one interface that is familiar across databases. The durable themes are where the maintainers invest: databases in their order, the contract, queries, migrations, extensions, agents, tools and the way from Prisma 7.

<!-- recall:end -->
