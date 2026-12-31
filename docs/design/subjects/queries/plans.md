---
type: Subject Page
title: "Plans, and new ways to write a query"
description: "What a plan consists of, how functions and names get into it, and what a package has to keep to that adds its own way to write queries, or its own runtime. For example: what builds a plan leaves the SQL text to the adapter. For authors of extensions. How a plan is run belongs to \"Runtime and middleware\"."
x-presents: [POS-25954]
x-belongs-to: /design/subjects/queries.md
---

# Plans, and new ways to write a query

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Queries](../queries.md). <!-- recall -->

The ORM client, the query builder and raw SQL have one thing in common: they produce plans. A package can add another way to write queries by doing the same.[^POS-71491] This page explains what is in a plan and why, and what such a package has to keep to. The code and older documents call a way to write queries a *lane*.

[^POS-71491]: **POS-71491.** A package may add its own way to write queries, in any form, if it produces plans that keep to the same rules as all others. *Applies to:* Every package that adds one. The rules are on "Plans, and new ways to write a query". *Why:* [Queries](../queries.md#an-extension-can-add-functions-and-even-a-new-way-to-write-queries)

## A query plan says what a query means, and an execution plan has the SQL text

[Queries](../queries.md) speaks only of the plan. Inside Prisma ORM, there are two. What builds a query produces a *query plan*, the value that `build()` returns.[^POS-84070] It says what the query means, and which contract it was built for.[^POS-88755][^POS-84070] For SQL, the meaning is a *syntax tree*: a value with a node for the `SELECT`, one for each condition, and so on. The runtime then makes an *execution plan* from it, which contains what the database receives: the SQL text and the encoded parameters.[^POS-39097]

[^POS-84070]: **POS-84070.** What builds a query must produce a query plan, which says what the query means and has no SQL text. *Applies to:* Every query on SQL databases. In raw SQL, the text is there from the start.
[^POS-88755]: **POS-88755.** A plan must name the contract for which it was built, by its hash. *Applies to:* Every plan on every database, whatever builds it. *Why:* [Data contract](../data-contract.md#hashes-identify-a-contract-and-db-verify-compares-the-databases-schema-with-it), [Queries](../queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs)
[^POS-39097]: **POS-39097.** The runtime must make an execution plan from the query plan, with what the database receives. *Applies to:* Every query. On SQL databases, this is the SQL text and the encoded parameters.

Because they are separate, what builds a query doesn't have to know how a database wants its SQL.[^POS-35685] And a middleware can still change the meaning, for example add a condition, before there is any text.[^POS-92282] Raw SQL is the exception, because its text is there from the start ([Runtime and middleware](../runtime-and-middleware.md)).[^POS-92282][^POS-84070]

[^POS-35685]: **POS-35685.** The ORM client and the query builder must not decide for themselves how a certain database is to be treated. *Applies to:* Every query on every database. What builds a query doesn't have to know how a database wants its SQL. *Why:* [Target descriptor, adapter and driver in detail](../databases/parts.md#not-every-difference-between-databases-gets-an-adapter-method), [Queries](../queries.md#every-plan-passes-the-same-check-and-the-same-middleware)
[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Applies to:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Why:* [Queries](../queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Runtime and middleware: The runtime takes each plan through the same steps, and sends at most one statement for it](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it), [Runtime and middleware: The same code runs the queries for every database, so one middleware can serve them all](../runtime-and-middleware.md#the-same-code-runs-the-queries-for-every-database-so-one-middleware-can-serve-them-all), [Writing a middleware](../runtime-and-middleware/writing-middleware.md#a-middleware-has-three-hooks-that-observe-every-activity-and-others-that-change-a-statement-or-answer-it)

## The syntax tree is the only place that says what a SQL query means

It also says how each parameter is encoded and each column of the result is read.[^POS-81924] No list stands beside the tree with the tables, columns or types of the query.[^POS-81924] Otherwise a middleware that renames a column in the tree would have to correct each list as well, and a forgotten one would give wrong values. As it is, a change of the tree is complete by itself ([ADR 205](../../../architecture%20docs/adrs/ADR%20205%20-%20Execution%20metadata%20lives%20on%20AST.md)).

[^POS-81924]: **POS-81924.** The syntax tree must be the only place in a plan that says what a query means, how each parameter is encoded and how each column of the result is read. *Applies to:* Every query plan on SQL databases. No list of tables, columns or types stands beside the tree.

Raw SQL has a tree, too, with a single node for the text, its parameters and the declared result.[^POS-37972] Neither the runtime nor a middleware ever has to parse SQL.[^POS-26979]

[^POS-37972]: **POS-37972.** Raw SQL must have a syntax tree, too, with a single node for its text, its parameters and the declared result. *Applies to:* Every raw statement on SQL databases.
[^POS-26979]: **POS-26979.** Neither the runtime nor a middleware may ever have to parse SQL. *Applies to:* Every plan on SQL databases, also one with raw SQL. What they need to know is in the syntax tree. Of SQL that was written as text, the tree has only the text, the parameters and the declared result, so it doesn't say, for example, which tables the text uses. A query of the query builder that is put into a raw statement keeps its own tree there. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)

**Relations are nodes of the tree.**[^POS-20523] The adapter needs to know that a subquery follows a relation, in order to write it safely.[^POS-20523] If the tree didn't say so, everything that builds queries would have to work this out for itself.

[^POS-20523]: **POS-20523.** The syntax tree must have nodes for relations, so that the adapter knows that a subquery follows a relation. *Applies to:* Every query on SQL databases that follows a relation, whatever builds it.

**A function of an extension is a node as well.** The plan records which function is called with what.[^POS-98287] An extension registers its functions with a name, with types and with the way in which they become SQL.[^POS-30662] It can offer a function for certain types, or for every type with a certain *trait*, such as being text ([ADR 203](../../../architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md)).[^POS-50344] Where several functions have the same name, the type of the first argument decides which one is meant ([ADR 206](../../../architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md), [ADR 113](../../../architecture%20docs/adrs/ADR%20113%20-%20Extension%20function%20&%20operator%20registry.md)).[^POS-79717]

[^POS-98287]: **POS-98287.** The plan must record which function of an extension is called with what, so that middleware sees it without reading SQL. *Applies to:* Every function that an extension brings for queries on SQL databases. It is a node of the syntax tree. *Why:* [Extensions](../extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client), [Queries](../queries.md#an-extension-can-add-functions-and-even-a-new-way-to-write-queries)
[^POS-30662]: **POS-30662.** An extension must register its functions with a name, with types and with the way in which they become SQL. *Applies to:* Every function that an extension adds to queries on SQL databases.
[^POS-50344]: **POS-50344.** An extension may offer a function for certain types, or for every type with a certain trait, such as being text. *Applies to:* Functions that extensions register for queries on SQL databases.
[^POS-79717]: **POS-79717.** Where several functions of extensions have the same name, the type of the first argument must decide which one is meant. *Applies to:* Functions that extensions register for queries on SQL databases. *Why:* [Extensions](../extensions.md#an-extension-cant-replace-an-existing-type-or-function)

## The schema of a table is chosen when the query is written, and never looked up again

A database can have a table `users` in two schemas. In `db.sql.public.users`, the author has chosen one, and the plan carries the schema with the table to the end.[^POS-88984] The SQL then says `"public"."users"`. Nothing looks the name up a second time, because a second place could choose the other table.[^POS-88984]

[^POS-88984]: **POS-88984.** A plan must carry the schema that the author has chosen for a table to the end, and nothing may look the name up a second time. *Applies to:* Every table in a query on a SQL database that has schemas.

On PostgreSQL, a query always names the schema, even if the contract has only one.[^POS-66817] Whether it has to depends on the database, and never on the contract.[^POS-17899] On a database with a single namespace, such as SQLite, it is left out: `db.sql.users` ([ADR 238](../../../architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)).[^POS-17899]

[^POS-66817]: **POS-66817.** On PostgreSQL, a query must always name the schema of a table, even if the contract has only one. *Applies to:* Every query in the ORM client and the query builder on PostgreSQL, such as `db.sql.public.users`. *Why:* [Data contract](../data-contract.md#two-models-can-have-the-same-name-in-different-namespaces), [Databases](../databases.md#databases)
[^POS-17899]: **POS-17899.** Whether a query has to name the schema must depend on the database, and never on the contract. *Applies to:* Every database. On one with a single namespace, such as SQLite or MongoDB, the schema is left out, as in `db.sql.users` on SQLite. *Why:* [Data contract](../data-contract.md#two-models-can-have-the-same-name-in-different-namespaces)

## SQL and MongoDB each have their own kind of plan

Prisma ORM as a whole knows only what all plans have in common, such as the contract and the database they were built for.[^POS-88755][^POS-48914][^POS-81218] What a query consists of is up to the *family*, which is what several databases have in common, such as SQL: a tree for SQL, a command for MongoDB.[^POS-81218] If there were one form for all, it would have the fields of SQL, only because SQL came first, and MongoDB would have to fill them somehow.

[^POS-48914]: **POS-48914.** A plan must name the database for which it was built. *Applies to:* Every plan on every database, whatever builds it.
[^POS-81218]: **POS-81218.** What a query consists of must be up to the family, and Prisma ORM as a whole may know only what all plans have in common. *Applies to:* Every plan. The content is a syntax tree for SQL and a command for MongoDB. What all have in common is, for example, the contract and the database for which they were built.

## A new way to write queries is free in its form, but its plans follow the rules of all plans

These are the rules:

- **Its plans name the contract and the database** for which they were built, and never change.[^POS-88755][^POS-48914][^POS-90397]
- **What builds the plans doesn't run them,** and manages no migrations.[^POS-99491][^POS-34264][^POS-81430] So it can be tested without a database. The ORM client keeps to this, too: it is a layer above, which has a plan built and then gives it to the runtime.[^POS-34264]
- **It leaves the SQL to the adapter,** and goes by the capabilities in the contract where databases differ.[^POS-25954][^POS-72939] With the same version of the adapter, the same query always gives the same SQL.[^POS-33500]
- **It says what it knows about the result,** as types of the rows.[^POS-47373] Where it knows less, it doesn't claim more.[^POS-47373]
- **It uses no private parts of the runtime.**[^POS-87096]
- **It is given the contract as a value,** and its documentation says which capabilities and which versions it needs.[^POS-18364][^POS-80375]

[^POS-90397]: **POS-90397.** A plan must never change once it is built. *Applies to:* Every plan on every database, also in a runtime that somebody else has written. Whoever wants another query makes a new plan. *Why:* [Queries](../queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)
[^POS-99491]: **POS-99491.** Building a plan must send nothing to the database. *Applies to:* Every plan on every database, whatever builds it. A test can look at a plan without a database. *Why:* [Queries](../queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs)
[^POS-34264]: **POS-34264.** What builds plans must not run them. *Applies to:* The query builder, raw SQL and every way to write queries that a package adds. The ORM client has a plan built and then gives it to the runtime. *Why:* [Packages and layering](../packages-and-layering.md#the-framework-and-each-family-have-layers-and-imports-lead-only-inwards)
[^POS-81430]: **POS-81430.** What builds plans must manage no migrations. *Applies to:* The ORM client, the query builder, raw SQL and every way to write queries that a package adds.
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Applies to:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Why:* [Command line](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves), [Databases](../databases.md), [Databases: A database target consists of a target descriptor, an adapter and a driver](../databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](../queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [The ORM client](orm-client.md#the-orm-client), [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-72939]: **POS-72939.** What builds a query must go by the capabilities that the contract lists, and never by the name of the database. *Applies to:* The ORM client, the query builder and every way to write queries that a package adds, wherever databases differ. *Why:* [Databases](../databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [Packages and layering](../packages-and-layering.md#the-control-plane-and-the-execution-plane-never-import-from-each-other), [Queries](../queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-33500]: **POS-33500.** With the same contract and the same version of the adapter, the same query must always give the same statement. *Applies to:* Every query on every database, also from a way to write queries that a package adds. *Why:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Target descriptor, adapter and driver in detail](../databases/parts.md#the-adapter-always-writes-the-same-statement-for-the-same-plan-and-contract)
[^POS-47373]: **POS-47373.** A way to write queries that a package adds must say what it knows about the result, as types of the rows, and claim no more than it knows. *Applies to:* Every package that adds a way to write queries.
[^POS-87096]: **POS-87096.** A way to write queries that a package adds must use no private parts of the runtime. *Applies to:* Every package that adds a way to write queries.
[^POS-18364]: **POS-18364.** A way to write queries that a package adds must be given the contract as a value. *Applies to:* Every package that adds a way to write queries.
[^POS-80375]: **POS-80375.** The documentation of a package that adds a way to write queries must say which capabilities and which versions it needs. *Applies to:* Every package that adds a way to write queries.

Its queries then pass the same checks and the same middleware as all others, and nothing else has to know about it.[^POS-11784][^POS-91269][^POS-99678] Even a hash of a statement, which can serve as the key of a cached result, doesn't show in which way the query was written: it is computed from the contract, the text and the parameters ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md), [ADR 017](../../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)).[^POS-38878]

[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Applies to:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Why:* [Queries](../queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Applies to:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Why:* [Queries](../queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Runtime and middleware](../runtime-and-middleware.md#an-application-adds-middleware-for-what-the-runtime-doesnt-do-itself-such-as-logging-and-caching)
[^POS-99678]: **POS-99678.** Nothing else in Prisma ORM may have to know that a package has added a way to write queries. *Applies to:* Every way to write queries that a package adds.
[^POS-38878]: **POS-38878.** The hash of a statement must be computed from the contract's storage hash, the text and the parameters, and not show in which way the query was written. *Applies to:* The hash that can serve as the key of a cached result. On MongoDB, the command takes the place of the text and the parameters. SQL that differs only in spaces or in upper and lower case has another hash. *Why:* [Writing a middleware](../runtime-and-middleware/writing-middleware.md#each-activity-has-a-context-in-which-a-middleware-keeps-its-state)

Somebody can also write another *runtime*, the part that runs plans.[^POS-54252] Such a runtime has to check the hash of the contract in each plan, refuse a plan for another target, and leave plans unchanged.[^POS-11784][^POS-18454][^POS-90397] It has to run the lifecycle events and interceptors of the middleware, in the order in which the middleware is registered, and document when it calls middleware and what for ([ADR 017](../../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)).[^POS-48236][^POS-59186]

[^POS-54252]: **POS-54252.** Somebody else may write a runtime, the part that runs plans. *Applies to:* Every runtime that isn't Prisma ORM's own.
[^POS-18454]: **POS-18454.** A runtime that somebody else has written must refuse a plan that was built for another target than its own. *Applies to:* Every runtime that isn't Prisma ORM's own.
[^POS-48236]: **POS-48236.** A runtime that somebody else has written must run the lifecycle events and interceptors of the application's middleware, and call the middleware in the order in which it is registered. *Applies to:* Every runtime that isn't Prisma ORM's own. ADR 271 has the events and the interceptors.
[^POS-59186]: **POS-59186.** A runtime that somebody else has written must document when it calls middleware and what for. *Applies to:* Every runtime that isn't Prisma ORM's own.

## TypedSQL is the design of a tool that would turn `.sql` files into plans

Some teams would rather review files in SQL than long chains of TypeScript. TypedSQL is a design for them, and not a part of Prisma ORM.[^POS-97943] If it comes, it is a command-line tool of its own.[^POS-97943] It would read `.sql` files, check the types of the parameters and of the result against a database or the contract, and write a small function for each file.[^POS-15347][^POS-65840] Calling this function would return a plan.[^POS-15347]

[^POS-97943]: **POS-97943.** TypedSQL, a tool that would turn `.sql` files into plans, must be a command-line tool of its own if it comes, and stay outside the core. *Applies to:* TypedSQL, which is a design and not a part of Prisma ORM.
[^POS-15347]: **POS-15347.** TypedSQL must write a function for each `.sql` file, which returns a plan. *Applies to:* TypedSQL, if it comes. The plan passes through the same runtime as any other.
[^POS-65840]: **POS-65840.** TypedSQL must check the types of the parameters and of the result against a database or the contract. *Applies to:* TypedSQL, if it comes.

The SQL would stay exactly as it is in the file, and the plan would pass through the same runtime as any other.[^POS-15347][^POS-34893] The tool would generate no client that runs queries, so users wouldn't get back the step in which everything has to be generated anew.[^POS-47612] And it would stay outside the core, because the core would otherwise have to parse SQL ([ADR 019](../../../architecture%20docs/adrs/ADR%20019%20-%20TypedSQL%20as%20Separate%20CLI.md)).[^POS-47896][^POS-97943]

[^POS-34893]: **POS-34893.** TypedSQL must leave the SQL exactly as it is in the file. *Applies to:* TypedSQL, if it comes.
[^POS-47612]: **POS-47612.** TypedSQL must generate no client that runs queries. *Applies to:* TypedSQL, if it comes.
[^POS-47896]: **POS-47896.** Prisma ORM must not parse the text of raw SQL. *Applies to:* Every raw statement on SQL databases. What Prisma ORM knows about its result is what the author has declared. *Why:* [Queries: Raw SQL is for statements that are clearest in SQL, or that the builder can't express](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql-or-that-the-builder-cant-express), [Queries: Every plan passes the same check and the same middleware](../queries.md#every-plan-passes-the-same-check-and-the-same-middleware), [Runtime and middleware](../runtime-and-middleware.md#middleware-can-rewrite-a-query-change-its-parameters-answer-it-or-stop-it)

Any tool that generates such functions may write a file beside them that says where each one comes from, which contract it needs, and which parameters and results it has.[^POS-24423] Only other tools read this file, for example to show in CI that a query has changed.[^POS-91609] The runtime never does ([ADR 034](../../../architecture%20docs/adrs/ADR%20034%20-%20Raw%20Plan%20factory%20manifest.md)).[^POS-91609]

[^POS-24423]: **POS-24423.** A tool that generates functions which return plans may write a file beside them that says where each one comes from, which contract it needs, and which parameters and results it has. *Applies to:* Every such tool, for example TypedSQL.
[^POS-91609]: **POS-91609.** The runtime must never read the file that describes generated functions. *Applies to:* Every tool that generates functions which return plans. Only other tools read the file, for example in CI.
