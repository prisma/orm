---
type: Subject Page
title: "Plans, and new ways to write a query"
description: "What a plan consists of, how functions and names get into it, and which rules a package follows that adds its own way to write queries. For example: what builds a plan leaves the SQL text to the adapter. For authors of extensions. How a plan is run belongs to \"Runtime and middleware\"."
x-presents: [POS-25954]
x-belongs-to: /design/subjects/queries.md
---

# Plans, and new ways to write a query

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Queries](../queries.md). <!-- recall -->

A *plan* describes one statement for the database, and the ORM client, the query builder and raw SQL have in common that they produce plans. A package can add another way to write queries by doing the same.[^POS-71491] This page explains what is in a plan and why, and which rules such a package follows. The code and older documents call a way to write queries a *lane*.

[^POS-71491]: **POS-71491.** A package may add its own way to write queries, in any form, if it produces plans that keep to the same rules as all others. *Scope:* Every package that adds one. The rules are on "Plans, and new ways to write a query". *Explained in:* [Queries](../queries.md#an-extension-can-add-query-functions-or-a-new-way-to-write-queries)

## The runtime turns a query plan into an execution plan

What builds a query produces a *query plan*, the value that `build()` returns.[^POS-84070] It says what the query means, and for which contract it was planned.[^POS-88755][^POS-84070] For SQL, the meaning is a *syntax tree*: a value with a node for the `SELECT`, one for each condition, and so on. The runtime then makes an *execution plan* from it, which contains what the database receives: the SQL text and the encoded parameters.[^POS-39097] On [Queries](../queries.md), *plan* means the first of the two.

[^POS-84070]: **POS-84070.** What builds a query must produce a query plan, which says what the query means and has no SQL text. *Scope:* Every query on SQL databases. In raw SQL, the text is there from the start.
[^POS-88755]: **POS-88755.** A plan must name the contract for which it was built, by its hash. *Scope:* Every plan on every database, whatever builds it. *Explained in:* [Data contract](../data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Queries](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand)
[^POS-39097]: **POS-39097.** The runtime must make an execution plan from the query plan, with what the database receives. *Scope:* Every query. On SQL databases, this is the SQL text and the encoded parameters. *Explained in:* [Glossary](../../glossary.md#plan)

Because the two plans are separate, what builds a query doesn't have to know how a database wants its SQL.[^POS-35685] And a middleware can still change the meaning, for example add a condition, before there is any text.[^POS-92282] Raw SQL is the exception, because its text is there from the start ([Runtime and middleware](../runtime-and-middleware.md)).[^POS-92282][^POS-84070]

[^POS-35685]: **POS-35685.** The ORM client and the query builder must not decide for themselves how a certain database is to be treated. *Scope:* Every query on every database. What builds a query doesn't have to know how a database wants its SQL. *Explained in:* [Databases](../databases.md#differences-between-databases-belong-in-the-target-or-the-family), [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it)
[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Scope:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Explained in:* [Glossary](../../glossary.md#interceptor), [Principles](../../principles.md#high-level-abstractions-must-have-escape-hatches), [Queries: For a single query, you can use the builder or SQL instead](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Queries: Every query passes your middleware, however you write it](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Writing a middleware](../runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)

## A SQL query's syntax tree contains its whole meaning

Everything that a SQL query means is in the syntax tree, also how each parameter is encoded and each column of the result is read.[^POS-81924] No list stands beside the tree with the tables, columns or types of the query.[^POS-81924] Otherwise a middleware that renames a column in the tree would have to correct each list as well, and a forgotten one would give wrong values. As it is, a change of the tree is complete by itself ([ADR 205](../../../architecture%20docs/adrs/ADR%20205%20-%20Execution%20metadata%20lives%20on%20AST.md)).

[^POS-81924]: **POS-81924.** The syntax tree must be the only place in a plan that says what a query means, how each parameter is encoded and how each column of the result is read. *Scope:* Every query plan on SQL databases. No list of tables, columns or types stands beside the tree.

Raw SQL has a tree, too, with a single node for the text, its parameters and the declared result.[^POS-37972] Neither the runtime nor a middleware ever has to parse SQL.[^POS-26979]

[^POS-37972]: **POS-37972.** Raw SQL must have a syntax tree, too, with a single node for its text, its parameters and the declared result. *Scope:* Every raw statement on SQL databases.
[^POS-26979]: **POS-26979.** Neither the runtime nor a middleware may ever have to parse SQL. *Scope:* Every plan on SQL databases, also one with raw SQL. What they need to know is in the syntax tree. Of SQL that was written as text, the tree has only the text, the parameters and the declared result, so it doesn't say, for example, which tables the text uses. A query of the query builder that is put into a raw statement keeps its own tree there.

**Relations are nodes of the tree.**[^POS-20523] The adapter needs to know that a subquery follows a relation, in order to write it safely.[^POS-20523] If the tree didn't say so, everything that builds queries would have to work this out for itself.

[^POS-20523]: **POS-20523.** The syntax tree must have nodes for relations, so that the adapter knows that a subquery follows a relation. *Scope:* Every query on SQL databases that follows a relation, whatever builds it.

**A function of an extension is a node as well.** The plan records which function is called with what.[^POS-98287] An extension registers its functions with a name, with types and with the way in which they become SQL.[^POS-30662] It can offer a function for certain types, or for every type with a certain *trait*, such as being text ([ADR 203](../../../architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md)).[^POS-50344] Where several functions have the same name, the type of the first argument decides which one is meant ([ADR 206](../../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md), [ADR 113](../../../architecture%20docs/adrs/ADR%20113%20-%20Extension%20function%20&%20operator%20registry.md)).[^POS-79717]

[^POS-98287]: **POS-98287.** The plan must record which function of an extension is called with what, so that middleware sees it without reading SQL. *Scope:* Every function that an extension brings for queries on SQL databases. It is a node of the syntax tree. *Explained in:* [Extensions](../extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [Queries](../queries.md#an-extension-can-add-query-functions-or-a-new-way-to-write-queries)
[^POS-30662]: **POS-30662.** An extension must register its functions with a name, with types and with the way in which they become SQL. *Scope:* Every function that an extension adds to queries on SQL databases.
[^POS-50344]: **POS-50344.** An extension may offer a function for certain types, or for every type with a certain trait, such as being text. *Scope:* Functions that extensions register for queries on SQL databases.
[^POS-79717]: **POS-79717.** Where several functions of extensions have the same name, the type of the first argument must decide which one is meant. *Scope:* Functions that extensions register for queries on SQL databases. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Publishing an extension](../extensions/publishing-an-extension.md#if-a-later-release-uses-the-same-name-queries-normally-call-yours)

## You choose a table's PostgreSQL schema when you write the query

A plan carries the schema that you have chosen for a table to the end: `db.sql.public.users` becomes `"public"."users"` in the SQL.[^POS-88984] Nothing looks the name up a second time.[^POS-88984] A database can have a table `users` in two schemas, and a second place could choose the other one.

[^POS-88984]: **POS-88984.** A plan must carry the schema that the author has chosen for a table to the end, and nothing may look the name up a second time. *Scope:* Every table in a query on a SQL database that has schemas.

On PostgreSQL, a query always names the schema, even if the contract has only one.[^POS-66817] Whether it has to depends on the database, and never on the contract.[^POS-17899] On a database with a single namespace, such as SQLite, it is left out: `db.sql.users` ([ADR 238](../../../architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)).[^POS-17899]

[^POS-66817]: **POS-66817.** On PostgreSQL, a query must always name the schema of a table, even if the contract has only one. *Scope:* Every query in the ORM client and the query builder on PostgreSQL, such as `db.sql.public.users`. *Explained in:* [Principles](../../principles.md#what-you-learn-on-one-database-must-carry-over-to-another), [Databases](../databases.md#databases)
[^POS-17899]: **POS-17899.** Whether a query has to name the schema must depend on the database, and never on the contract. *Scope:* Every database. On one with a single namespace, such as SQLite or MongoDB, the schema is left out, as in `db.sql.users` on SQLite.

## SQL and MongoDB each have their own kind of plan

What a query consists of is up to the *family*, the part of Prisma ORM for databases with the same data model and query language, such as SQL: a tree for SQL, a command for MongoDB.[^POS-81218] Prisma ORM as a whole knows only what all plans have in common, such as the contract and the database for which they were planned.[^POS-88755][^POS-48914][^POS-81218] If there were one form for all, it would have the fields of SQL, only because SQL came first, and MongoDB would have to fill them somehow.

[^POS-81218]: **POS-81218.** What a query consists of must be up to the family, and Prisma ORM as a whole may know only what all plans have in common. *Scope:* Every plan. The content is a syntax tree for SQL and a command for MongoDB. What all have in common is, for example, the contract and the database for which they were built.
[^POS-48914]: **POS-48914.** A plan must name the database for which it was built. *Scope:* Every plan on every database, whatever builds it.

## A package can add its own way to write queries

A package may add a way to write queries in any form, if it keeps to these rules:[^POS-71491]

- **Its plans name the contract and the database** for which they were planned, and never change.[^POS-88755][^POS-48914][^POS-90397]
- **What builds the plans doesn't run them,** and manages no migrations.[^POS-99491][^POS-34264][^POS-81430] So it can be tested without a database. A package can still offer a call that does both, as the ORM client does. The ORM client then stands above the part that builds plans: it has a plan built, and gives it to the runtime like anybody else.[^POS-34264]
- **It leaves the SQL to the adapter,** and goes by the capabilities in the contract where databases differ.[^POS-25954][^POS-72939] With the same contract and the same version of the adapter, the same query always gives the same SQL.[^POS-33500]
- **It says what it knows about the result,** as types of the rows.[^POS-47373] Where it knows less, it doesn't claim more.[^POS-47373]
- **It uses no private parts of the runtime.**[^POS-87096]
- **It is given the contract as a value,** and its documentation says which capabilities and which versions it needs.[^POS-18364][^POS-80375]

[^POS-90397]: **POS-90397.** A plan must never change once it is built. *Scope:* Every plan on every database, also in a runtime that somebody else has written. Whoever wants another query makes a new plan. *Explained in:* [Glossary](../../glossary.md#plan), [Principles](../../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Queries](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand)
[^POS-99491]: **POS-99491.** Building a plan must send nothing to the database. *Scope:* Every plan on every database, whatever builds it. A test can look at a plan without a database. *Explained in:* [Queries](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand)
[^POS-34264]: **POS-34264.** What builds plans must not run them. *Scope:* The query builder, raw SQL and every way to write queries that a package adds. The ORM client has a plan built and then gives it to the runtime. *Explained in:* [Packages and layering](../packages-and-layering.md#in-a-family-each-layer-imports-only-from-the-layers-before-it)
[^POS-81430]: **POS-81430.** What builds plans must manage no migrations. *Scope:* The ORM client, the query builder, raw SQL and every way to write queries that a package adds.
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Scope:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Explained in:* [Glossary](../../glossary.md#adapter), [Principles](../../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases](../databases.md), [Databases: A target consists of a descriptor, an adapter and a driver](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand)
[^POS-72939]: **POS-72939.** What builds a query must go by the capabilities that the contract lists, and never by the name of the database. *Scope:* The ORM client, the query builder and every way to write queries that a package adds, wherever databases differ. *Explained in:* [Principles](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Packages and layering: The framework and the families define interfaces, and targets implement them](../packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them), [Packages and layering: The commands and the client never import each other's code](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-33500]: **POS-33500.** With the same contract and the same version of the adapter, the same query must always give the same statement. *Scope:* Every query on every database, also from a way to write queries that a package adds. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Adding a database](../databases/adding-a-database.md#the-adapter-always-writes-the-same-statement-for-the-same-plan)
[^POS-47373]: **POS-47373.** A way to write queries that a package adds must say what it knows about the result, as types of the rows, and claim no more than it knows. *Scope:* Every package that adds a way to write queries.
[^POS-87096]: **POS-87096.** A way to write queries that a package adds must use no private parts of the runtime. *Scope:* Every package that adds a way to write queries.
[^POS-18364]: **POS-18364.** A way to write queries that a package adds must be given the contract as a value. *Scope:* Every package that adds a way to write queries.
[^POS-80375]: **POS-80375.** The documentation of a package that adds a way to write queries must say which capabilities and which versions it needs. *Scope:* Every package that adds a way to write queries.

Its queries then pass the same checks and the same middleware as all others, and nothing else has to know about it.[^POS-11784][^POS-91269][^POS-99678] Even a hash of a statement, which can serve as the key of a cached result, doesn't show in which way the query was written: it is computed from the contract, the text and the parameters ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md), [ADR 017](../../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)).[^POS-38878]

[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Explained in:* [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Purpose](../../purpose.md#project-intent), [Data contract](../data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it)
[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Explained in:* [Glossary](../../glossary.md#raw-sql), [Principles](../../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Queries](../queries.md#every-query-passes-your-middleware-however-you-write-it)
[^POS-99678]: **POS-99678.** Nothing else in Prisma ORM may have to know that a package has added a way to write queries. *Scope:* Every way to write queries that a package adds.
[^POS-38878]: **POS-38878.** The hash of a statement must be computed from the contract's storage hash, the text and the parameters, and not show in which way the query was written. *Scope:* The hash that can serve as the key of a cached result. On MongoDB, the command takes the place of the text and the parameters. SQL that differs only in spaces or in upper and lower case has another hash. *Explained in:* [Writing a middleware](../runtime-and-middleware/writing-middleware.md#a-middleware-keeps-its-state-in-the-activitys-context)

A package that runs several plans for one call can report them to middleware as one ([Extending the runtime](../runtime-and-middleware/extending.md)). The same page has the rules for somebody who writes another *runtime*, the part that runs plans.

## TypedSQL, a design so far, would turn `.sql` files into plans

TypedSQL is a design, and not a part of Prisma ORM.[^POS-97943] It is meant for teams that would rather review files in SQL than long chains of TypeScript. If it comes, it is a command-line tool of its own.[^POS-97943] It would read `.sql` files, check the types of the parameters and of the result against a database or the contract, and write a small function for each file.[^POS-15347][^POS-65840] Calling this function would return a plan.[^POS-15347]

[^POS-97943]: **POS-97943.** TypedSQL, a tool that would turn `.sql` files into plans, must be a command-line tool of its own if it comes, and stay outside the core. *Scope:* TypedSQL, which is a design and not a part of Prisma ORM.
[^POS-15347]: **POS-15347.** TypedSQL must write a function for each `.sql` file, which returns a plan. *Scope:* TypedSQL, if it comes. The plan passes through the same runtime as any other.
[^POS-65840]: **POS-65840.** TypedSQL must check the types of the parameters and of the result against a database or the contract. *Scope:* TypedSQL, if it comes.

The SQL would stay exactly as it is in the file, and the plan would pass through the same runtime as any other.[^POS-15347][^POS-34893] The tool would generate no client that runs queries, so you wouldn't get back the step in which everything has to be generated anew.[^POS-47612] And it would stay outside the core, because the core would otherwise have to parse SQL ([ADR 019](../../../architecture%20docs/adrs/ADR%20019%20-%20TypedSQL%20as%20Separate%20CLI.md)).[^POS-47896][^POS-97943]

[^POS-34893]: **POS-34893.** TypedSQL must leave the SQL exactly as it is in the file. *Scope:* TypedSQL, if it comes.
[^POS-47612]: **POS-47612.** TypedSQL must generate no client that runs queries. *Scope:* TypedSQL, if it comes.
[^POS-47896]: **POS-47896.** Prisma ORM must not parse the text of raw SQL. *Scope:* Every raw statement on SQL databases. What Prisma ORM knows about its result is what the author has declared. *Explained in:* [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Principles: High-level abstractions must have escape hatches](../../principles.md#high-level-abstractions-must-have-escape-hatches), [Data contract](../data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql)

Any tool that generates such functions may write a file beside them that says where each one comes from, which contract it needs, and which parameters and results it has.[^POS-24423] Only other tools read this file, for example to show in CI that a query has changed.[^POS-91609] The runtime never does ([ADR 034](../../../architecture%20docs/adrs/ADR%20034%20-%20Raw%20Plan%20factory%20manifest.md)).[^POS-91609]

[^POS-24423]: **POS-24423.** A tool that generates functions which return plans may write a file beside them that says where each one comes from, which contract it needs, and which parameters and results it has. *Scope:* Every such tool, for example TypedSQL.
[^POS-91609]: **POS-91609.** The runtime must never read the file that describes generated functions. *Scope:* Every tool that generates functions which return plans. Only other tools read the file, for example in CI.
