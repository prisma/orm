---
type: Glossary
title: "Glossary"
description: "What each term of Prisma 8 means, and which name documents, commands, error messages and public APIs use for it: the contract, models, queries, the parts of a stack, capabilities, and how a database moves between contracts. It also has rules that belong to a subject, such as how a command names a contract."
x-belongs-to: "/README.md"
---

# Glossary

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

User-facing terminology for Prisma 8. This is the **source of truth** for how we name things in documentation, CLI output, error messages, and public APIs.[^POS-469301]

[^POS-469301]: **POS-469301.** Documents, the output of commands, error messages and public APIs must use the names of the glossary for the terms of Prisma ORM. *Scope:* Every text and every published name. Where a name in the code still differs, the glossary says so.

Types in the code have the names that the team uses when it speaks, even if two names then aren't symmetrical, such as `ApplicationDomain` and `Storage`.[^POS-143286]

[^POS-143286]: **POS-143286.** A type in the code must have the name that the team uses when it speaks, also if two names then aren't symmetrical. *Scope:* For example `ApplicationDomain` and `Storage`.

Where internal terminology currently diverges from the desired user-facing term, the divergence is noted with a refactoring status.

---

## Core Concepts

### Contract

A verifiable agreement between an application and its database.[^TRM-441832] Users author their contract in PSL (Prisma Schema Language) or TypeScript builders[^POS-11757] — describing models, fields, relations, how they map to storage, and the [capabilities](#capability) that the application requires[^POS-60726]. The system compiles this into `contract.json` + `contract.d.ts`[^POS-37312], which downstream tools (ORM, runtime, migrations) consume. The authored contract definition is the user's source of truth; `contract.json` is a derived build artifact in the same sense as `package-lock.json`.

[^TRM-441832]: **TRM-441832.** **Contract** A contract is an agreement between an application and its database that can be checked: it describes the models, how they are stored, and the capabilities that the application requires. *Explained in:* [Data contract](subjects/data-contract.md#data-contract)
[^POS-11757]: **POS-11757.** A team must be able to write its models in the Prisma Schema Language or in TypeScript. *Scope:* Every contract. *Explained in:* [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models), [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#prisma-schema-language)
[^POS-60726]: **POS-60726.** The contract must list the capabilities that the application requires. *Scope:* Every contract for a SQL database. *Explained in:* [Principles](principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](subjects/data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](subjects/databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](subjects/databases/capabilities.md#capabilities)
[^POS-37312]: **POS-37312.** `contract emit` must write the contract to `contract.json` and its types for TypeScript to `contract.d.ts`. *Scope:* Every contract. *Explained in:* [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models)

The application carries its contract and the database is signed with the contract's storage hash and profile hash[^POS-23355], making the agreement verifiable at both migration and runtime.

[^POS-23355]: **POS-23355.** When Prisma ORM signs a database, it must record the storage hash and the profile hash of the contract there. *Scope:* Every database that Prisma ORM signs. No signature records the execution hash. It is in a database only inside a contract that the contract store keeps, and nothing reads it there. *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)

### Schema

The structure of the database itself — tables, columns, indexes, constraints (SQL) or collections and indexes (MongoDB).[^TRM-425421] The schema lives in the database; the contract lives in source code. Prisma 8 manages the schema through migrations that bring the database in line with the contract.

[^TRM-425421]: **TRM-425421.** **Schema** The schema is the structure that a database actually has: its tables, columns, indexes and constraints, or its collections and indexes.

In other ORMs, "schema" often refers to the user-authored model definitions. In Prisma 8, that's the contract. "Schema" refers specifically to the database's actual structure.[^POS-16016]

[^POS-16016]: **POS-16016.** The word "schema" must mean what a live database actually has, and never a contract. *Scope:* Commands, messages and documentation. "The schema that a contract describes" is short for what a database gets from it. PostgreSQL's schemas are always called so. A *Prisma schema*, a text in the Prisma Schema Language, is always called so in full, and is a source of a contract.

### Contract source

The file or files in which a team writes its models, in the Prisma Schema Language or in TypeScript.[^POS-11757] [^TRM-795438] A project has a single one, which its config names.[^POS-43377] `contract emit` makes the contract from it.[^POS-37312] See [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models).

[^TRM-795438]: **TRM-795438.** **Contract source** A contract source is the file or files in which a team writes its models, in the Prisma Schema Language or in TypeScript.
[^POS-43377]: **POS-43377.** A project must have only one source for its contract, which the config names. *Scope:* Every project. The source can be several files. The other form can be generated from it, but only for reference. *Explained in:* [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models), [Emitting the contract](subjects/data-contract/emitting.md#a-contract-provider-reads-your-models-for-contract-emit)

### Contract Provider

The part of your config that tells Prisma 8 where your contract source lives and what format it's in.[^TRM-293719] Prisma 8 ships these built-in providers:

[^TRM-293719]: **TRM-293719.** **Contract provider** A contract provider is the part of the config that says where the source of the contract is and in which format it is written.

| Provider               | Description                              |
| ---------------------- | ---------------------------------------- |
| `prismaContract()`     | Reads the `.prisma` files that match a pattern and begin with `// use prisma-8`[^POS-99905] |
| `typescriptContract()` | Accepts a TypeScript-defined contract    |
| `prisma7Schema()`, on MongoDB `prisma6Schema()` | Reads the schema of a project on an earlier version of Prisma[^POS-92082] ([From a source to the files](subjects/data-contract/emitting.md#you-can-start-from-an-existing-database-or-an-earlier-prisma-schema)) |

[^POS-99905]: **POS-99905.** A file must belong to the contract only if it matches the pattern in the config and begins with the line `// use prisma-8`. *Scope:* Every Prisma schema, except the schema of an earlier Prisma version that is named as the source. `contract emit` and the editor ignore a matching file without this line and don't report it. *Explained in:* [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models), [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#a-prisma-schema-can-consist-of-several-files)
[^POS-92082]: **POS-92082.** A project that still runs Prisma 7 must be able to name its `schema.prisma` as the source of its contract for Prisma 8, as long as Prisma 7 is supported. *Scope:* Projects on PostgreSQL, for the transition only. On MongoDB, the same applies to the schema of a Prisma 6 project. When the project stops running Prisma 7, it converts its schema. *Explained in:* [Purpose](purpose.md#who-it-is-for), [Emitting the contract](subjects/data-contract/emitting.md#you-can-start-from-an-existing-database-or-an-earlier-prisma-schema)

Configured via the `contract:` property in `prisma.config.ts`.

### Extension

In the wide sense, every part of Prisma 8 that is built on its public interface: the support for each database, the ORM client and the query builders are extensions, too[^POS-36793] ([Purpose](purpose.md#what-this-project-is)). Usually, and everywhere below, the word has a narrower sense: a component that adds features to Prisma 8 — new data types, database-specific operations, or custom behavior.[^TRM-950640] It is usually installed from an npm package, and a team can also keep one in its own repository.[^POS-46930] For example, the pgvector extension adds vector search support. Extensions integrate across the full stack: they can extend the contract language, contribute types and operations, and provide runtime behavior. They declare no [capabilities](#capability).[^POS-58086]

[^POS-36793]: **POS-36793.** The support for each database, the query builders and the ORM client must be built on the same public interfaces that anybody can use for an extension. *Scope:* Prisma's own packages. *Explained in:* [Principles: An open framework: the core team must never be the bottleneck](principles.md#an-open-framework-the-core-team-must-never-be-the-bottleneck), [Principles: Stewards, not gatekeepers: we don't decide what others build on Prisma ORM](principles.md#stewards-not-gatekeepers-we-dont-decide-what-others-build-on-prisma-orm), [Purpose](purpose.md#what-this-project-is), [Extensions](subjects/extensions.md#extensions)
[^TRM-950640]: **TRM-950640.** **Extension** An extension is a component that adds features to Prisma ORM, such as data types, operations of a database or behaviour of its own; in the wide sense, it is every part that is built on the public interface of Prisma ORM, such as the support for a database. *Explained in:* [Extensions](subjects/extensions.md#extensions)
[^POS-46930]: **POS-46930.** A team may keep an extension in its own repository, without publishing it. *Scope:* Every extension. *Explained in:* [Extensions](subjects/extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Publishing an extension](subjects/extensions/publishing-an-extension.md#publishing-an-extension), [Writing an extension](subjects/extensions/writing-an-extension.md#an-extension-lists-what-it-adds-in-two-descriptors)
[^POS-58086]: **POS-58086.** Neither an adapter nor an extension may declare capabilities. *Scope:* Every adapter and every extension. What an extension brings is there as soon as the team has added it. *Explained in:* [Capabilities](subjects/databases/capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections), [Extensions](subjects/extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones)

Most packages hold one extension; `@prisma/orm-postgres-contrib` holds one for each trusted PostgreSQL contrib module it supports, under its own entrypoints.[^POS-55262] A Prisma extension does not declare the PostgreSQL extension its types need.[^POS-89367] The application declares it in its own contract, for example `extension citext {}`[^POS-42494], so the planner creates it in the schema the application chooses and `db sign` checks a database has it there.

[^POS-55262]: **POS-55262.** Prisma ORM's extensions for contrib modules that PostgreSQL marks as trusted must be published in `@prisma/orm-postgres-contrib`, with entry points for each. *Scope:* Modules that PostgreSQL ships itself. *Explained in:* [What a published package contains](subjects/packages-and-layering/published-packages.md#extensions-for-postgresqls-contrib-modules-share-two-packages)
[^POS-89367]: **POS-89367.** Prisma ORM must refuse a package whose contract declares a PostgreSQL extension, because only the application may declare one. *Scope:* Every extension of Prisma ORM for PostgreSQL. A database can have the PostgreSQL extension only once, and in which schema it belongs is a decision of the project. *Explained in:* [Extensions](subjects/extensions.md#contractjson-lists-an-extensions-types-and-indexes-as-data), [Writing an extension](subjects/extensions/writing-an-extension.md#an-extension-with-tables-has-its-own-contract-and-migrations)
[^POS-42494]: **POS-42494.** The author must declare in the contract each PostgreSQL extension that the database must have, such as `extension postgis {}`. *Scope:* PostgreSQL. A Prisma extension that brings types for it is added to the config, and doesn't declare it. *Explained in:* [Extensions](subjects/extensions.md#contractjson-lists-an-extensions-types-and-indexes-as-data)

Configured via the `extensions` array in `prisma.config.ts`;[^POS-16721] emitted into the contract under the top-level `extensions` key.[^POS-68459] Concept-level type names (`ExtensionPackRef`, `ControlExtensionDescriptor`) keep the "pack" vocabulary.

[^POS-16721]: **POS-16721.** The team must add an extension of Prisma ORM in `prisma.config.ts`, and not in the Prisma schema. *Scope:* Every extension of Prisma ORM except middleware, which is named only in the client's list `middleware`. The client needs most extensions in its own list, too. `extension postgis {}` in a Prisma schema declares an extension of PostgreSQL. *Explained in:* [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar), [Extensions](subjects/extensions.md#you-add-an-extension-in-the-config-and-in-the-client)
[^POS-68459]: **POS-68459.** The section `extensions` of `contract.json` must say which extensions the contract uses, and in which version. *Scope:* Every contract. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#contractjson-has-separate-sections-for-models-storage-and-capabilities)

### Library integration

A package that lets a library, such as Better Auth, store its data through the application's client. It is no [extension](#extension), because it adds nothing to Prisma ORM.[^TRM-923714] The library's tables are described by models in the application's contract.[^POS-15032] See [Library integrations](subjects/extensions/connecting-another-library.md).

[^TRM-923714]: **TRM-923714.** **Library integration** A library integration is a package that lets a library, such as Better Auth, store its data through the client of the application; it is no extension, because it adds nothing to Prisma ORM. *Explained in:* [Extensions](subjects/extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough)
[^POS-15032]: **POS-15032.** A library integration must bring no contract, no models and no migrations of its own: the tables of the library are described by models in the application's contract. *Scope:* Every library integration. The decision is to be looked at again for a library whose tables are the same in every application, and which the application never changes and never queries through its own client. *Explained in:* [Extensions](subjects/extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Library integrations: Library integrations](subjects/extensions/connecting-another-library.md#library-integrations), [Library integrations: The library's models are part of the application's contract](subjects/extensions/connecting-another-library.md#the-librarys-models-are-part-of-the-applications-contract)

### Client

The object with which an application runs its queries, usually called `db`. A function of the package for the database, such as `postgres()`, creates it from the contract. Older documents and the code also call a package that runs queries for the user a client, as in "client activity".[^TRM-925116] The *serverless client*, which `postgresServerless()` creates, holds no database connection itself[^POS-56561]: each request opens a connection with its `connect`[^TRM-676094], and that connection has everything a client has except `connect`.[^POS-90064] See [Creating and closing a client](subjects/runtime-and-middleware/client.md).

[^TRM-925116]: **TRM-925116.** **Client** A client is the object with which an application runs its queries, usually called `db`; older documents and the code also call a package that runs queries for the user a client.
[^POS-56561]: **POS-56561.** The serverless client must hold no database connection itself, and each request that sends a query must open its own. *Scope:* PostgreSQL, with `postgresServerless`, for platforms that run code for each request, such as Cloudflare Workers. *Explained in:* [Creating and closing a client](subjects/runtime-and-middleware/client.md#a-serverless-client-opens-a-connection-for-each-request)
[^TRM-676094]: **TRM-676094.** **Serverless client** The serverless client is the client that `postgresServerless()` creates, for platforms on which each request opens a database connection of its own.
[^POS-90064]: **POS-90064.** A connection of the serverless client must have everything that the client made by `postgres()` has, except `connect`. *Scope:* PostgreSQL. Code that was written for `db` of the one then also works with the other, if it sends every query in a transaction through `tx`, ends a loop over rows before the next query if `cursor` is set, and awaits every query before the connection is closed. A function for both types its parameter as `PostgresServerlessConnection<Contract>`, because `PostgresClient<Contract>` refuses a connection. *Explained in:* [Creating and closing a client](subjects/runtime-and-middleware/client.md#a-serverless-client-opens-a-connection-for-each-request)

### Dedicated connection

A connection that your code or an extension keeps for certain queries, such as those of one user, until their work is done.[^TRM-598056] Your code can take one from the runtime with `connection()`. The extension for Supabase takes one from the pool for each statement or transaction of a user, sets the role and the user on it[^POS-31955], and resets it before it gives it back.[^POS-56913] Settings on such a connection, for example a role, can decide which rows a query returns. So Prisma ORM's cache neither answers a query there nor keeps its result.[^POS-91226] See [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md).

[^TRM-598056]: **TRM-598056.** **Dedicated connection** A dedicated connection is one that the application or an extension keeps for certain queries, such as those of one user, until their work is done.
[^POS-31955]: **POS-31955.** The extension for Supabase must set the role and the claims on a connection before it runs a query there. *Scope:* Every query for a user, for visitors who haven't signed in, or for `service_role`. The separate client for Supabase's own tables, `db.asServiceRole().supabase`, sets none. *Explained in:* [The extension for Supabase](subjects/extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection)
[^POS-56913]: **POS-56913.** The extension must reset a connection before it goes back to the pool. *Scope:* The extension for Supabase, for every connection on which it has set a role. *Explained in:* [The extension for Supabase](subjects/extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection)
[^POS-91226]: **POS-91226.** The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results. *Scope:* Every read, also an annotated one. *Explained in:* [The extension for Supabase](subjects/extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#answers-from-middleware-can-be-wrong-in-transactions-or-on-dedicated-connections)

### Middleware

An object of hooks that the runtime calls while it runs queries[^TRM-732432]: lifecycle events, which observe every activity, and interceptors, with which it can change a statement, stop it, or answer it, or a whole call of the ORM client, in place of the database.[^POS-85076] Middleware can inspect statements, enforce limits, collect metrics, or block unsafe operations — without changing how queries are built. Example: the cache middleware, the only one that Prisma ORM brings.[^POS-45532]

[^TRM-732432]: **TRM-732432.** **Middleware** A middleware is an object of hooks that the runtime calls while it runs queries: lifecycle events, which observe, and interceptors, which can change, stop or answer something.
[^POS-85076]: **POS-85076.** A middleware must be able to observe a query, change it, stop it, or answer it in place of the database. *Scope:* Every query on every database, with two limits. The query itself can be changed only on SQL databases, and not where it is raw SQL. On MongoDB, values that are written directly into a query of the query builder or into a raw command can't be changed.
[^POS-45532]: **POS-45532.** The cache is the only middleware that Prisma ORM brings. *Scope:* Every other one is written by an application or an extension.

At the framework level, middleware is defined by the `RuntimeMiddleware` interface in `@internal/framework-components`. A middleware can be family-agnostic (runs in any runtime), scoped to a family (`familyId: 'sql'`), or scoped to a target, for which it names both (`familyId: 'sql'` and `targetId: 'postgres'`).[^POS-22207] Family-specific interfaces (`SqlMiddleware`, `MongoMiddleware`) narrow the plan and context types.

[^POS-22207]: **POS-22207.** A middleware may be written for all databases, for one family, or for a single database. *Scope:* Every middleware. One for a family names the family, one for a single database names the family and the database, and one for all databases names neither.

### Activity

One act the runtime's middleware observes: a statement sent to the database (`kind: 'statement'`), a transaction from `transaction()` to its `commit()` or `rollback()` (`kind: 'transaction'`), or an act that a package reports which runs queries for the user, such as a call of the ORM client on a SQL database[^TRM-794178] (`kind: 'orm-call'`; a kind that a package has defined always contains a hyphen)[^POS-96813]. An activity has an `id`, a `kind`, the `annotations` the user put on it, and may have a parent: a statement sent on an open transaction is that transaction's child, and what an ORM call does is beneath that call: its statements, or the transaction in which they run.[^POS-73758] A savepoint is a transaction beneath another activity, for which `ctx.inTransaction()` is true.[^POS-55806] Every hook of one activity receives the same context[^POS-29827], with `ctx.state(key)` for per-activity state.[^POS-88566] See ADR 271.

[^TRM-794178]: **TRM-794178.** **Activity** An activity is one act that the middleware of the runtime observes: a statement, a transaction, or an act that a package reports which runs queries for the user, such as a call of the ORM client.
[^POS-96813]: **POS-96813.** The kind of an activity that a package has defined must contain a hyphen, and one that the runtime has defined must not. *Scope:* Every activity. The kinds of the runtime are `statement` and `transaction` so far, and a later release can add others. A package that breaks this gets an error, from TypeScript and at run time. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#middleware-sees-which-transaction-or-call-a-statement-belongs-to)
[^POS-73758]: **POS-73758.** Middleware must see the activities as a tree, so that it can tell which statements belong to which transaction or call. *Scope:* Every activity. A statement in a transaction lies beneath it, and one that a call of the ORM client sends lies beneath the call. The ORM client reports its calls on SQL databases only, and on MongoDB, each statement stands alone. *Explained in:* [Writing a middleware: Middleware sees which transaction or call a statement belongs to](subjects/runtime-and-middleware/writing-middleware.md#middleware-sees-which-transaction-or-call-a-statement-belongs-to), [Writing a middleware: A middleware keeps its state in the activity's context](subjects/runtime-and-middleware/writing-middleware.md#a-middleware-keeps-its-state-in-the-activitys-context)
[^POS-55806]: **POS-55806.** A savepoint must appear to middleware as a transaction beneath another activity, for which `ctx.inTransaction()` is true. *Scope:* SQL databases, also for the savepoint of a write of the ORM client. The statements that open and end it don't appear. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#a-middleware-keeps-its-state-in-the-activitys-context)
[^POS-29827]: **POS-29827.** All hooks of an activity must get the same context. *Scope:* Every activity on every database. The exception is `beforeCompile` when it runs outside of an activity: when a statement is prepared, and when the hash of a call of the ORM client is computed. It then gets a context of its own, and what it keeps in `ctx.state` isn't there in the later hooks. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#a-middleware-keeps-its-state-in-the-activitys-context)
[^POS-88566]: **POS-88566.** The state that a middleware keeps with `ctx.state(key)` must belong to one activity alone, and be dropped when the activity is finalized. *Scope:* Every activity on every database, so that two runs of the same plan at the same time can't mix up their data. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#a-middleware-keeps-its-state-in-the-activitys-context)

### Lifecycle event

One of the three hooks every activity has: `activityStarted` when the act begins, `activityEnded` when it ends (`succeeded`, `failed` or `stopped`), and `activityFinalized` when its effects are final.[^TRM-370009] Lifecycle events observe: they cannot replace an activity's result.[^POS-59816] An error thrown from `activityStarted` fails the activity.[^POS-792352] One thrown from `activityEnded` reaches the caller if the activity has succeeded[^POS-39195], or if the application has stopped reading its rows.[^POS-34350] It is only logged if the activity has failed, or if it is a transaction that was rolled back because its function has thrown.[^POS-33190] One thrown from `activityFinalized` is always only logged.[^POS-97150]

[^TRM-370009]: **TRM-370009.** **Lifecycle event** A lifecycle event is one of the three hooks that every activity has: `activityStarted`, when the act begins, `activityEnded`, when it ends, and `activityFinalized`, when its effects are final.
[^POS-59816]: **POS-59816.** The lifecycle events must not be able to replace a result. *Scope:* Every activity. A middleware supplies a result with the hooks under `intercept`. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)
[^POS-792352]: **POS-792352.** If a middleware throws in `activityStarted`, the activity must fail. *Scope:* Every activity on every database: a statement, a transaction, and a call of the ORM client on SQL databases. Of a statement, nothing is then sent (POS-41385).
[^POS-39195]: **POS-39195.** If a middleware throws in `activityEnded` of an activity that has succeeded, the caller must get the error, and what the database has done stays as it is. *Scope:* Every activity, except a transaction or savepoint that was started with a function and rolled back: there, the hook's error is only logged, and the caller gets the original error. If somebody calls `rollback()` by hand, this call fails with the hook's error. Outside of a transaction, a write is stored all the same and is finalized as committed. Within one, the error makes the function throw, unless somebody catches it, and the transaction is then rolled back. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#an-error-in-a-hook-usually-reaches-the-caller)
[^POS-34350]: **POS-34350.** If a middleware throws in `activityEnded` of a statement whose reading the application has stopped, the caller must get the error. *Scope:* Every query on every database. If an error of the application has ended the loop, the caller gets this error instead. If closing the rows has failed, too, the statement has failed, and the error of the middleware is only logged. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#an-error-in-a-hook-usually-reaches-the-caller)
[^POS-33190]: **POS-33190.** If a middleware throws in `activityEnded` of an activity that has failed, or of a transaction that was rolled back because its function has thrown, its error must only be logged, and the caller must get the original error. *Scope:* Every activity on every database, and savepoints as well as transactions. If somebody calls `rollback()` by hand and it succeeds, there is no original error, and the call fails with the hook's error. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#an-error-in-a-hook-usually-reaches-the-caller)
[^POS-97150]: **POS-97150.** If a middleware throws in `activityFinalized`, its error must only be logged. *Scope:* Every activity on every database, because a caller who got an error now might repeat a write that is already stored. *Explained in:* [Creating and closing a client](subjects/runtime-and-middleware/client.md#the-client-logs-to-the-console-by-default), [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md), [Writing a middleware: An error in a hook usually reaches the caller](subjects/runtime-and-middleware/writing-middleware.md#an-error-in-a-hook-usually-reaches-the-caller)

### Interceptor

A hook that can change or stop a statement while the runtime runs it[^TRM-356904]: `beforeCompile` (SQL only) rewrites the query tree[^POS-92282], `beforeEncode` can block the statement or change its parameter values[^POS-11009], `intercept.onQuery` and `intercept.onExecute` can supply its result instead of running it[^POS-35400], and `onRow` sees each row the driver returns.[^POS-93570] `intercept.onActivity` can supply the result of a whole activity of a package, such as a call of the ORM client.[^POS-52851] A transaction has no interceptor.[^POS-85427]

[^TRM-356904]: **TRM-356904.** **Interceptor** An interceptor is a hook with which a middleware can change, stop or answer a statement while the runtime runs it, or answer a whole activity of a package.
[^POS-92282]: **POS-92282.** Middleware must be able to rewrite a query before its SQL text is written. *Scope:* Queries on SQL databases, except SQL that the user has written as text, because Prisma ORM doesn't parse it. *Explained in:* [Principles](principles.md#high-level-abstractions-must-have-escape-hatches), [Queries: For a single query, you can use the builder or SQL instead](subjects/queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Queries: Every query passes your middleware, however you write it](subjects/queries.md#every-query-passes-your-middleware-however-you-write-it), [Plans, and new ways to write a query](subjects/queries/plans.md#the-runtime-turns-a-query-plan-into-an-execution-plan), [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)
[^POS-11009]: **POS-11009.** Middleware must get the parameters before codecs convert them, and all those of a statement together, and be able to change their values. *Scope:* Every statement on SQL databases and on MongoDB, with the hook `beforeEncode`. On MongoDB, values that are written directly into a query of the query builder or into a raw command are no parameters, so middleware doesn't get them there. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)
[^POS-35400]: **POS-35400.** A middleware must be able to answer a statement before it is sent, with the rows or with the number of changed rows. *Scope:* Every statement on every database, with `intercept.onQuery` and `intercept.onExecute`. The driver then sends nothing. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)
[^POS-93570]: **POS-93570.** Middleware must see each row that comes from the database, and none that a middleware has supplied. *Scope:* Every query that is run for its rows, on every database. The hook is `onRow`. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)
[^POS-52851]: **POS-52851.** A middleware must be able to answer a whole call of the ORM client, and the client must then send no statement for it. *Scope:* The ORM client on SQL databases, with the hook `intercept.onActivity`. On MongoDB, a middleware answers a single statement. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)
[^POS-85427]: **POS-85427.** A middleware can't answer a transaction. *Scope:* Every transaction, because its statements would then run outside of any transaction. A middleware can refuse one by throwing an error when it starts. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement)

### Finalized

An activity is finalized when its effects are final[^TRM-368871], and `activityFinalized` reports the outcome: `committed`, `rolled-back`, or `unknown` when the runtime cannot tell whether the writes landed.[^POS-58291] A statement with no enclosing transaction is finalized right after it ends;[^POS-27225] one inside a transaction is finalized when the transaction ends, with its outcome, or when a savepoint around it is rolled back, as `rolled-back`.[^POS-72684] A statement whose rows are still being read at that moment is finalized when the reading ends.[^POS-36340]

[^TRM-368871]: **TRM-368871.** **Finalized** An activity is finalized when its effects are final, with one of the outcomes committed, rolled back or unknown.
[^POS-58291]: **POS-58291.** When an activity is finalized, middleware must be told one of three outcomes: committed, rolled back, or unknown. *Scope:* Every activity on every database. The outcome is unknown if the runtime can't tell whether the changes were kept. *Explained in:* [Writing a middleware: Some hooks observe, and others change or answer a statement](subjects/runtime-and-middleware/writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement), [Writing a middleware: `activityFinalized` reports whether the changes were committed](subjects/runtime-and-middleware/writing-middleware.md#activityfinalized-reports-whether-the-changes-were-committed)
[^POS-27225]: **POS-27225.** An activity outside of a transaction must be finalized right after it has ended. *Scope:* Statements, calls of the ORM client and other activities of packages. On MongoDB, this is so for every statement, because the client has no transactions there. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#activityfinalized-reports-whether-the-changes-were-committed)
[^POS-72684]: **POS-72684.** A statement in a transaction must be finalized when the transaction ends, or when a savepoint that contains it is rolled back. *Scope:* SQL databases. A statement whose rows are still being read at that moment is finalized when the reading ends.
[^POS-36340]: **POS-36340.** An activity that is still running when its transaction ends must be finalized when it ends itself, with the outcome of the transaction. *Scope:* SQL databases: a statement whose rows are still being read, also if the reading ends because the next read fails, and an activity that a package hasn't ended yet. *Explained in:* [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md#activityfinalized-reports-whether-the-changes-were-committed)

### Plan

What Prisma ORM writes down before it runs a query or changes the schema[^TRM-834483], and then carries out exactly so.[^PRI-145404] You, an agent or a tool can read it beforehand. A finished plan never changes.[^POS-90397]

[^TRM-834483]: **TRM-834483.** **Plan** A plan is what Prisma ORM writes down before it runs a query or changes the schema: the one statement of a query, or the operations that change a database.
[^PRI-145404]: **PRI-145404.** **Prisma ORM writes down what it will do, and does only that** Before Prisma ORM runs a query or changes the schema, it writes down exactly what it will do, and then does this and nothing else. *Explained in:* [Principles](principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that)
[^POS-90397]: **POS-90397.** A plan must never change once it is built. *Scope:* Every plan on every database, also in a runtime that somebody else has written. Whoever wants another query makes a new plan. *Explained in:* [Principles](principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Queries](subjects/queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand), [Plans, and new ways to write a query](subjects/queries/plans.md#a-package-can-add-its-own-way-to-write-queries)

- **For a query,** it describes exactly one statement.[^POS-90169] A call of the ORM client that needs several statements has a plan for each.[^POS-37071]
- **For a change to the schema,** it is usually a [migration](#migration-noun): files in your repository with the operations that change the database. `db update` makes a plan without writing a migration[^POS-40320], and runs it at once. It asks before a loss of data and before it removes row-level security[^POS-10944], unless the [policies](subjects/migrations/policies.md) of the database permit or forbid this. With `--dry-run`, it only shows the plan.

[^POS-90169]: **POS-90169.** A plan must describe exactly one statement. *Scope:* Every plan. On SQL databases, it is one SQL statement, and on MongoDB one command. *Explained in:* [Principles](principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Purpose](purpose.md#who-it-is-for), [Databases](subjects/databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries: Queries](subjects/queries.md#queries), [Queries: MongoDB has the same three ways to write a query](subjects/queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](subjects/queries/mongodb.md#queries-on-mongodb)
[^POS-37071]: **POS-37071.** Each statement that the ORM client sends must be a plan of its own, so that middleware sees every one. *Scope:* Every call of the ORM client, also one that takes several statements. *Explained in:* [Queries](subjects/queries.md#queries)
[^POS-40320]: **POS-40320.** `db update` must plan its changes from the live database, and neither walk the migration graph nor write a migration. *Scope:* The application's contract space, on every target. The contract space of an extension is excepted: `db update` changes it by the extension's migrations. *Explained in:* [Migrations](subjects/migrations.md#db-update-changes-a-database-without-a-migration)
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Explained in:* [ADR 307](../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

Where code or a document about queries says *plan*, it means the first of these, the compiled form of a query: the query payload, its parameters, and metadata. The code calls the plan of a change to the schema a `MigrationPlan`. Middleware operates on the plans of queries, not raw queries. Such a plan has two levels. The *query plan* is what a query surface builds.[^TRM-830908] The runtime lowers it into the *execution plan*, which is what the driver sends.[^TRM-919579] Each family has its own types for both: on SQL, `SqlQueryPlan` carries the query as a tree and `SqlExecutionPlan` the SQL text and its parameters.[^POS-39097] On MongoDB, `MongoQueryPlan` carries a typed command and `MongoExecutionPlan` the command in the form that is sent.

[^TRM-830908]: **TRM-830908.** **Query plan** A query plan is what a way to write queries builds: it says what the query means, before the runtime writes the statement.
[^TRM-919579]: **TRM-919579.** **Execution plan** An execution plan is what the runtime makes from a query plan and the driver sends: the statement in the form that the database receives.
[^POS-39097]: **POS-39097.** The runtime must make an execution plan from the query plan, with what the database receives. *Scope:* Every query. On SQL databases, this is the SQL text and the encoded parameters. *Explained in:* [Plans, and new ways to write a query](subjects/queries/plans.md#the-runtime-turns-a-query-plan-into-an-execution-plan)

### Adapter

The part of a [target](#target) that writes statements in the language of the database.[^TRM-350399] For SQL targets, it translates queries into the correct dialect.[^POS-25954] On MongoDB, it writes the command that the driver sends. An adapter provides no [capabilities](#capability)[^POS-58086]: the target says what each database version provides, and the driver what its connection provides.[^POS-74677]

[^TRM-350399]: **TRM-350399.** **Adapter** An adapter is the part of a target that writes statements in the language of the database.
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Scope:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Explained in:* [Principles](principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases](subjects/databases.md), [Databases: A target consists of a descriptor, an adapter and a driver](subjects/databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](subjects/databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](subjects/queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand), [Plans, and new ways to write a query](subjects/queries/plans.md), [Plans, and new ways to write a query: A package can add its own way to write queries](subjects/queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-74677]: **POS-74677.** The target must declare which capabilities a database has, and its driver which ones a connection has. *Scope:* Every capability. The target's part is a table of versions beside its descriptor object, which itself has no field for capabilities. *Explained in:* [Principles](principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Databases: The target descriptor supplies a database's types, migration operations and capabilities](subjects/databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities), [Databases: The contract lists the capabilities that your application requires](subjects/databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Adding a database: The target descriptor describes your database to Prisma ORM](subjects/databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm), [Adding a database: Your target lists only the capabilities that its database has](subjects/databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Capabilities](subjects/databases/capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections)

### Driver

The part of a [target](#target) that connects to the database.[^TRM-280450] It wraps a library, such as `pg` for PostgreSQL or `mongodb` for MongoDB, and manages connections and transactions.[^POS-25855] Most users configure a driver once and don't interact with it directly.

[^TRM-280450]: **TRM-280450.** **Driver** A driver is the part of a target that connects to the database: it wraps a library, such as `pg`, and manages connections and transactions.
[^POS-25855]: **POS-25855.** Only the driver may connect to the database, send statements, and begin, commit or roll back transactions. *Scope:* Every target. An application may give the driver a pool or a client of the database library that it has created itself, if this driver accepts one. Others can hold a connection, such as the runtime, an extension that extends it, or an application with `db.runtime().connection()`. But it is always one that the driver has given out, and everything that is sent on it goes through the driver. There are two exceptions: on MongoDB, the adapter for the commands works directly with the `Db` that the driver holds, and `prisma orm init --probe-db` reads the version of the server through a connection of its own. *Explained in:* [Databases: A target consists of a descriptor, an adapter and a driver](subjects/databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The driver manages connections and transactions](subjects/databases.md#the-driver-manages-connections-and-transactions)

### Target

The component of the Prisma ORM stack that provides support for one database — Postgres, MySQL, MongoDB, etc. In full, it is called a *database target*.[^TRM-260257] Its npm package is the [target package](#target-package). Each target belongs to a family (e.g., Postgres is a SQL target; MongoDB is a Mongo target) and supports a specific set of capabilities.

[^TRM-260257]: **TRM-260257.** **Target** A target is the component of Prisma ORM that provides support for one database, such as PostgreSQL or MongoDB.

### Target descriptor

The part of a [target](#target) that describes the database: its types, the kinds of objects in it, its migrations, and the [capabilities](#capability) of each version.[^TRM-711809] The other parts are the [adapter](#adapter) and the [driver](#driver).[^POS-57191] See [Databases](subjects/databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver).

[^TRM-711809]: **TRM-711809.** **Target descriptor** The target descriptor is the part of a target that describes the database: its types, the kinds of objects in it, its migrations, and the capabilities of each version.
[^POS-57191]: **POS-57191.** A database target must consist of a target descriptor, an adapter and a driver, kept separate so that one can be exchanged. *Scope:* Every target. An application that reaches PostgreSQL over HTTP, for example, uses another driver with the same target descriptor and adapter. *Explained in:* [Databases](subjects/databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Adding a database](subjects/databases/adding-a-database.md#adding-a-database)

### Target package

The npm package that provides a target, such as `@prisma/orm-target-postgres`.[^TRM-120002] It is one of the platform packages. An application lists it so that it holds one copy[^POS-42555], and normally imports from the [facade](#facade) and not from it ([ADR 329](../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

[^TRM-120002]: **TRM-120002.** **Target package** A target package is the published package that provides a target, such as `@prisma/orm-target-postgres`.
[^POS-42555]: **POS-42555.** An application must have only one copy of each platform package. Two copies of the framework, for example, break it, because only the copy that has marked a value of a data type can read the mark. *Scope:* Every application, for the code that exchanges values with it. Prisma Composer loads a second copy on purpose, and hands none of its values to the application. *Explained in:* [Prisma ORM's npm packages: Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#prisma-orms-npm-packages), [Prisma ORM's npm packages: An application must have only one copy of Prisma ORM's packages](subjects/packages-and-layering/npm-packages.md#an-application-must-have-only-one-copy-of-prisma-orms-packages), [What a published package contains](subjects/packages-and-layering/published-packages.md#no-code-is-published-in-two-packages)

### Facade

The package an application's code imports Prisma from, named after the facade design pattern. There is one for each database, such as `@prisma/orm-postgres` for PostgreSQL.[^TRM-207938]

[^TRM-207938]: **TRM-207938.** **Facade** A facade is the package from which the code of an application imports Prisma ORM, one for each database, such as `@prisma/orm-postgres`.

A facade puts the framework, the family, the target, the adapter and the driver together, so that an application starts with one call[^POS-46241], and it re-exports what application code imports, apart from a few classes of the database library, such as `Pool` of `pg`.[^POS-67159] It is not a [target package](#target-package).

[^POS-46241]: **POS-46241.** The facade of a database must put its target descriptor, adapter and driver together, so that an application imports a single package. *Scope:* Every database, for example `@prisma/orm-mysql`. *Explained in:* [Databases](subjects/databases.md#you-usually-import-one-package-such-as-prismaorm-mysql), [Adding a database: Adding a database](subjects/databases/adding-a-database.md#adding-a-database), [Adding a database: Applications usually import Prisma ORM from your facade](subjects/databases/adding-a-database.md#applications-usually-import-prisma-orm-from-your-facade), [Packages and layering](subjects/packages-and-layering.md#internal-packages-are-published-together-in-a-few-larger-ones), [Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#prisma-orms-npm-packages)
[^POS-67159]: **POS-67159.** Prisma ORM must export the classes of a database library whose objects the application exchanges with it, as they are and without wrapping them. *Scope:* For example `ObjectId`. A few have no such export yet, such as `Pool` and `Client` of `pg`. *Explained in:* [Adding a database](subjects/databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection)

An application's `package.json` lists the facade and, beside it, the [platform packages](#platform-package) the facade is built from ([ADR 329](../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).[^POS-13140]

[^POS-13140]: **POS-13140.** An application must list the facade and all packages that the facade needs in its own `package.json`. *Scope:* Every application with a facade, also for the library of its database. One that connects the parts itself lists the platform packages without a facade. `@prisma/cli-engine` isn't listed, because the `prisma` tool brings it, except in a Yarn project with `nmHoistingLimits: dependencies`. *Explained in:* [Prisma ORM's npm packages: Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#prisma-orms-npm-packages), [Prisma ORM's npm packages: The application lists our packages, because they are peer dependencies](subjects/packages-and-layering/npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies)

### Platform package

One of the packages extension authors build against: `@prisma/orm-framework`, `@prisma/orm-toolchain`, `@prisma/orm-family-*` and `@prisma/orm-target-*`.[^TRM-633409] An application lists the ones its facade names as peer dependencies, so it holds one copy of each[^POS-42555] (a monorepo whose applications are on different Prisma versions can still get two; see [ADR 329](../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md#consequences)), but application code normally imports from the facade and the extensions. It imports from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, in code that does the work of an extension, or if it replaces a part, such as the adapter ([Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)).[^POS-49155]

[^TRM-633409]: **TRM-633409.** **Platform package** A platform package is one of the packages on which authors of extensions build: the framework, the toolchain, the families and the targets.
[^POS-49155]: **POS-49155.** The code of an application may import from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, for the work of an extension, or to replace a part, such as the adapter. *Scope:* Every application. A test that calls the planner or the runner for migrations by hand may import from them, too. *Explained in:* [Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)

### Maturity level

How finished a package or a function is. There are four levels: Early Access, Preview, Release Candidate and Generally Available (GA).[^TRM-408701] "Below GA" means any of the first three. Only what is GA is kept compatible within a major version.[^POS-43790]

[^TRM-408701]: **TRM-408701.** **Maturity level** The maturity level of a package or a function says how finished it is: Early Access, Preview, Release Candidate or Generally Available (GA).
[^POS-43790]: **POS-43790.** A published path or name that is Generally Available must not be removed, or changed so that code that uses it breaks, before the next major version. *Scope:* Every published package that is Generally Available. Names may be added at any time. Names that begin with `ea_`, `preview_` or `rc_`, or for a type or a class with `Ea_`, `Preview_` or `Rc_`, may change, except those on the list in `packages/9-public/kept-level-names.json` and old names that are kept after a function or another API has moved up a level. The versioning policy lists the kinds of change that are still allowed, such as a security fix. *Explained in:* [What a published package contains](subjects/packages-and-layering/published-packages.md#a-package-exports-only-what-code-outside-it-uses)

A package's level shows in its version.[^POS-23805] `8.3.0` is GA. `8.3.0-ea.0`, `8.3.0-preview.0` and `8.3.0-rc.0` are below GA.

[^POS-23805]: **POS-23805.** The version of a package must show its maturity level after the release number. *Scope:* Every published package of a release. One that is Generally Available has a plain version, such as `8.4.0`. The versions of development builds show no level. *Explained in:* [Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)

A function that is below its package's level has the level at the start of its name: `ea_search`, `preview_search`, `rc_search`.[^POS-73625]

[^POS-73625]: **POS-73625.** What isn't Generally Available yet must show it in the version of its package or in its name, and not by a switch in the core. *Scope:* Every package that is published from Prisma ORM's repository, and everything that such a package exports, such as a function, a method, an option or a type, for example `preview_search`. A member of something that shows a lower level in its name, such as a method of a class `Ea_Session`, has at most that level and needs no level word of its own. An entry point and a capability have the level of their package. A flag, an environment variable and an error code belong to the command or function that uses them. How a command shows its level is decided in the design of the `prisma` tool. The version of a development build, such as `8.4.0-dev.1`, shows no level. For packages that somebody else publishes, it is a recommendation. *Explained in:* [Extensions](subjects/extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)

No other word, such as "experimental" or "unstable", is used for something that is not finished.[^POS-148671] See [Versions and support](../oss/versioning.md#maturity-levels) and [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md).

[^POS-148671]: **POS-148671.** What isn't finished must be described with one of the four maturity levels, and with no other word, such as "experimental" or "unstable". *Scope:* Every published package and API, in names, documents and messages.

### Release number

The first two parts of a version, which every package of one release shares.[^TRM-209532] Release `8.3` publishes every package at `8.3`[^POS-87437], and the last part of the version belongs to each package: `8.3.1` for one, `8.3.0-ea.2` for another. See [Versions and support](../oss/versioning.md#version-numbers).

[^TRM-209532]: **TRM-209532.** **Release number** The release number is the first two parts of a version, such as `8.3`, which every package of one release shares.
[^POS-87437]: **POS-87437.** A release must publish all packages with the same release number, whether or not they have changed. *Scope:* Every published package of Prisma ORM. The release number is the major and minor version, such as `8.4`. A single package can later get a fix with a version of its own. *Explained in:* [Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)

### Root version

The `version` in the repository's root `package.json`. It names the release a commit belongs to, and it decides what the publish workflow publishes.[^TRM-934089]

[^TRM-934089]: **TRM-934089.** **Root version** The root version is the `version` in the `package.json` at the root of the repository: it names the release to which a commit belongs, and decides what the publish workflow publishes.

- For release 8.0 it is `8.0.1`.
- For every later release it is the [release number](#release-number) with patch 0, such as `8.3.0`.

It is not the version of every published package. Those come from the release plan. See [Releasing](../oss/releasing.md#the-root-version-decides-what-is-published).

### Init contribution

What a facade tells `prisma orm init`: the default export of its `init` entrypoint, typed `InitContribution`.[^TRM-545732] It holds the starter contract, the `db.ts` and `.env.example` text, the driver packages, the quick reference and an optional server probe.[^POS-22634] Unlike a descriptor's contributions, no stack aggregates it; `init` loads it from the one facade the user chose. `contract infer` also reads its `starterContract`, to recognise the untouched starter `init` wrote, so changing the starter affects `infer` too. See [ADR 325](../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md).

[^TRM-545732]: **TRM-545732.** **Init contribution** An init contribution is what a facade tells `prisma orm init`: the default export of its entry point `init`, with the first contract, the text of `db.ts` and the drivers of the database.
[^POS-22634]: **POS-22634.** A facade that is to support `orm init` must describe what a new project needs, in the default export of its entry point `init`. *Scope:* Every facade that can create a client, whoever has written it. Supporting `orm init` isn't an obligation: without this description, the command stops, and the user can still write the config by hand.

### Family

A category of databases that share fundamental characteristics.[^TRM-203565] SQL is a family — Postgres, MySQL, and SQLite are all SQL targets that share concepts like tables, columns, and joins. MongoDB is its own family (not a target under a generic "document" family).[^POS-48261] Prisma 8 defines shared behavior at the family level so individual targets only need to handle what's specific to them.[^POS-42177]

[^TRM-203565]: **TRM-203565.** **Family** A family is a group of databases that share their basic characteristics, such as the SQL databases with their tables, columns and joins.
[^POS-48261]: **POS-48261.** There must be no common family for document databases. *Scope:* MongoDB belongs to the family Mongo. Another document database with a query language of its own, such as Firestore, needs another family. *Explained in:* [Databases](subjects/databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own)
[^POS-42177]: **POS-42177.** What several databases of a family have in common must be written once, in the shared code, and a target must add only what its own database has. *Scope:* Every family. For the SQL family, this is what follows from tables and SQL: how a contract describes tables, how a plan represents a statement, and the interfaces of adapters and drivers. *Explained in:* [Databases: The framework and families contain nothing particular to one database](subjects/databases.md#the-framework-and-families-contain-nothing-particular-to-one-database), [Databases: The SQL databases share one family, and MongoDB has its own](subjects/databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Where the code of Prisma ORM is](subjects/packages-and-layering/where-the-code-stands.md#a-family-has-layers-for-contracts-plans-and-running-queries)

### Framework Component

The umbrella term for the five kinds of building blocks that make up a Prisma 8 configuration: **family**, **[target descriptor](#target-descriptor)**, **adapter**, **driver**, and **extension**.[^TRM-778865] Each framework component follows the same structural pattern: a `ComponentDescriptor` (declarative metadata — identity, version, type imports) plus plane-specific descriptor and instance types (see [Descriptor](#descriptor), [Instance](#instance) in the Architecture section).

[^TRM-778865]: **TRM-778865.** **Framework component** A framework component is one of the five kinds of parts that make up a configuration of Prisma ORM: family, target descriptor, adapter, driver and extension.

Framework components are composed into stacks via `create*Stack()` functions. The framework-components package (`@internal/framework-components`) owns the base types and assembly logic that operate on framework components generically, without knowing which family or target they belong to.[^POS-19607]

[^POS-19607]: **POS-19607.** The framework must know no database and no query language. *Scope:* All code of the framework, in `packages/1-framework`, which serves every database. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Explained in:* [Principles](principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Databases](subjects/databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Extensions](subjects/extensions.md#extensions), [Packages and layering](subjects/packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them)

### Contract IR

The [contract](#contract) in memory, as a tree of frozen class instances, while `contract.json` is the same contract on disk.[^TRM-764973] It isn't a second representation with a content of its own: authoring produces it directly, validation and emission work on it, and reading `contract.json` back gives it again without loss.[^POS-21192] `contract.json` has no trace of the source from which it was made.[^POS-97115] What a target adds to its instances only for behavior at run time isn't written to the file.[^POS-73219] See [ADR 182](../architecture%20docs/adrs/ADR%20182%20-%20Unified%20contract%20representation.md).

[^TRM-764973]: **TRM-764973.** **Contract IR** The Contract IR is the contract in memory, as a tree of objects that never change, with the same content as `contract.json`.
[^POS-21192]: **POS-21192.** A contract that is read back must be the same as the one that was written, and give the same hashes. *Scope:* Every contract, so that Prisma ORM can compute a hash again and compare it with the stored one. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#migration-plan-can-still-read-contracts-that-break-a-newer-rule), [Emitting the contract](subjects/data-contract/emitting.md#emitting-the-contract)
[^POS-97115]: **POS-97115.** `contract.json` must not say in which language or where its source was written, so that no other part of Prisma ORM has to know it. *Scope:* Every contract. Neither a path nor a line number gets into it, and support for a further language can be added without a change to the other parts. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-is-data-and-contains-no-code), [Emitting the contract](subjects/data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [The fields of an error](subjects/errors/fields.md#only-code-and-message-are-always-there)
[^POS-73219]: **POS-73219.** If the code that reads a stored file works with classes, the JSON and the classes must have the same form. *Scope:* The contract, and the commands for MongoDB in `ops.json`. In a contract, a target may add fields that it needs only while it works with the contract, and the code that writes the file leaves them out. In a command for MongoDB, values such as a date or an `ObjectId` stand in the file as Extended JSON. *Explained in:* [Structures that recur in the code](subjects/packages-and-layering/recurring-structures.md#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory)

### Emission

The process of generating `contract.json` and `contract.d.ts` from a Contract IR.[^TRM-288510] The emitter validates the IR, computes hashes, resolves type imports from the control stack, and returns the texts of the two files. It reads and writes no files itself: its caller, such as the command line, does.[^POS-58885] Emission is a control-plane concern — it runs at build time, not at runtime. The control plane orchestrates emission through `ControlFamilyInstance.emitContract()`.

[^TRM-288510]: **TRM-288510.** **Emission** Emission is the generation of `contract.json` and `contract.d.ts` from the contract in memory.
[^POS-58885]: **POS-58885.** The emitter must neither read nor write files, but return the texts of the two files to its caller. *Scope:* Every call of the emitter. The command line writes them to the disk. *Explained in:* [Emitting the contract](subjects/data-contract/emitting.md), [Emitting the contract: Each step of emitting can run on its own](subjects/data-contract/emitting.md#each-step-of-emitting-can-run-on-its-own)

---

## Domain Modeling

### Aggregate Root

A model that owns its own storage unit (table or collection), is no [variant](#variant), and serves as an ORM entry point.[^TRM-482614] In the contract, aggregate roots are declared in the `roots` section.[^POS-18413] Models not in `roots` are only reachable through a parent — either via an embedded relation or as a polymorphic variant. The SQL ORM client also offers each variant as a collection, which is the base's collection narrowed to the variant[^POS-69882] ([ADR 353](../architecture%20docs/adrs/ADR%20353%20-%20A%20variant%20model's%20collection%20is%20its%20base%20narrowed%20to%20the%20variant.md)).

[^TRM-482614]: **TRM-482614.** **Aggregate root** An aggregate root is a model that has a table or collection of its own, is no variant, and is a starting point for queries.
[^POS-18413]: **POS-18413.** The section `roots` must list the models at which a query can begin, the aggregate roots, and a variant is none. *Scope:* Every model with a table or collection of its own. The SQL ORM client also offers a variant, as the collection of its base narrowed to it. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-model-has-its-own-table-or-is-stored-with-another-model)
[^POS-69882]: **POS-69882.** The ORM client must give each variant of a model a collection of its own, with only the rows of this variant and the fields of both models. *Scope:* Every variant on SQL databases. `db.orm.public.Task.variant('bug')` gives the same collection as `db.orm.public.Bug`. On MongoDB, a variant is reached only through its base. *Explained in:* [The ORM client](subjects/queries/orm-client.md#you-name-models-and-fields-and-the-orm-client-finds-the-tables)

### Model (Entity)

A data description with unique identity and a lifecycle.[^TRM-359063] Models appear in the contract's section `domain`, under their namespace.[^POS-60611] Each model has one canonical storage location — either its own table/collection (aggregate root) or inside another model's storage (embedded). A [variant](#variant) is stored with its base: in the table or collection of the base, or, on SQL, with the fields that it adds in a table of its own, which is joined with that of the base.[^POS-39298] The distinction from value objects is identity: two Posts with the same title are still different Posts.

[^TRM-359063]: **TRM-359063.** **Model** A model describes data whose records have an identity of their own and a lifecycle. *Explained in:* [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models)
[^POS-60611]: **POS-60611.** The contract must describe the models with their fields and relations in the section `domain`, and separately what the database must have in the section `storage`. *Scope:* Every contract. The key `storage` of each model names its table and columns, or on MongoDB its collection and the stored name of each field, and so connects the two. That of an owned model names no table or collection. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored)
[^POS-39298]: **POS-39298.** Each model must be stored in one of three ways: in a table or collection of its own, inside the records of its owner, or, if it is a variant, with its base. *Scope:* Every model. A variant is stored in the table of its base, or what it adds in a second table. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-model-has-its-own-table-or-is-stored-with-another-model)

### Value Object

An object defined entirely by its field values, with no separate identity.[^TRM-755640] Two instances with the same values are interchangeable — an Address with the same street/city/state is the same Address regardless of which User it belongs to. This is the key distinction from models (entities), which have identity independent of their fields.

[^TRM-755640]: **TRM-755640.** **Value object** A value object is an object that the values of its fields alone define, without an identity: two with the same values are interchangeable.

In the contract, a value object is an entity of the storage part, with a name of its own, because its fields are the keys that every row or document stores: a change to them changes the storage hash.[^POS-31465] A field refers to it by its full coordinate.[^POS-38643] It has no entry point for queries and no referential integrity.[^POS-62113] See [ADR 178](../architecture%20docs/adrs/ADR%20178%20-%20Value%20objects%20in%20the%20contract.md) and [ADR 309](../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md).

[^POS-31465]: **POS-31465.** Value objects must be defined in the section `storage`, so that a migration sees a changed field name. *Scope:* Every value object, because the names of its fields are stored in every row or document. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored), [Enums, lists and structured data](subjects/types-and-values/enums-and-structured-data.md#a-value-object-is-a-jsonb-column-on-postgresql)
[^POS-38643]: **POS-38643.** A relation, a foreign key, or a field that holds a value object must refer to its target by its address as an object, and always state the namespace, also if it is the same one. *Scope:* Every such reference in `contract.json`. The entries of `roots`, `variants` and `base` refer in the same way. It is never a text such as `public.Order`. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md), [The contents of contract.json: Each entry is found by section, namespace, kind and name](subjects/data-contract/contract-json.md#each-entry-is-found-by-section-namespace-kind-and-name)
[^POS-62113]: **POS-62113.** A value object must have no identity, no relations and no queries of its own. *Scope:* Every value object. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored), [The contents of contract.json](subjects/data-contract/contract-json.md#a-model-has-its-own-table-or-is-stored-with-another-model)

### Owner

A domain-level property on a model declaring aggregate membership.[^TRM-622491] If Address says `"owner": "User"`, it means Address is a component of User's aggregate — its data is co-located within User's storage (embedded document in MongoDB, JSONB column in SQL). Owned models don't appear in `roots` and have no independent storage unit[^POS-59110] (they may still include `storage.relations` for nested owned children). The parent's `storage.relations` maps the relation to its physical location.[^POS-52373] See [ADR 177](../architecture%20docs/adrs/ADR%20177%20-%20Ownership%20replaces%20relation%20strategy.md).

[^TRM-622491]: **TRM-622491.** **Owner** The owner of a model is the model inside whose records it is stored; `owner` in the contract names it.
[^POS-59110]: **POS-59110.** A model that has an owner must not have a table or collection of its own. *Scope:* Every owned model, which can itself own others. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-model-that-is-stored-inside-another-names-its-owner)
[^POS-52373]: **POS-52373.** A model that is stored inside another one must name that one as its `owner`, and the owner must say in its key `storage` where. *Scope:* Every owned model, on MongoDB in a field of the document, and on SQL databases in a column. The relation says nothing about storage. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-model-that-is-stored-inside-another-names-its-owner)

### Relation

A connection between two models in the contract.[^TRM-580219] Relations are plain graph edges: they declare `to` (target model), `cardinality` (`1:1`, `1:N`, `N:1`, or `N:M` through a table between the two)[^POS-92871], and optionally `on` (join details for referenced relations).[^POS-49494] Relations carry no storage annotations — whether the target model is co-located or independent is determined by whether it has an `owner` property.

[^TRM-580219]: **TRM-580219.** **Relation** A relation is a connection between two models in the contract.
[^POS-92871]: **POS-92871.** A relation with many records on both sides must go through a table for which the author writes a model. *Scope:* Every such relation on a SQL database, with a foreign key to each side. If the source is the schema of a Prisma 7 project, the model is made from it. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-model-has-only-the-relations-that-you-have-written-on-it)
[^POS-49494]: **POS-49494.** A relation must state its name on the model where it starts, how many records there can be on each side, and which fields connect the two models. *Scope:* Every relation. One to an owned model states no fields. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-model-has-only-the-relations-that-you-have-written-on-it)

### Discriminator

The field on a base model that distinguishes between variant shapes in a polymorphic model.[^TRM-368257] The contract records the field name and the possible values: e.g., `"discriminator": { "field": "type" }` with variants mapping to values like `"bug"`, `"feature"`.

[^TRM-368257]: **TRM-368257.** **Discriminator** The discriminator is the field of a base model whose value says which variant a record is.

### Variant

A specialized model distinguished by a discriminator value.[^TRM-561681] Variants appear in the contract's section `domain` as sibling models, each with a `base` property pointing back to the base model. Variants carry only their type-specific fields; shared fields live on the base.[^POS-76842] In the SQL ORM client, a variant's collection, such as `db.orm.public.Bug`, has both: it is the base's collection narrowed to the variant.[^POS-69882]

[^TRM-561681]: **TRM-561681.** **Variant** A variant is a model that specializes another one, its base, and whose records are recognized by a value of the discriminator.
[^POS-76842]: **POS-76842.** A variant must list only the fields that it adds and name its base, and the base must name the discriminator and list the variants by its values. *Scope:* Every model with variants. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-variant-lists-only-the-fields-that-it-adds-to-its-base)

### Base (Model)

The model that a variant specializes.[^TRM-798489] Chosen over "parent" or "superclass" to describe a structural relationship without implying OOP inheritance semantics. The contract says "Bug's base is Task" — a domain fact about the data, not a statement about class hierarchies.[^POS-48608]

[^TRM-798489]: **TRM-798489.** **Base** The base of a variant is the model that the variant specializes and whose fields it has, too.
[^POS-48608]: **POS-48608.** The contract must speak of a base and variants, and never of inheritance. *Scope:* Every contract. It leaves open whether the application uses classes. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-variant-lists-only-the-fields-that-it-adds-to-its-base)

### Specialization / Generalization

The terminology used instead of "inheritance" or "subclassing" for polymorphic models.[^POS-48608] A variant *specializes* a base model (adds type-specific fields). A base model *generalizes* its variants (captures shared structure).[^TRM-372027] This framing describes data relationships without OOP baggage.

[^TRM-372027]: **TRM-372027.** **Specialization** Specialization means that a variant adds fields of its own to a base model; seen from the base, which has what its variants share, it is called generalization.

---

## Query Surfaces

### Query Builder

A type-safe interface for constructing queries that compile to plans.[^TRM-300111] Each query builder is subject to the **one-query-one-statement rule**: a query in a builder is always exactly one statement.[^POS-46643] The query builder for SQL databases composes a SQL statement from tables and columns, via chained method calls (`db.sql.public.users.select(...).limit(...).build()`). The one for MongoDB builds aggregation pipelines and writes to one MongoDB collection.[^POS-19022] See [Queries](subjects/queries.md).

[^TRM-300111]: **TRM-300111.** **Query builder** A query builder is an interface with types for writing queries of exactly one statement each, which are built from the tables and columns of a SQL database or as a pipeline of MongoDB.
[^POS-46643]: **POS-46643.** A query in the query builder, or a raw query, must be exactly one plan. *Scope:* Every query in the query builder and every raw query, on every database. Work that needs several statements is written as several plans. Only a call of the ORM client can run several. *Explained in:* [Queries](subjects/queries.md), [Queries: Queries](subjects/queries.md#queries), [The query builder and raw SQL](subjects/queries/query-builder-and-raw-sql.md#the-query-builder-and-raw-sql)
[^POS-19022]: **POS-19022.** The query builder for MongoDB must write one command, which starts from one MongoDB collection: a read, a write, or both at once. *Scope:* Every query in the query builder for MongoDB, which is called `db.query`. A read is an aggregation pipeline. A read can take in documents from other collections, as the stage `lookup` does, or store its result in one, as `merge` and `out` do. *Explained in:* [Queries](subjects/queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](subjects/queries/mongodb.md#the-query-builder-writes-one-command-for-mongodb)

> **Divergence:** Currently named "query lane" / "lane" in code and architecture docs. The desired user-facing term is "query builder". **Status: pending refactor.**

### Raw SQL

SQL that the user writes as text: a whole statement with `db.raw.sql`, or a piece of a query with `fns.raw`.[^TRM-775528] It is for what is clearest in SQL, or what the query builder can't express.[^POS-96814] It isn't a query builder. A raw statement is a plan like any other, and goes through the same middleware as queries from the builder and the ORM client.[^POS-91269] See [Queries](subjects/queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql).

[^TRM-775528]: **TRM-775528.** **Raw SQL** Raw SQL is SQL that the user writes as text: a whole statement with `db.raw.sql`, or a piece of a query with `fns.raw`.
[^POS-96814]: **POS-96814.** A user may write a statement in raw SQL not only if the query builder can't express it, but also if it is clearer in SQL. *Scope:* Every statement on a SQL database. *Explained in:* [Principles](principles.md#high-level-abstractions-must-have-escape-hatches), [Extensions](subjects/extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Queries](subjects/queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql)
[^POS-91269]: **POS-91269.** Every plan must pass through the application's middleware, which can log it, answer it from a cache or stop it. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. *Explained in:* [Principles](principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Extensions](subjects/extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Queries](subjects/queries.md#every-query-passes-your-middleware-however-you-write-it), [Plans, and new ways to write a query](subjects/queries/plans.md#a-package-can-add-its-own-way-to-write-queries)

### ORM Client

A higher-level query interface that coordinates multiple queries on your behalf.[^TRM-443071] Unlike query builders, the ORM client is **not** bound by the one-query-one-statement rule — a call such as `.include(...).all()` may issue several queries behind the scenes to load related data.[^POS-39847] Its methods stand on a [Collection](#collection): queries are chained, such as `.where(...).all()`[^POS-81114], and there is no `findMany`.

[^TRM-443071]: **TRM-443071.** **ORM client** The ORM client is the part of Prisma ORM in which a query is written with models and relations, and which can run several statements for one call.
[^POS-39847]: **POS-39847.** The ORM client may run several plans for one call, and must coordinate them so that the call has its result. *Scope:* Every call of the ORM client. A query in the query builder and a raw query are always one plan. *Explained in:* [Queries](subjects/queries.md), [Queries: Queries](subjects/queries.md#queries), [Queries: One call of the ORM client can run several plans](subjects/queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client: The ORM client](subjects/queries/orm-client.md#the-orm-client), [The ORM client: Middleware sees each statement of a call as a plan](subjects/queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan)
[^POS-81114]: **POS-81114.** A query in the ORM client must be written as a chain of calls on the collection of a model. *Scope:* Every query in the ORM client, on every database. *Explained in:* [Queries: The ORM client queries models and their relations](subjects/queries.md#the-orm-client-queries-models-and-their-relations), [Queries: MongoDB has the same three ways to write a query](subjects/queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB](subjects/queries/mongodb.md#the-orm-client-works-much-as-on-sql-databases)

### Collection

The primary ORM abstraction for querying a model.[^TRM-121741] On SQL databases, each model has a `Collection`, also a variant (e.g., `db.orm.public.User`).[^POS-50157] On MongoDB, each aggregate root has one (e.g., `db.orm.users`). Collections use immutable fluent chaining — each method call (`.where()`, `.include()`, `.limit()`) returns a new Collection with accumulated state.[^POS-89530] Nothing executes until a terminal method (`.all()`, `.first()`) compiles the state into a family-specific query plan.[^POS-10490] The Collection interface is shared across families; only the terminal compilation differs. See [ADR 175](../architecture%20docs/adrs/ADR%20175%20-%20Shared%20ORM%20Collection%20interface.md).

[^TRM-121741]: **TRM-121741.** **Collection** A collection is the object of the ORM client on which the queries for one model are written, such as `db.orm.public.User`.
[^POS-50157]: **POS-50157.** The ORM client must offer the methods that read and write the records of a model on an object for this model, its collection. *Scope:* Every model, on SQL databases, also a variant. On MongoDB, a variant has no collection of its own in the client and is reached through its base. *Explained in:* [Queries](subjects/queries.md#the-orm-client-queries-models-and-their-relations)
[^POS-89530]: **POS-89530.** A call that adds something to a query in the ORM client must return a new collection. *Scope:* Every call that isn't a terminal method, such as `where`, `orderBy`, `limit` and `include`, on every database. *Explained in:* [Queries](subjects/queries.md#the-orm-client-queries-models-and-their-relations)
[^POS-10490]: **POS-10490.** The ORM client must send nothing to the database until a terminal method is called. *Scope:* Every query in the ORM client, on every database. Terminal methods are those that run the query, such as `all()` and `first()`. *Explained in:* [Queries](subjects/queries.md#the-orm-client-queries-models-and-their-relations)

### Runtime types (SQL)

The SQL family has four types for "something that runs statements". The first three form a chain, from the most members to the fewest;[^TRM-775336] the ORM's `RuntimeQueryable` sits beside the chain, not below it. In `ClientRuntime`, "client" means the object `postgres()`, `mysql()`, `mariadb()` or `sqlite()` returns, as in `PostgresClient`, not the runtime subsystem's sense of code that calls the runtime on the user's behalf.

[^TRM-775336]: **TRM-775336.** **Runtime types** The runtime types are the four types of the SQL family for something that runs statements: `Runtime`, `ClientRuntime`, and two that are called `RuntimeQueryable`.

| Type | Module | What it is |
| --- | --- | --- |
| `Runtime` | `@prisma/orm-family-sql/runtime` | The runtime as its owner sees it. It adds `close()`, `prepare()` and `telemetry()` to `ClientRuntime`. Only code that creates a runtime holds one. |
| `ClientRuntime` | `@prisma/orm-family-sql/runtime` | The runtime a client hands out with `db.runtime()` and `db.connect()`, to code that runs work on it but does not own it: `query`, `execute` and `connection()`. The client closes it, through `db.close()`.[^POS-84300] |
| `RuntimeQueryable` | `@prisma/orm-family-sql/runtime` | Any queryable: a runtime, a connection or a transaction. It runs statements and has no `connection()`. |
| `RuntimeQueryable` | `@prisma/orm-family-sql/orm-client` | What the ORM accepts as its `runtime`: anything that runs statements, with optional `connection()` and `transaction()`. A different type from the runtime module's, with the same name. |

[^POS-84300]: **POS-84300.** The runtime that `db.runtime()` returns must have no method in its type to close it, because only the client closes it. *Scope:* Every client on a SQL database. On MongoDB, the runtime has such a method. *Explained in:* [Creating and closing a client](subjects/runtime-and-middleware/client.md#dbclose-refuses-new-work-and-waits-for-work-that-has-started)

See [Runtime & Middleware Framework](../architecture%20docs/subsystems/4.%20Runtime%20%26%20Middleware%20Framework.md), "Shutdown".

---

## Architecture

### Plane

One of three isolation zones that split the system by lifecycle phase.[^TRM-634160] Code in the control plane and code in the execution plane never import from each other[^POS-81935], and code in the shared plane imports from neither.[^POS-45441] Some packages belong to both the control and the execution plane, such as an adapter, which has a separate entry point for each of the two.[^POS-35739] See [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code).

[^TRM-634160]: **TRM-634160.** **Plane** A plane is one of the three parts into which code is divided by when it runs: the control plane, the execution plane and the shared plane.
[^POS-81935]: **POS-81935.** The control plane and the execution plane must never import from each other. *Scope:* All code under `packages/`. So an application needn't carry the code for migrations. *Explained in:* [Packages and layering](subjects/packages-and-layering.md), [Packages and layering: The commands and the client never import each other's code](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-45441]: **POS-45441.** The shared plane must import from neither the control plane nor the execution plane, and both may import from it. *Scope:* All code in the shared plane, such as the types of a contract and the code that validates one. *Explained in:* [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code), [Where the code of Prisma ORM is](subjects/packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)
[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Scope:* Target descriptors, adapters and drivers. *Explained in:* [Writing a command](subjects/command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Adding a database](subjects/databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code), [Where the code of Prisma ORM is](subjects/packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)

| Plane | Phase | Concern |
| --- | --- | --- |
| **Control plane** | Build / migration time | Authoring contracts, emitting artifacts, planning and running migrations, verifying database state[^TRM-496231] |
| **Execution plane** | Runtime | Validating contracts, building and executing query plans, ORM, middleware[^TRM-183473] |
| **Shared plane** | Both | What both others need, such as the types of a contract and the code that validates one[^TRM-198878] |

[^TRM-496231]: **TRM-496231.** **Control plane** The control plane is the code that works when an application is built or its database is changed: it reads and emits contracts, plans and runs migrations, and verifies databases. *Explained in:* [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^TRM-183473]: **TRM-183473.** **Execution plane** The execution plane is the code that works while the application runs: it validates the contract, and builds and runs queries. *Explained in:* [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^TRM-198878]: **TRM-198878.** **Shared plane** The shared plane is the code that both the control plane and the execution plane need, such as the types of a contract.

The control plane produces artifacts (contract JSON, `.d.ts`, migrations); the execution plane consumes them.[^POS-72354] Both planes share types from the shared plane but never import across the control/execution boundary.[^POS-81935]

[^POS-72354]: **POS-72354.** What the execution plane needs from the control plane, it must get as data. *Scope:* All code that runs in an application, above all through `contract.json`. A client can also get the contract as the value that `defineContract` returns. *Explained in:* [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)

### Control client

The object with which a TypeScript program does the work of the commands on a database, such as updating, migrating or verifying it.[^TRM-985250] The program creates it with `createControlClient`, and passes the packages for its database and the contract.[^POS-82343] It isn't the [client](#client), with which an application runs its queries. See [Command line](subjects/command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands).

[^TRM-985250]: **TRM-985250.** **Control client** The control client is the object with which a TypeScript program does the work of the commands on a database.
[^POS-82343]: **POS-82343.** A program must be able to initialize, update, migrate, sign and verify a database with the control client, without starting a command. *Scope:* Programs in TypeScript, such as a build tool or a script in a pipeline. *Explained in:* [Command line](subjects/command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)

### Error code

The name by which programs recognize an error, such as `MIGRATION.HASH_MISMATCH`.[^TRM-230992] It consists of a namespace, which says in which kind of work something went wrong[^POS-47757], and a name.[^POS-68338] In what is Generally Available, it stays the same within a major version.[^POS-36023] See [Errors](subjects/errors.md#programs-compare-an-errors-code-and-never-its-text).

[^TRM-230992]: **TRM-230992.** **Error code** An error code is the name by which programs recognize an error, such as `MIGRATION.HASH_MISMATCH`.
[^POS-47757]: **POS-47757.** The namespace of a code must say in which kind of work something went wrong, and not which database is in use or which package found the mistake. *Scope:* Every error and finding. Only an extension can have a namespace with its own name. If only one database can have a problem while a query runs, a field in `meta` names it. *Explained in:* [Errors](subjects/errors.md#programs-compare-an-errors-code-and-never-its-text), [Writing an error or a warning](subjects/errors/writing-errors.md#a-codes-namespace-says-what-kind-of-work-went-wrong)
[^POS-68338]: **POS-68338.** A code must consist of a namespace, a dot and a name: the namespace of capital letters and digits, the name of capital letters, digits and underscores, and each must begin with a letter. *Scope:* Every code, also of an extension from somebody else, because `isStructuredError` recognizes no other. *Explained in:* [Writing an error or a warning](subjects/errors/writing-errors.md#an-extension-may-use-its-own-name-as-a-namespace)
[^POS-36023]: **POS-36023.** Within a major version, a release must not remove or rename an error code, a field of an error, or data in `meta` that the error reference lists for a code, or change the type of a field. *Scope:* What is Generally Available, except for the codes of other people's extensions. *Explained in:* [Errors](subjects/errors.md#programs-compare-an-errors-code-and-never-its-text), [Writing an error or a warning](subjects/errors/writing-errors.md#a-new-kind-of-failure-usually-gets-a-code-of-its-own)

### Finding

A problem that a command was asked to look for and has found, such as a column that `db verify` misses in a database.[^TRM-747674] It is a part of the command's result and no error[^POS-17716], and has the same fields as one.[^POS-36863] In JSON, findings stand in the list `diagnostics`.[^POS-38347] See [Errors](subjects/errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract).

[^TRM-747674]: **TRM-747674.** **Finding** A finding is a problem that a command was asked to look for and has found, such as a column that `db verify` misses in a database.
[^POS-17716]: **POS-17716.** What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error. *Scope:* Every command whose job is a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. `db sign` is no such command, although it checks the database first: if it leaves a contract space unsigned, it fails with an error. *Explained in:* [Command line](subjects/command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md), [Writing a command](subjects/command-line/writing-a-command.md#a-command-has-its-own-exit-code-only-if-scripts-need-it), [Errors: An error that Prisma ORM finds itself has a code](subjects/errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: `db verify` reports a finding if the database doesn't satisfy the contract](subjects/errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [Writing an error or a warning](subjects/errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Scope:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Explained in:* [Command line](subjects/command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Errors](subjects/errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [The fields of an error](subjects/errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out), [Writing an error or a warning](subjects/errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-38347]: **POS-38347.** In JSON, findings and warnings must stand in the list `diagnostics`, each with a code. *Scope:* Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned. *Explained in:* [Command line](subjects/command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Errors](subjects/errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [Writing an error or a warning](subjects/errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)

### Descriptor

A declarative, immutable object that describes *what* something is and *what it provides*, without carrying mutable state.[^POS-13269] Descriptors are configuration inputs — they declare identity and contributions so that the framework can compose them without executing anything.[^TRM-926400] Only runtime driver and runtime adapter descriptors have a `capabilities` member, and every adapter's list is empty ([Capability](#capability)).[^POS-58086]

[^POS-13269]: **POS-13269.** The descriptor of a part must be an immutable object that says what the part contributes and to which family and target it belongs, and everything that changes must be in the instance. *Scope:* Target descriptors, adapters and drivers. The function `create()` makes the instance. *Explained in:* [Adding a database](subjects/databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two)
[^TRM-926400]: **TRM-926400.** **Descriptor** A descriptor is an object that never changes and that says what a part is and what it contributes, so that parts can be put together without running anything. *Explained in:* [Writing an extension](subjects/extensions/writing-an-extension.md#an-extension-lists-what-it-adds-in-two-descriptors)

The pattern is used throughout Prisma 8, not only for [framework components](#framework-component). For example, codec descriptors declare type mappings and encoding/decoding behavior. The most prominent use is in framework components, where each component kind has a base descriptor (`FamilyDescriptor`, `TargetDescriptor`, `AdapterDescriptor`, `DriverDescriptor`, `ExtensionDescriptor`) plus plane-specific extensions (`ControlFamilyDescriptor`, `RuntimeTargetDescriptor`, etc.) that add factory methods for creating instances.

Descriptors are typically exported as singleton const values (e.g., `mongoFamilyDescriptor`, `postgresTargetDescriptor`).

### Instance

A runtime object created from a descriptor via a factory method (typically `create()` on the descriptor). Instances carry state and behavior specific to one plane[^TRM-800054] — a `ControlFamilyInstance` knows how to emit contracts and run migrations; a `RuntimeAdapterInstance` knows how to encode/decode values and lower queries to a target dialect.

[^TRM-800054]: **TRM-800054.** **Instance** An instance is an object with state that is made from a descriptor while a program runs, usually by its function `create()`.

Instances are created during stack assembly or instantiation, not imported directly.

### Stack

A composition of [framework components](#framework-component) for a given plane.[^TRM-894596] A stack carries pre-computed aggregations of the contributions from all its components (type imports, renderers, authoring contributions, etc.), so downstream code can consume the combined result without knowing which component contributed what.

[^TRM-894596]: **TRM-894596.** **Stack** A stack is a set of framework components that were put together for one plane, with everything that they contribute.

Each plane has its own stack type:

| Stack | Plane | What it carries |
| --- | --- | --- |
| `ControlStack` | Control | The component descriptors and their aggregated contributions (type imports, renderers, extension IDs, authoring contributions) needed for contract emission and migration |
| `ExecutionStack` | Execution | Runtime descriptors (target, adapter, driver, extensions), ready for instantiation |

> Use `createControlStack()` from `@internal/framework-components/control` to build a `ControlStack`.

---

## Infrastructure

### Capability

A specific feature that a database version or a connection **provides** and a contract **requires** (e.g., `RETURNING` clauses, interactive transactions).[^TRM-670468] Capabilities are your contract's dependencies.[^POS-60726] You write the list where you write the contract, from the lists Prisma exports[^POS-89890]: `requiredCapabilities: [...postgres17, ...postgresDriver]` on PostgreSQL, `[...mysql8_4, ...mysqlDriver]` on MySQL, `[...mariadb10_11, ...mariadbDriver]` on MariaDB, `[...sqlite3_39, ...sqliteDriver]` on SQLite 3.39 or newer, and `[...sqlite3_38, ...sqliteDriver]` on SQLite 3.38. A contract written in PSL lists them in its `capabilities` block, where the same lists are [supplied mixins](#supplied-mixin): the block holds `+postgres17` and `+postgresDriver`. Until Prisma 9.0 it may list them in the config instead, beside the path, but not in both places.[^POS-90451] Each key says who provides it: `db.returning` the database, `conn.interactiveTransactions` the connection.[^POS-26265] `contract.json` stores the list as `requiredCapabilities`, sorted and without duplicates.[^POS-48846] Signing a database checks that it provides the `db.` capabilities the contract requires[^POS-24456], and creating a client checks that its connection provides the `conn.` ones[^POS-61587], so you find out about a missing capability before any query runs. A feature whose capability your contract does not require is unavailable until you add it to the list.[^POS-35885] A database that lacks a capability is not drift: no change to its tables can add it, so it is reported as its own failure[^POS-95954], with no advice to update the database.[^POS-80263]

[^TRM-670468]: **TRM-670468.** **Capability** A capability is a feature that a version of a database or a connection provides and that a contract can require, such as `RETURNING`. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use)
[^POS-89890]: **POS-89890.** Prisma ORM must supply lists of capabilities, for versions of a database and for each driver, which the author of a contract can include. *Scope:* SQL databases, for example `postgres18` and `postgresDriver`. PostgreSQL has a list for each supported version. The others have one for their oldest supported version, and a further one only when a feature needs a newer version, so MySQL has only `mysql8_4`. *Explained in:* [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models), [Databases](subjects/databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](subjects/databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)
[^POS-90451]: **POS-90451.** The capabilities must be listed beside the models: in a `capabilities` block in the Prisma schema, or in `requiredCapabilities` in TypeScript. *Scope:* Contracts for SQL databases. There are three exceptions: a Prisma 7 schema has its list in the options of `prisma7Schema`, until Prisma 9 a Prisma schema may have it in the config instead, but not in both places, and a source that the config builds itself may have it in its options. *Explained in:* [Capabilities](subjects/databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)
[^POS-26265]: **POS-26265.** The key of a capability must begin with `db.` if the database has to provide it, and with `conn.` if the connection has to. *Scope:* Every capability that Prisma ORM publishes. A contract may contain a key with another beginning, and nothing checks it. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-capabilitys-prefix-says-whether-the-database-or-the-connection-provides-it), [Databases](subjects/databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](subjects/databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)
[^POS-48846]: **POS-48846.** The list of capabilities in `contract.json` must be sorted and name each capability once. *Scope:* Every contract. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#a-capabilitys-prefix-says-whether-the-database-or-the-connection-provides-it)
[^POS-24456]: **POS-24456.** Every command that signs a database, verifies it or changes its schema for a contract must read the version of the database and check the capabilities that begin with `db.`. *Scope:* `db verify`, `db sign`, `db init`, `db update` and `db migrate`, on SQL databases. `db verify` fails if one is missing. `db migrate --dry-run` and `db verify --signature-only` don't check them. No setting turns the check off. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Capabilities](subjects/databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code)
[^POS-61587]: **POS-61587.** The client must check the capabilities of its connection against the contract: if one is missing, creating the client is a type error, and at run time it logs a warning. *Scope:* Keys that begin with `conn.`, on SQL databases, when the client is first used. The type error needs TypeScript to know the type of the contract. The application can turn the warning off with `verifyContractSignature: false`. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](subjects/databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](subjects/databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Creating and closing a client](subjects/runtime-and-middleware/client.md#the-client-logs-to-the-console-by-default)
[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Scope:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Explained in:* [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Principles: Explicit over implicit: no hidden queries, no silent fallbacks, no guesses](principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract](subjects/data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](subjects/databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](subjects/databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Queries](subjects/queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-95954]: **POS-95954.** A capability that the server lacks must be reported as a refusal of its own, and never as drift. *Scope:* Every command that compares a database with a contract, on every SQL database. *Explained in:* [Capabilities](subjects/databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)
[^POS-80263]: **POS-80263.** The refusal of a database that lacks a capability must suggest no command, and advise to upgrade the database or to remove the capability from the contract. *Scope:* Every command that checks the capabilities, because no command can upgrade a server. For a key that no known version provides, it advises only to remove it. For a database that is older than the oldest supported version, it advises only to upgrade, and if the version can't be read, to check the connection. *Explained in:* [Capabilities](subjects/databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns), [Errors](subjects/errors.md#no-error-advises-resetting-a-database-or-changing-its-policies)

### Mixin

A named set of block members in PSL, written once and included in any number of blocks of one kind with `+<Name>`.[^TRM-742182] It is declared with the keyword of the blocks it is for[^POS-27046], as in `model mixin Timestamps { … }` or `capabilities mixin MyCapabilities { … }`. The contract is the same as if each member had been written where the mixin is included.[^POS-21244] A member provided twice is an error.[^POS-42469] See [ADR 269](../architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md).

[^TRM-742182]: **TRM-742182.** **Mixin** A mixin is a set of members with a name in a Prisma schema, which is written once and can be included in any number of blocks of one kind.
[^POS-27046]: **POS-27046.** A mixin must be for blocks with one keyword, such as `model` or `policy_select`. *Scope:* Every mixin in a Prisma schema. *Explained in:* [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#models-can-share-fields-through-a-mixin)
[^POS-21244]: **POS-21244.** A mixin must give the same contract as if its members stood in the block that includes it, and the contract must not mention it. *Scope:* Every mixin in a Prisma schema. *Explained in:* [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#models-can-share-fields-through-a-mixin)
[^POS-42469]: **POS-42469.** If a block gets two fields or other entries of the same name, this must be an error, and neither may override the other. *Scope:* Fields, entries and keys of a block that includes a mixin. Attributes are not compared. *Explained in:* [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#models-can-share-fields-through-a-mixin)

### Supplied mixin

A [mixin](#mixin) that a contract source provides, not one the schema declares.[^TRM-512109] Each SQL database package supplies the capability lists it exports, under the same names, so a `capabilities` block can include `+postgres17` or `+mysqlDriver`.[^POS-89890] It is a name, its keys and a one-line description, with no schema text. An inclusion reaches it only when the schema declares nothing of that name.[^POS-69843] Supplying a mixin adds nothing to a contract: a contract requires only what its `capabilities` block names.[^POS-14665] See [ADR 269](../architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md).

[^TRM-512109]: **TRM-512109.** **Supplied mixin** A supplied mixin is a mixin that a source of the contract provides and the Prisma schema doesn't declare, such as the lists of capabilities.
[^POS-69843]: **POS-69843.** In a Prisma schema, a name without its namespace must mean the nearest declaration: in the same namespace, then at the top level, then among the types of the target and the extensions. *Scope:* Every name in a Prisma schema. The name of a mixin after `+` never means a type: there, the supplied mixins such as `postgres18` come last. Other namespaces are never searched. *Explained in:* [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#a-prisma-schema-can-consist-of-several-files)
[^POS-14665]: **POS-14665.** Prisma ORM must never add a capability to those that the author of a contract has listed. *Scope:* Every contract. So every key in a message can be found in the author's own source. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Databases](subjects/databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](subjects/databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)

### Codec

Handles the translation between JavaScript values and database values.[^TRM-685208] When you read a timestamp from the database, a codec converts it to a JavaScript `Date`; when you write it back, the codec converts it the other way.[^POS-23866] Extensions provide codecs for specialized types like vectors or geometries. A codec belongs to one [data type](#data-type), which can have several: they differ in the value that the application gets.[^POS-77408] A codec also declares, by its [traits](#trait), which operators queries offer.[^POS-39212] It reads what the driver passes on. On SQL databases, it never relies on what the driver's library makes of a value.[^POS-87037]

[^TRM-685208]: **TRM-685208.** **Codec** A codec converts the values of a data type between JavaScript and the database, in both directions. *Explained in:* [Data contract](subjects/data-contract.md#contract-emit-makes-the-contract-from-your-models)
[^POS-23866]: **POS-23866.** Codecs must convert the values between the application and the database, in both directions. *Scope:* Every query on SQL databases, and on MongoDB the ORM client, the parameters of prepared statements, and those results of the query builder whose fields come unchanged from the contract. A computed field, and a row after a stage that reshapes it, such as `group`, reach the application as MongoDB's driver gives them, and so does the result of a raw command. Values that are written directly into MongoDB's query builder or a raw command are sent as they are, unless the author wraps them in a `MongoParamRef` with a codec. On SQL databases, a result column without a codec, such as some computed ones, reaches the application as the driver gives it, on PostgreSQL as the database's text. *Explained in:* [Databases](subjects/databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Types and values: Types and values](subjects/types-and-values.md#types-and-values), [Types and values: The codec converts values to the database's form and back](subjects/types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)
[^POS-77408]: **POS-77408.** A data type may have several codecs, which differ only in the value that the application gets. *Scope:* Every data type, such as `pg/numeric` with one codec for a `BigNumber` and one for text. *Explained in:* [Types and values](subjects/types-and-values.md#a-data-type-can-have-several-codecs)
[^POS-39212]: **POS-39212.** Queries must offer an operator that needs a trait only for a field whose codec declares this trait, and not by a list of types. *Scope:* The built-in operators of the ORM client and the query builder, on SQL databases and on MongoDB. Functions that are registered for a certain codec don't depend on traits. *Explained in:* [Types and values](subjects/types-and-values.md#a-query-offers-only-the-operators-that-fit-a-fields-type), [Adding a type](subjects/types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)
[^POS-87037]: **POS-87037.** A codec must never rely on what the driver's library makes of a value. *Scope:* Codecs for SQL databases, so that a driver can be exchanged. On PostgreSQL, a codec reads the text that the server prints, or bytes. On MongoDB, codecs read the BSON values that the driver gives. *Explained in:* [Types and values: Types and values](subjects/types-and-values.md#types-and-values), [Types and values: The codec converts values to the database's form and back](subjects/types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back), [Adding a type](subjects/types-and-values/adding-a-type.md), [Adding a type: A codec works with every driver, and writes no SQL](subjects/types-and-values/adding-a-type.md#a-codec-works-with-every-driver-and-writes-no-sql)

### Data type

The type of a value that Prisma ORM stores or passes to the database.[^TRM-744722] Most are types of the database itself, such as `pg/numeric`. A data type owns its name in the database, its parameters, its values with their form in the contract, and its [casts](#cast).[^POS-76384] It belongs to the target or the extension that brings it.[^POS-32364] The one exception is `sql/expression`, which belongs to the SQL family. See [Types and values](subjects/types-and-values.md).

[^TRM-744722]: **TRM-744722.** **Data type** A data type is the type of a value that Prisma ORM stores or passes to the database, such as `pg/numeric`.
[^POS-76384]: **POS-76384.** A data type must own its name in the database, its parameters, its values and the form in which the contract stores a value. *Scope:* Every data type. A type that is stored as another one has no name of its own in the database. *Explained in:* [Types and values](subjects/types-and-values.md#a-data-type-can-have-several-codecs)
[^POS-32364]: **POS-32364.** The types of a database's columns, with their data types and codecs, must be brought by its target, and types that only some applications need by an extension. *Scope:* Every type. What is the same on all SQL databases, such as `Raw` and `sql.Varchar(n)`, comes from the SQL family. The core brings none. *Explained in:* [Types and values](subjects/types-and-values.md#column-types-come-from-targets-and-extensions)

### Cast

A conversion that a [data type](#data-type) declares for values of another type which it takes.[^TRM-157563] It is applied to values that are written in a contract source, such as a default, and not to those of queries.[^POS-14782] A cast that the [adapter](#adapter) writes into SQL is something else.

[^TRM-157563]: **TRM-157563.** **Cast** A cast is a conversion that a data type declares for values of another type which it takes, and which is applied to values that are written in a contract source.
[^POS-14782]: **POS-14782.** Only the type that receives a value may declare a cast, a conversion of another type's values into its own, and without a cast, it takes only its own values. *Scope:* Every data type, also those of extensions. A cast is applied to values that are written in a contract source, and not to those of queries. *Explained in:* [Types and values](subjects/types-and-values.md#contract-emit-refuses-a-default-that-doesnt-fit-its-column), [How a default is written and stored](subjects/types-and-values/values-in-the-contract.md#a-default-of-another-type-needs-a-cast)

### Tag

The word before a text in backticks or quotes that names the [data type](#data-type) of the text in a Prisma schema, as in `` date`2027-03-14` ``.[^TRM-681454] The tag `sql` stands before raw SQL, such as an expression that the database computes.

[^TRM-681454]: **TRM-681454.** **Tag** A tag is the word before a text in backticks or quotes in a Prisma schema that names the data type of the text, as in `` date`2027-03-14` ``.

### Trait

Something that can be done with the values of a [codec](#codec), such as comparing or ordering them.[^TRM-332714] Queries offer an operator that needs a trait only for a codec that declares it.[^POS-39212] There are five: `equality`, `order`, `boolean`, `numeric` and `textual`.[^POS-68410]

[^TRM-332714]: **TRM-332714.** **Trait** A trait is something that can be done with the values of a codec, such as comparing or ordering them.
[^POS-68410]: **POS-68410.** There must be exactly five traits that bring built-in operators: `equality`, `order`, `boolean`, `numeric` and `textual`. *Scope:* Every codec. A package can't add another trait that brings a built-in operator. An extension can give its codecs traits of its own, with its name in front, such as `cipherstash:equality`, which only its own functions use. *Explained in:* [Adding a type](subjects/types-and-values/adding-a-type.md#a-codec-says-which-operators-queries-may-offer-for-its-type)

### Enum

A list of the values that a field may have, each with a name for the application.[^TRM-337281] It is no type of its own, but restricts a column of an ordinary type.[^POS-89276] What enforces it depends on the database, on PostgreSQL a check constraint.[^POS-41467] The *value set* is the list of its stored values in the section `storage`, to which columns refer.[^TRM-317284] A *native enum* is a type of PostgreSQL's own.[^TRM-782402] See [Enums and structured data](subjects/types-and-values/enums-and-structured-data.md).

[^TRM-337281]: **TRM-337281.** **Enum** An enum is a list of the values that a field may have, each with a name for the application.
[^POS-89276]: **POS-89276.** An enum must be no type of its own, but restrict the values of a column with an ordinary type. *Scope:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project, so the code that works with columns and codecs needs no special case. On MySQL and MariaDB, the column of an enum with text as its values has the database's own type `enum`. In a Prisma 7 schema, `enum` describes a native enum type of PostgreSQL. *Explained in:* [Choosing a type](subjects/types-and-values/choosing-a-type.md#a-field-with-a-few-fixed-values-is-an-enum), [Enums, lists and structured data](subjects/types-and-values/enums-and-structured-data.md), [Enums, lists and structured data: Each enum value can have its own name in your application](subjects/types-and-values/enums-and-structured-data.md#each-enum-value-can-have-its-own-name-in-your-application)
[^POS-41467]: **POS-41467.** On PostgreSQL, a check constraint must enforce an enum. *Scope:* Enums that are written with `enum` in a contract source for Prisma 8, in the tables that Prisma ORM manages in full. A native enum type enforces its values itself, and an `enum` in a Prisma 7 schema is one. *Explained in:* [Types and values](subjects/types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum), [Choosing a type](subjects/types-and-values/choosing-a-type.md#a-field-with-a-few-fixed-values-is-an-enum), [Enums, lists and structured data](subjects/types-and-values/enums-and-structured-data.md#most-databases-enforce-the-values-of-an-enum)
[^TRM-317284]: **TRM-317284.** **Value set** A value set is the list of the stored values of an enum in the section `storage` of a contract, to which columns refer.
[^TRM-782402]: **TRM-782402.** **Native enum** A native enum is a type of PostgreSQL's own whose values are a fixed list.

### Generator

The part of the client that makes a value which a write leaves out.[^TRM-122342] The model names a function, such as `uuid(7)`, and the contract names the generator that it stands for, here `uuidv7`.[^POS-22880] See [Generated values](subjects/types-and-values/generated-values.md).

[^TRM-122342]: **TRM-122342.** **Generator** A generator is the part of the client that makes a value which a write leaves out. *Explained in:* [Writing an extension](subjects/extensions/writing-an-extension.md#you-name-the-types-for-which-your-function-generates-values)
[^POS-22880]: **POS-22880.** A default that the client makes must stand in the section `execution`, with the field and the name of the generator. *Scope:* Every such value. For example, `@onCreate(uuid(7))` becomes the generator `uuidv7`. *Explained in:* [Data contract](subjects/data-contract.md#the-contract-is-data-and-contains-no-code), [Types and values](subjects/types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client), [Generated values](subjects/types-and-values/generated-values.md#the-client-doesnt-start-if-a-generator-is-missing)

### Raw column

A column of a type that no target and no extension of the application knows, written with `Raw` and the name that the database prints for the type.[^TRM-323113] Prisma ORM creates and verifies it[^POS-38374], and passes its values through.[^POS-64506]

[^TRM-323113]: **TRM-323113.** **Raw column** A raw column is a column of a type that no target and no extension of the application knows, written with `Raw` and the name that the database prints for the type.
[^POS-38374]: **POS-38374.** A team must be able to use a column type that no package knows, with `Raw` and the name that the database itself prints for the type, and Prisma ORM must create and verify the column. *Scope:* SQL databases, such as `` Raw(sql`circle`) `` on PostgreSQL, and there `integer`, not `int4`. On MySQL and MariaDB, `include` can't load such a column yet. *Explained in:* [Principles](principles.md#high-level-abstractions-must-have-escape-hatches), [Extensions](subjects/extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Types and values](subjects/types-and-values.md#column-types-come-from-targets-and-extensions), [Adding a type](subjects/types-and-values/adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know), [Choosing a type: `Raw` is for a column type that Prisma ORM doesn't know](subjects/types-and-values/choosing-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know), [Choosing a type: Each database has its own column types and arguments](subjects/types-and-values/choosing-a-type.md#each-database-has-its-own-column-types-and-arguments)
[^POS-64506]: **POS-64506.** The values of a raw column must be passed through as the driver gives them, with the type `unknown`, and the ORM client must not offer to filter or sort by them. *Scope:* Every column with the type `Raw`. A raw SQL query can filter and sort by it. *Explained in:* [Extensions](subjects/extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Types and values](subjects/types-and-values.md#column-types-come-from-targets-and-extensions), [Adding a type](subjects/types-and-values/adding-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know), [Choosing a type](subjects/types-and-values/choosing-a-type.md#raw-is-for-a-column-type-that-prisma-orm-doesnt-know)

### Convenience type

A type, in PSL or the TypeScript builder (`type.DateTime(...)`), named for what a field means in the application, such as `DateTime`, `Date`, `Time` or `Duration`[^TRM-478289], that becomes exactly one explicit type.[^POS-97023] Optional arguments choose which, with defaults. The contract contains neither its name nor that of the explicit type, but the data type, its parameters and the codec that the explicit type fixes.[^POS-75817] See ADR 279.

[^TRM-478289]: **TRM-478289.** **Convenience type** A convenience type is named for what a field means in the application, such as `DateTime`, and stands for one explicit type of the database.
[^POS-97023]: **POS-97023.** A convenience type with its arguments must stand for exactly one explicit type, which leaves nothing open. *Scope:* Every use of a convenience type on a given database. *Explained in:* [Types and values](subjects/types-and-values.md#the-contract-stores-a-data-type-and-a-codec-for-each-field), [Choosing a type](subjects/types-and-values/choosing-a-type.md#begin-with-the-plain-type-and-add-arguments-only-for-a-reason)
[^POS-75817]: **POS-75817.** The contract must contain for each column the data type, its parameters and the id of the codec, and neither the name of the convenience type nor that of the explicit type. *Scope:* Every column of a SQL contract. A raw column has the name of the database's type. *Explained in:* [Types and values](subjects/types-and-values.md#the-contract-stores-a-data-type-and-a-codec-for-each-field)

### Explicit type

A type, in PSL or the TypeScript builder, that fixes one codec[^POS-88918], so it fixes both the column type and the value the application reads.[^TRM-106329] It is named after the database (ADR 257). An explicit type that a convenience type chooses is named after what stores it, with a suffix for the kind of value: the database's column type where the database has one (`TimestamptzTemporal`, `TimestamptzJsDate`), else the target's data type (SQLite's `DateString`, stored as text).[^POS-38722] It leaves the suffix off only when its column type has one codec and its bare name is not a convenience name, as PostgreSQL's `Timetz`.[^POS-66635] See ADR 279 and ADR 315.

[^POS-88918]: **POS-88918.** An explicit type must fix both the data type with its parameters, by which a value is stored, and the codec that converts it for the application. *Scope:* Every explicit type. *Explained in:* [Types and values](subjects/types-and-values.md#the-contract-stores-a-data-type-and-a-codec-for-each-field)
[^TRM-106329]: **TRM-106329.** **Explicit type** An explicit type is a type for a field that fixes both the type of the column and the value that the application reads, such as `TimestamptzJsDate`.
[^POS-38722]: **POS-38722.** An explicit type must be named after the column type of its database, or, if the database has none for such a value, after what the stored value means. *Scope:* Every database, such as `Int4` on PostgreSQL and `DateString` on SQLite. If this would be the name of a convenience type, another name is used, first of all the second name that the database has for the type, such as `Int4` for `int` on MySQL. MySQL also uses its second name where this is PostgreSQL's name for the same column type, such as `Float8` for `double`, so that one column type has one name on all SQL databases. Exceptions are recorded, such as `PlainJson`, and the types for `decimal` on MySQL, which are called `NumericBigNumber` and `NumericString` as on PostgreSQL. *Explained in:* [Types and values](subjects/types-and-values.md#the-contract-stores-a-data-type-and-a-codec-for-each-field), [Adding a type](subjects/types-and-values/adding-a-type.md#an-explicit-type-is-named-after-its-column-type)
[^POS-66635]: **POS-66635.** If a data type can be read as several kinds of value, the names of all its explicit types must have a suffix that says which one. *Scope:* Every database, such as `TimestamptzJsDate` and `TimestamptzString`. What counts is the data type and not the column type: SQLite stores texts, dates and JSON documents in `text` columns, but as different data types, so `Text` needs no suffix. The recorded exception is `Decimal128` on MongoDB, which has none. *Explained in:* [Adding a type](subjects/types-and-values/adding-a-type.md#an-explicit-type-is-named-after-its-column-type)

### Contract space

A contract with its migrations and its signature.[^TRM-358749] The application has a contract space, and so have Prisma ORM and each extension that creates tables, types or functions of its own. Every table that a contract lists belongs to exactly one, so an application and its extensions can share a database.[^POS-95021] See [Contract spaces](subjects/migrations/contract-spaces.md).

[^TRM-358749]: **TRM-358749.** **Contract space** A contract space is a contract with its migrations and its signature.
[^POS-95021]: **POS-95021.** Contract spaces must be disjoint: no storage element belongs to two of them, and work on one space must leave alone what another one owns. *Scope:* The spaces of the application, of extensions and of Prisma itself, in planning, running and verifying, on every target.

### Prisma contract space

The [contract space](../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md), named `_prisma`, for the tables Prisma keeps for itself in a database: the [contract signatures](#contract-signature), the [ledger](#ledger) and, on PostgreSQL, the [contract store](#contract-store).[^TRM-394053] The target package carries its contract and migrations.[^POS-45879] A command that changes a database (`db init`, `db update`, `db migrate`, `db sign`) reads the Prisma contract space's own signature, brings the space up to date from the installed package, and only then reads the other spaces' signatures, so these tables are always in a form the installed release can use, and the user runs no extra command.[^POS-29329] Every target does this; on MongoDB the records are collections. It is never copied into the user's repository and is not listed among their spaces. On PostgreSQL the tables are in the schema `prisma`. See [ADR 339](../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md).

[^TRM-394053]: **TRM-394053.** **Prisma contract space** The Prisma contract space is the contract space, named `_prisma`, for the tables that Prisma ORM keeps for itself in a database.
[^POS-45879]: **POS-45879.** The migrations for Prisma's own tables must come from the installed release, and never from the repository. *Scope:* The Prisma contract space, on every target. The migrations of an extension do come from the repository.
[^POS-29329]: **POS-29329.** Every command that changes a database must first bring Prisma's own tables up to date, before it reads the signature of another contract space or checks a policy. *Scope:* `db init`, `db update`, `db migrate` and `db sign`, on every target, also if the command then refuses. A dry run changes nothing.

### Contract signature

A small record stored in the database that says which contract a contract space was last signed with[^POS-67441]: the space's storage and profile hashes, when it was signed, and the invariants it records.[^TRM-839923] Before a migration runs, `db migrate` compares the contract signature with the contract from which the migration starts, and stops if they differ.[^POS-72669] When an application first uses a SQL database, the runtime compares the signature with the application's contract, and only warns.[^POS-35519] This catches a database and an application that have drifted apart, for example when a migration ran but the application was not redeployed. There is one signature per contract space; `db sign` and the migration runner write it.[^POS-536813] On PostgreSQL each is a row of `prisma.signatures`, on SQLite, MySQL and MariaDB a row of `prisma_signatures`, and on MongoDB a document of the collection `prisma_signatures`. A signature records a space's contract, not the database's policies: those are the [database config](#database-config), kept in `prisma.config` on PostgreSQL and `prisma_config` on the other targets, and read apart from the signatures on every target.[^POS-92096] Formerly *marker*. Not a cryptographic signature, nor a function or attribute signature.

[^POS-67441]: **POS-67441.** The database must record with which contract Prisma ORM last signed it, so that the application's contract can be compared with this record. *Scope:* Every database that Prisma ORM signs. The record is the contract signature. *Explained in:* [Data contract](subjects/data-contract.md#the-signature-says-which-contract-a-database-was-checked-against)
[^TRM-839923]: **TRM-839923.** **Contract signature** A contract signature is a record in a database that says with which contract one of its contract spaces was last signed. *Explained in:* [Data contract](subjects/data-contract.md#the-signature-says-which-contract-a-database-was-checked-against)
[^POS-72669]: **POS-72669.** `db migrate` must compare the signature with the `from`-contract of each migration before it runs the migration, stop if they differ, and write the `to`-contract into the signature after it. *Scope:* Every migration on the path, in each contract space, on every target. A contract space without a signature counts as satisfying only the empty contract. After the last migration, it writes the signature only once the schema has been compared (POS-43362), except in the Prisma contract space. *Explained in:* [Principles](principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](subjects/data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Migrations](subjects/migrations.md#db-migrate-checks-the-database-before-and-after-each-operation)
[^POS-35519]: **POS-35519.** When an application first uses a SQL database, the runtime must compare the contract signature with its own contract, and only warn if they differ. *Scope:* Every client on a SQL database, unless the application turns it off with `verifyContractSignature: false`. *Explained in:* [Principles](principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](subjects/data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Errors](subjects/errors.md#a-warning-gives-only-advice-that-you-can-carry-out)
[^POS-536813]: **POS-536813.** Only `db sign` and the commands that change the schema may sign a database. *Scope:* Every target. `db init`, `db update` and `db migrate` change the schema. *Explained in:* [Principles](principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](subjects/data-contract.md#the-signature-says-which-contract-a-database-was-checked-against)
[^POS-92096]: **POS-92096.** A database must store its policies in a table or collection of its own, and never in a contract signature. *Scope:* The `policies` column of the one row in `prisma.config` on PostgreSQL and in `prisma_config` on SQLite, MySQL and MariaDB, and the field of the one document in `prisma_config` on MongoDB. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

### Database Config

The settings a database records for itself as a whole, one record per database, apart from every contract space's[^POS-92096] [contract signature](#contract-signature). Today it holds one setting, the database's policies[^TRM-875015]: its [change policy](#change-policy) and [data protection policy](#data-protection-policy). On PostgreSQL it is the one row of the table `prisma.config`, on SQLite, MySQL and MariaDB the one row of `prisma_config`, and on MongoDB the one document of the collection `prisma_config`. A family reads it with `readDatabaseConfig` and names where it is kept, for messages, with `databaseConfigLocation`. Not the project's config file, `prisma.config.ts`. See [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md).

[^TRM-875015]: **TRM-875015.** **Database config** The database config is the record in which a database keeps the settings that hold for all of it, at present its change policy and its data protection policy.

### Change Policy

The strategies a database may be changed by, recorded in the database's [database config](#database-config)[^POS-51379] (`prisma.config` on PostgreSQL, `prisma_config` on the other targets): `migrate` (walk the migration graph with `db migrate`) and `reconcile` (plan and apply the difference to a contract with `db update` or `db init`, or sign the database with `db sign`).[^TRM-500067] A database that changes only through reviewed migrations, such as production, records `["migrate"]`; a database that records nothing permits both.[^POS-86363] `db init`, `db update` and `db sign` refuse a database whose change policy lacks `reconcile`, and `db migrate` refuses one whose change policy lacks `migrate`, with `MIGRATION.CHANGE_POLICY_FORBIDS`.[^POS-86008] A [ref](#ref-contract-ref) declares the change policy its database should have;[^POS-24573] see [data protection policy](#data-protection-policy) for how declared and recorded policies are kept in agreement. Unrelated to [control policy](../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md), which says whether Prisma 8 may write a given database object. See [The change policy and the data protection policy](subjects/migrations/policies.md#the-change-policy-allows-migrations-db-update-or-both).

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Scope:* Every target. A ref only declares which policies its database should have. *Explained in:* [ADR 307](../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^TRM-500067]: **TRM-500067.** **Change policy** The change policy of a database says by which strategies it may be changed: `migrate`, `reconcile` or both. *Explained in:* [The change policy and the data protection policy](subjects/migrations/policies.md#the-change-policy-and-the-data-protection-policy)
[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Scope:* Every target. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses. *Scope:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update` and `db sign` need `reconcile`. A dry run is refused like the run itself. The error is `MIGRATION.CHANGE_POLICY_FORBIDS`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. The only exception is `db sign --force` (POS-74780). *Explained in:* [ADR 307](../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-24573]: **POS-24573.** A ref for an environment must say what its database should have: the contract, the data invariants and the policies. *Scope:* Every ref of the application except `db`. `db init`, `db update`, `db migrate` and `db sign`, for example with `--advance-ref production`, write the contract with which they signed the database into the `hash` of a ref, and leave its invariants and policies, which go on saying what the database should have. *Explained in:* [Migrations](subjects/migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration)

### Control policy

What a contract says about a table or another object in the database: whether Prisma ORM may change it, and how strictly `db verify` checks it.[^TRM-231312] It is `managed`, the default, or `tolerated`, `external` or `observed`.[^POS-416618] It is unrelated to the [change policy](#change-policy) and the [data protection policy](#data-protection-policy), which a database records. See [ADR 224](../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md).

[^TRM-231312]: **TRM-231312.** **Control policy** A control policy is what a contract says about a table or another object in the database: whether Prisma ORM may change it, and how strictly `db verify` checks it.
[^POS-416618]: **POS-416618.** An object in the database that a contract lists must have one of four control policies: `managed`, `tolerated`, `external` or `observed`, and `managed` if neither the object nor the contract states one. *Scope:* Every table, collection and other stored object. A role of PostgreSQL always has `external`. If the default of the contract is `external`, no object can have another one. A later release may add a value, but no target or extension can.

### Data Protection Policy

Whether a change to a database may lose data or remove row-level security[^TRM-797021], recorded in the database beside the [change policy](#change-policy) as two settings: `dataLoss` (`data-loss-forbidden`, `data-loss-with-consent`, `data-loss-permitted`) and `accessWidening` (`access-widening-forbidden`, `access-widening-with-consent`, `access-widening-permitted`).[^POS-30974] `with-consent` is the default[^POS-74908] and is today's behaviour: `db update` asks before a loss[^POS-10944], and a migration carries the consent given when it was planned, for the losses `migration plan` wrote; a loss written by hand into a migration was never consented to.[^POS-69727] Under `forbidden`, `db update` refuses the change even with `--delete` or `--allow`, `db migrate` refuses a run containing a migration that does it[^POS-79931], and `migration plan --to <ref>` refuses to write one when the ref declares it;[^POS-29384] each fails with `MIGRATION.DATA_PROTECTION_FORBIDS` before anything runs. Under `permitted`, `db update` does not ask.[^POS-53894] A loss is an operation whose class is `destructive`.[^POS-38796] `accessWidening` covers disabling row-level security and dropping a policy, on PostgreSQL, and not creating or replacing a policy;[^POS-13400] the target recognises them from the operation's structure, so one written as raw SQL is not seen.[^POS-54708] A [ref](#ref-contract-ref) declares the policies its database should have; `db migrate --to <ref>` and `db update --to <ref>` fail with `MIGRATION.POLICY_MISMATCH` when they differ from the database's[^POS-63024], and write the ref's policies into the database only when given `--permit-policy-change`.[^POS-96283] See [The change policy and the data protection policy](subjects/migrations/policies.md#the-data-protection-policy-covers-lost-data-and-removed-row-level-security).

[^TRM-797021]: **TRM-797021.** **Data protection policy** The data protection policy of a database says whether a change to it may lose data or remove row-level security. *Explained in:* [The change policy and the data protection policy](subjects/migrations/policies.md#the-change-policy-and-the-data-protection-policy)
[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Scope:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-74908]: **POS-74908.** A database that records no level for `dataLoss` or `accessWidening` has the level `with-consent` for it. *Scope:* Every target. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Scope:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The error is `MIGRATION.DATA_PROTECTION_FORBIDS`. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-29384]: **POS-29384.** `migration plan --to <ref>` must refuse to write a migration that the data protection policy declared by the ref forbids. *Scope:* Settings that the ref declares, on every target. *Explained in:* [The change policy and the data protection policy](subjects/migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that the setting covers without a question. *Scope:* The settings `dataLoss` and `accessWidening`, on every target. *Explained in:* [Principles](principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [The change policy and the data protection policy](subjects/migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)
[^POS-38796]: **POS-38796.** An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values. *Scope:* Every operation of a plan or a recorded migration, on every target. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-13400]: **POS-13400.** The setting `accessWidening` covers the removal of row-level security, and not every operation that lets more people read or write rows. *Scope:* PostgreSQL. Dropping a row-level security policy counts even if it narrows access, unless a policy that the same migration creates, under the same name or generated prefix, is still there when the migration ends. Creating a row-level security policy, and replacing one by a looser one of the same name, don't count. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-54708]: **POS-54708.** Each target must decide from the structure of an operation, and never from its label, whether the setting `accessWidening` covers it. *Scope:* Every operation of a plan or a recorded migration, except raw SQL and data transforms, whose content isn't read. On PostgreSQL, the setting covers the operations that disable row-level security or drop a row-level security policy that the same migration doesn't replace. On the other targets, it covers none. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Scope:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. The error is `MIGRATION.POLICY_MISMATCH`. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Scope:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Explained in:* [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

### Namespace

The word has two meanings.

**In a contract,** a group of entities, such as models, tables or collections, with names of its own. It is part of the address of every entity[^TRM-665932], so `auth.User` and `public.User` are two distinct models.[^POS-18801] What a namespace is in the database differs by target: a schema on PostgreSQL, a database on MySQL and on MongoDB. A contract for MySQL, MariaDB, SQLite or MongoDB has only one. See [ADR 221](../architecture%20docs/adrs/ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md).

[^TRM-665932]: **TRM-665932.** **Namespace of a contract** A namespace of a contract is a group of entities, such as models or tables, with names of its own, and a part of the address of each of them.
[^POS-18801]: **POS-18801.** Two models may have the same name if they are in different namespaces. *Scope:* Contracts for PostgreSQL, where a namespace is a schema. A contract for MySQL, MariaDB, SQLite or MongoDB has only one namespace. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#each-entry-is-found-by-section-namespace-kind-and-name)

**Of an extension,** a unique name that identifies it.[^TRM-251527] Namespaces keep extensions from colliding with each other and with built-in features.[^POS-98244] You'll see them in PSL constructor expressions (`pgvector.Vector(...)`) and in the contract (`extensions.pgvector`).

[^TRM-251527]: **TRM-251527.** **Namespace of an extension** The namespace of an extension is the unique name that identifies it.
[^POS-98244]: **POS-98244.** The types and tags that an extension adds must have the name of the extension as a prefix, as in `pgvector.Vector(1536)`. *Scope:* Every extension. Only the family and the target add such names without a prefix, although they can have one, too, as in `pg.enum(…)`. *Explained in:* [Prisma Schema Language](subjects/data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar), [Extensions](subjects/extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Types and values](subjects/types-and-values.md#column-types-come-from-targets-and-extensions), [How a default is written and stored](subjects/types-and-values/values-in-the-contract.md#a-defaults-type-follows-from-how-you-write-it)

### Naming Mode

Where the name of a database object comes from whose content includes SQL text, such as an index, a check constraint or a policy. Keys and unique constraints are compared by their columns and are in neither mode.[^POS-41263] An object is **wire-named** when Prisma 8 derives the name (see [wire name](#wire-name)), or **exact-named** when you supply the name and Prisma 8 adopts it verbatim[^TRM-667933] — `map:` on an index, `@@map` on an RLS policy block. The two modes differ in how drift is detected: a wire name commits to the object's content, so its SQL text needs no comparison, while the other properties of an index, such as its columns and type, are still compared;[^POS-12536] an exact name says nothing about content, so the body is compared byte-for-byte against the database's own reprint.[^POS-84519]

[^POS-41263]: **POS-41263.** `db verify` must compare a primary key, a foreign key or a unique constraint by what it consists of, above all its columns, and not by its name. *Scope:* SQL databases. A database in which such a key has another name than in the contract satisfies the contract as well. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#prisma-orm-recognizes-indexes-by-name-and-keys-by-their-columns)
[^TRM-667933]: **TRM-667933.** **Naming mode** The naming mode of a database object with SQL text says where its name comes from: it is wire-named if Prisma ORM derives the name, and exact-named if the author states it.
[^POS-12536]: **POS-12536.** `db verify` and `migration plan` must recognize an index or a check constraint by its name, which ends in a hash of its content. *Scope:* Indexes and check constraints on SQL databases. For an index, the columns, the type, the options and whether it is unique are compared, too. A name that the author has written with `map:` has no hash. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#prisma-orm-recognizes-indexes-by-name-and-keys-by-their-columns)
[^POS-84519]: **POS-84519.** If the author has written the exact name of an index or a check with `map:`, `db verify` must also compare its SQL text. *Scope:* Indexes and check constraints on SQL databases, such as an index that exists already, because the name says nothing about the content. *Explained in:* [The contents of contract.json](subjects/data-contract/contract-json.md#prisma-orm-recognizes-indexes-by-name-and-keys-by-their-columns)

Naming mode is independent of [control policy](../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md), which answers a different question: whether Prisma 8 may write to the object at all.

### Type implementation

The codecs, data types and `now()` generators that implement a target's types.[^TRM-576238] Code that more than one target's type implementations share, and that depends on no database and no family, lives in `@internal/type-implementations`.[^POS-91310] See ADR 314.

[^TRM-576238]: **TRM-576238.** **Type implementation** A type implementation is the code that implements the types of a target: codecs, data types and generators for `now()`.
[^POS-91310]: **POS-91310.** Code that several targets need, but none fills in, must stand beside the targets, in a package that depends on no database and no family. *Scope:* Also code that only targets of one family use so far, if it isn't tied to this family. For example the check whether a text is a decimal number. Code that only one family can use stays in that family. The folder is `packages/3-targets/0-shared`. *Explained in:* [Packages and layering](subjects/packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside), [Where the code of Prisma ORM is](subjects/packages-and-layering/where-the-code-stands.md#3-targets0-shared-has-code-that-targets-of-any-family-can-use)

### Type choice

The declaration a pack contributes for a convenience type: its option arguments with their values and defaults, the arguments it passes on, and a table from each allowed combination of option values to the name of an explicit type constructor.[^TRM-960715] See ADR 279.

[^TRM-960715]: **TRM-960715.** **Type choice** A type choice is the declaration with which a package says which explicit type a convenience type stands for with each combination of its arguments.

### Wire Name

The name Prisma 8 derives for an object it names itself: your prefix, an underscore, and eight hex characters of a hash over the object's content — `user_email_idx_46df9cad`.[^TRM-557194] Because the suffix is content-addressed, an unchanged definition always produces the same name, and a name match shows that Prisma ORM created the object from the same definition.[^POS-12536] A change made by hand under the same name isn't noticed. Renaming the prefix while leaving the definition alone keeps the suffix, which is how a rename is recognized as a rename rather than a drop and a create. See [ADR 234](../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md).

[^TRM-557194]: **TRM-557194.** **Wire name** A wire name is the name that Prisma ORM derives for a database object: a prefix, an underscore, and eight characters of a hash of its content.

---

## Migration & Database Lifecycle

Vocabulary that describes how databases move between contracts. The mental-model anchor is **Git**: contracts are like commits, migrations are like patches between them, refs are like branches, and `migrate --to <contract>` is like `git checkout`.

### Migration (noun)

A unit of intent that takes the database from one **contract** to another.[^TRM-967784] On disk, a migration is a directory under `migrations/<space>/` containing `migration.json` (the manifest with `from`/`to` hashes[^POS-89381] and a content-addressed `migrationHash`), `ops.json` (the operations to execute), and `migration.ts` (the editable authoring surface). Its bookend contracts resolve by hash through the shared content-addressed store at `migrations/snapshots/<hex>/contract.json` — the migration directory itself carries no contract copy.

[^TRM-967784]: **TRM-967784.** **Migration** A migration is a folder of files with the operations that take a database from one contract to another.
[^POS-89381]: **POS-89381.** A migration must name its `from`-contract and its `to`-contract by their storage hash. *Scope:* Every migration. One from the empty contract has `null` as its `from`. *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)

`migration` is **always a noun** — never a verb. The act of advancing a database is `migrate` (see below).[^POS-39113]

[^POS-39113]: **POS-39113.** The word `migration` must be used only as a noun, for the files, and `migrate` only as a verb, for changing a database along the migration graph. *Scope:* Command names, messages and documentation.

### Migrate (verb)

The act of advancing a *live database instance* along the migration graph.[^TRM-360911] The canonical command is `prisma db migrate [--to <contract>]`: walks from the contract the database's signature names to the named target contract, executing each migration on the live database. When the target is a [ref](#ref-contract-ref) that declares policies, `migrate` also brings the database to that ref's [change policy](#change-policy) and [data protection policy](#data-protection-policy), with the consent of `--permit-policy-change`.[^POS-96283] `migrate` never runs a migration backwards: to return to an earlier contract, a further migration leads there.[^POS-97708]

[^TRM-360911]: **TRM-360911.** **Migrate** To migrate means to change a live database along the migration graph, with `prisma db migrate`.
[^POS-97708]: **POS-97708.** `db migrate` must never run a migration backwards. *Scope:* Every migration on every target. To go back to an earlier contract, a further migration that leads there is planned and run. *Explained in:* [Migrations](subjects/migrations.md#a-migration-names-the-contracts-before-and-after-it)

### Migration Graph

The directed graph of contracts (nodes)[^POS-58173] connected by migrations (edges).[^TRM-462611] Built by reading every `migration.json` under `migrations/<space>/`. The graph supports path-finding (shortest path from `from` to `to`), divergence detection (multiple reachable leaves), and integrity checks.

[^POS-58173]: **POS-58173.** A migration must be a transition from one contract to another, and the nodes of the migration graph are contracts, never states of a database. *Scope:* Every migration on every target. The `from`-contract and the `to`-contract of a migration that changes only data are the same. A database has a state, and its signature records which contract this state claims to satisfy. *Explained in:* [Migrations](subjects/migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs)
[^TRM-462611]: **TRM-462611.** **Migration graph** The migration graph is the graph whose nodes are contracts and whose edges are the migrations between them.

### Ref (Contract Ref)

A named pointer at a contract, stored as `migrations/<space>/refs/<name>.json`[^TRM-381352] (`hash`, `invariants`, and an optional `policies` declaring the [change policy](#change-policy) and [data protection policy](#data-protection-policy) its database should have).[^POS-24573] The contract resolves by its hash through the store at `migrations/snapshots/`[^POS-61292] ([ADR 240](../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)). Teams usually name a ref after an environment (`production`, `staging`)[^POS-93170], and `db migrate --to <ref>` takes the database of that environment to the contract that the ref names. The `db` ref records the contract with which the development database was last signed.[^POS-13214] See [Refs](subjects/migrations/refs.md).

[^TRM-381352]: **TRM-381352.** **Ref** A ref is a named pointer to a contract, which is stored in a file of the repository.
[^POS-61292]: **POS-61292.** A ref must name its contract by the storage hash only, and contain no copy of the contract, which stands in the snapshot store. *Scope:* Every ref file, in every contract space.
[^POS-93170]: **POS-93170.** A ref should be named after the environment whose database a deploy migrates to its contract. *Scope:* Every ref that users create. No command enforces it. The names `db`, for the development database, and `head`, which the tools keep, are exceptions.
[^POS-13214]: **POS-13214.** The `db` ref records the contract with which the development database was last signed, and `migration plan` and `migration new` must start from it unless `--from` names another start, or `migration plan` gets one from `--advance-ref`. *Scope:* Every project that has a `db` ref. On an empty migration graph, `migration new` refuses to start there.

A ref is a specific kind of [contract reference](#contract-reference) — the named, file-backed, persistent kind.

### Statement (migration)

A command-line flag that says what a change between two contracts means[^TRM-588157]: `--rename <old>:<new>`, `--delete`, `--convert` and `--backfill` on `migration plan`, and `--allow` on `db update`. `db update` also takes `--rename`, `--delete` and `--convert` of a variant; it refuses `--backfill` and `--convert` of a field, which need a migration file to fill.[^POS-70363] A statement names things by the names in the contract source[^POS-35674], applies to one planning run[^POS-32735], and never enters the contract or its hashes.[^POS-58516] See [ADR 348](../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md) and [Migration System § Statements](../architecture%20docs/subsystems/7.%20Migration%20System.md#statements). Not to be confused with a SQL statement, which a query sends to the database.

[^TRM-588157]: **TRM-588157.** **Statement** A statement, where it is about migrations, is a flag of the command line that says what a change between two contracts means, such as `--rename` or `--delete`.
[^POS-70363]: **POS-70363.** `--backfill`, and `--convert` for a field, may be accepted only by `migration plan`. *Scope:* Every target that plans them. `db update` refuses both, because the user has to write the conversion or the value in a migration file. It accepts `--convert` for a variant. *Explained in:* [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-35674]: **POS-35674.** Questions about a loss, and the flags that answer them, must use the names of the contract and not those of the database. *Scope:* `db update` and `migration plan`. If the command doesn't know the contract from before the change, or no model describes the data, it uses the names in the database. *Explained in:* [Command line](subjects/command-line.md#--yes-never-consents-to-a-loss-of-data)
[^POS-32735]: **POS-32735.** A flag that says what a change means, or consents to it, must count for one run only. *Scope:* `--delete`, `--rename`, `--convert`, `--backfill` and `--allow`. So a script that passes the same `--delete` or `--rename` again fails when the old name is gone. *Explained in:* [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-58516]: **POS-58516.** If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract. *Scope:* Every contract source, on every target. In a terminal, the command asks, and the answer counts like the flag. `db update` doesn't ask about a loss of data that the database permits (POS-53894), and then plans a drop and a create if no statement says otherwise. On MongoDB, a model that neither its name nor a statement pairs is taken for the one that had the same collection. *Explained in:* [Principles](principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract: The contract is data, and contains no code](subjects/data-contract.md#the-contract-is-data-and-contains-no-code), [Data contract: If the storage hash stays the same, no table has to change](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [Migrations](subjects/migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [The change policy and the data protection policy](subjects/migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)

### Invariant

Two different things, which share the word.

- **A data invariant** belongs to a migration. It names a data change, such as a backfill, that the migration performs and declares in `providedInvariants`.[^TRM-170059] A [ref](#ref-contract-ref) lists the invariants its database must have had applied (`{hash, invariants}`), so routing picks a path through migrations that provide them.[^POS-30677] A ref that names a data invariant no migration provides is a user error, reported with the structured code `MIGRATION.UNKNOWN_INVARIANT`. `prisma migration ref invariant add <ref> <id>` records an id in a ref, and refuses one no migration provides.[^POS-94753]
- **A code invariant** is a condition Prisma's own code assumes, such as a switch over every known kind.[^TRM-617968] When one breaks, `invariant()` and `assertNever()` throw `InvariantError`, from `@prisma/orm-framework/utils/invariant-error`. That is a bug in Prisma, not a user error: it carries no structured code, and the CLI reports it as a bug to report[^POS-69425] ([ADR 239](../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

[^TRM-170059]: **TRM-170059.** **Data invariant** A data invariant is a change of data, such as a backfill, that a migration performs and declares by name.
[^POS-30677]: **POS-30677.** `db migrate` must take a path whose migrations provide every data invariant that the target requires and the signature does not record yet. *Scope:* Every contract space, on every target. If there is no such path, the command refuses. *Explained in:* [Migrations](subjects/migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs)
[^POS-94753]: **POS-94753.** `migration ref invariant add` must refuse an id that no migration on disk provides, and leave the file as it is. *Scope:* Every ref of the application. A migration provides an id once its `migration.ts` has been run.
[^TRM-617968]: **TRM-617968.** **Code invariant** A code invariant is a condition that Prisma ORM's own code assumes, such as that a switch covers every known kind.
[^POS-69425]: **POS-69425.** A bug in Prisma ORM must be reported as an `InvariantError`, which has no code. *Scope:* Every state that should be impossible. Nobody is meant to handle this error. *Explained in:* [Errors](subjects/errors.md#an-error-that-prisma-orm-finds-itself-has-a-code)

### Ledger

An append-only audit log[^POS-65438], per database, of what changed it and when[^TRM-303803]: executed migrations, and the changes that `db init` and `db update` plan themselves, whose rows name no migration. The framework reads the [contract signature](#contract-signature) (not the ledger) for routing decisions; the ledger is for visualization and auditing. One exception: for the [Prisma contract space](#prisma-contract-space), a release that finds the database at a contract it does not know reads that space's ledger rows to learn whether the database has already passed through the release's own form.[^POS-84180]

[^POS-65438]: **POS-65438.** Prisma ORM must only append to the ledger, and never change or remove an entry. *Scope:* Every command, on every target. The user may remove entries. A migration of Prisma's own tables may move them to another table.
[^TRM-303803]: **TRM-303803.** **Ledger** The ledger is the log in a database of what has changed it and when.
[^POS-84180]: **POS-84180.** Commands must find out from the contract signature where a database is, and never from the ledger, which is a log of how it got there. *Scope:* Finding a path and running migrations, on every target. The ledger may explain an error, and show in `migration status` and `migration log` which migrations ran. The exception is the Prisma contract space, where a release may read the ledger if it meets a database that a later release has already changed. *Explained in:* [Migrations](subjects/migrations.md#the-signature-says-which-contract-a-database-was-checked-against)

### Contract store

The contracts a database keeps, one copy per storage hash: the destination contracts of the migrations applied to it.[^TRM-161012] On PostgreSQL it is the table `prisma.contract`; Prisma's other targets have none. A family that keeps one stores a migration's contract just before that migration's [ledger](#ledger) row, so a failed store never leaves a ledger row. Prisma Studio and the Console read PostgreSQL's table directly, with SQL, to show what each migration changed; a program reads it with the control client's `readContract`. Whether contracts are stored is the project's choice, with `db.ledgerContracts` in `prisma.config.ts`.[^POS-71244] Not the **snapshot store**, the contract snapshots on disk under `migrations/snapshots/`[^TRM-437575], which migrations import and the planner reads. See [ADR 344](../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md) and [ADR 240](../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md).

[^TRM-161012]: **TRM-161012.** **Contract store** The contract store is the place in a database that keeps the contracts of the migrations that were run there, one copy for each storage hash.
[^POS-71244]: **POS-71244.** The project must decide whether the contracts of its migrations are stored in the database. *Scope:* Every target that can store them.
[^TRM-437575]: **TRM-437575.** **Snapshot store** The snapshot store is the folder `migrations/snapshots/` of a repository, which holds the contracts that migrations and refs name.

### Drift

Divergence between contract and database.[^TRM-572191] Taxonomy includes drift in the contract signature (missing, corrupt, stale, hash mismatch), schema-level (manual DDL, partial execution, concurrent execution), graph-level (orphan database, no path, path breakage, cycle), transactional, cache/replica freshness, and canonicalization drift.

[^TRM-572191]: **TRM-572191.** **Drift** Drift is a difference between a contract and a database, such as one that a change by hand has made.

### Storage Hash

The deterministic hash over a contract's `storage` section.[^POS-62493] The identity of a *contract* in the migration graph;[^TRM-790906] when the CLI says "hash" without qualification, this is what it means.[^POS-861668] Formerly `coreHash`.

[^POS-62493]: **POS-62493.** Each hash of a contract must be computed from one section of the file: the storage hash of `storage`, the profile hash of the required capabilities, and the execution hash of `execution`. *Scope:* Every contract. One without the section `execution` has no execution hash, and nothing compares this hash. No hash covers anything else, such as `domain`, `meta`, `_generated`, `extensions`, `formatVersion`, the family or the target. *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [The contents of contract.json](subjects/data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes)
[^TRM-790906]: **TRM-790906.** **Storage hash** The storage hash is the hash of the section `storage` of a contract, and identifies the contract in the migration graph. *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)
[^POS-861668]: **POS-861668.** In a text for users, "hash" without another word must mean the storage hash, and the hash of a migration must be called "migration hash". *Scope:* The output of commands, messages and documents.

### Profile Hash

The deterministic hash over the sorted list of capability keys in a contract's `requiredCapabilities` section, such as `db.returning`.[^TRM-766675] The contract signature records it beside the storage hash[^POS-23355], and the runtime and `prisma db verify` compare it. A change to the listed capabilities changes it without changing the storage hash, so the change needs no migration; the database is signed again with `prisma db sign`.[^POS-34207] See [ADR 332](../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md).

[^TRM-766675]: **TRM-766675.** **Profile hash** The profile hash is the hash of the sorted list of the capabilities that a contract requires. *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)
[^POS-34207]: **POS-34207.** If only the list of capabilities that a contract requires has changed, `db sign` must record the hash of the new list in the signature, without a migration and without any DDL. *Scope:* Every SQL database whose change policy permits `reconcile`, after a check that it provides the capabilities. If the policy permits only migrations, the next migration records the hash (POS-226788). *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)

### Execution Hash

The deterministic hash over a contract's `execution` section: the defaults the client applies when it writes rows, such as an `id` it generates.[^TRM-597487] It is recorded only in files, never in a database. Nothing compares it;[^POS-62493] a test in this repository checks only that the rules for computing it do not change within a major version.[^POS-72825] See [ADR 332](../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md).

[^TRM-597487]: **TRM-597487.** **Execution hash** The execution hash is the hash of the section `execution` of a contract, which says for which fields the client generates the value, and with which generator. *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)
[^POS-72825]: **POS-72825.** The rules by which the hashes of a contract are computed must not change within a major version. *Scope:* Every contract, also in families and targets that others build. Otherwise a contract that nobody has changed would match no signature and no migration after an upgrade. *Explained in:* [Data contract](subjects/data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)

### Migration Hash

The content-addressed hash over a migration's `(strippedManifest, ops)`. The identity of a migration as a *physical effect on storage*, independent of cosmetic contract details.[^TRM-647839] Always qualified as "migration hash" in user-facing prose — bare "hash" means the storage hash.[^POS-861668]

[^TRM-647839]: **TRM-647839.** **Migration hash** The migration hash is the hash of the content of a migration, its operations and its manifest, and identifies it.

### Contract Reference

The argument grammar for "name a contract" across every flag and positional that accepts one[^TRM-997488] (`db migrate --to`, `db migrate --dry-run --to`, `db update --to`, `db sign [<contract>]`, `migration plan --from/--to`, `migration new --from`, `migration status --to`, `migration ref set`'s second argument). All forms resolve to a contract storage hash:[^POS-24128]

[^TRM-997488]: **TRM-997488.** **Contract reference** A contract reference is what a command accepts where it needs a contract, such as a hash, the name of a ref or the folder of a migration.
[^POS-24128]: **POS-24128.** Every argument that takes a contract must accept the same forms: a full hash, at least six characters from the beginning of a hash, the name of a ref, and a migration directory by name or path, with `^` after it for the contract at its start. *Scope:* Every command. A directory without `^` means the contract at the end of its migration. `@contract`, `@db` and `@empty` are accepted only by some arguments.

| Form | Meaning |
| --- | --- |
| `<hash>` or `<hash-prefix>` | Bare hex (6+ chars), matched against contract storage hashes |
| `<ref-name>` | The contract the named ref points at |
| `<migration-dir-name>` | The migration's `to`-contract |
| `<migration-dir-name>^` | The migration's `from`-contract |
| `<migration-dir-path>` and `<migration-dir-path>^` | The same as the directory name and `<migration-dir-name>^`: a path, resolved against the working directory (absolute paths work too), to a directory directly inside the app space's migrations directory, as `migration plan` prints it[^POS-24128] |

Ambiguity within a namespace (two hashes sharing a short prefix; a hex-named directory colliding with a hash prefix) produces an explicit error with candidate listing[^POS-23371] — the same rule Git uses for short SHAs. The reserved references `@contract`, `@db` and `@empty`, and which argument accepts which, are in the [contract-reference grammar](../architecture%20docs/subsystems/7.%20Migration%20System.md#contract-reference-grammar).

[^POS-23371]: **POS-23371.** A command must refuse an input that fits more than one contract or migration, and name the candidates. *Scope:* Every argument that takes a contract or a migration.

### Migration Reference

The argument grammar for "name a migration" (used by `migration show <m>`, `migration check <m>`).[^TRM-417418] All forms resolve to a migration package:[^POS-76672]

[^TRM-417418]: **TRM-417418.** **Migration reference** A migration reference is what a command accepts where it needs a migration: the folder of the migration or its hash.
[^POS-76672]: **POS-76672.** An argument that takes a migration accepts its directory by name or path, its migration hash, or at least six characters from the beginning of this hash, and not the hash of a contract. *Scope:* Every command, such as `migration show` and `migration check`.

| Form | Meaning |
| --- | --- |
| `<hash>` or `<hash-prefix>` | Bare hex (6+ chars), matched against migration hashes |
| `<migration-dir-name>` | The migration directly |
| `<migration-dir-path>` | The same as the directory name: a path to the migration's directory[^POS-76672] |

The CLI distinguishes contract-grammar input where a migration is expected (or vice versa) with a "wrong grammar" diagnostic naming the right verb-grammar pair.[^POS-899526]

[^POS-899526]: **POS-899526.** If a command that needs a migration gets something that names a contract, or the reverse, its error must say so and name the command or argument that fits. *Scope:* Every argument that takes a contract or a migration.

### `db verify`

A read-only live-database operation that verifies the database satisfies the contract.[^TRM-725680] Shape: `db verify [--schema-only|--signature-only|--strict]`. It reports what it has found as `outcome`: `match`, `signature-mismatch` or `schema-drift`.[^POS-87178] A difference is a [finding](#finding)[^POS-17716], and the command then exits with `4`. In JSON, `ok` is `false` only if it couldn't do its work, for example because it can't reach the database.[^POS-33773] Does not mutate.

[^TRM-725680]: **TRM-725680.** **`db verify`** `db verify` is the command that checks whether a database satisfies the contract, and changes nothing.
[^POS-87178]: **POS-87178.** A command that checks something must say in `outcome` what it has found, with one of a few fixed names. *Scope:* The `result` of every such command. `db verify`, for example, has `match`, `signature-mismatch` and `schema-drift`. *Explained in:* [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)
[^POS-33773]: **POS-33773.** `ok` must say whether a command or a call could do its work, and not whether it has found what one would like. *Scope:* The JSON document of every command, and the results of the control client. If a command whose job is a check has found a problem, `ok` is `true`. If `db sign` leaves a contract space unsigned, `ok` is `false`, because signing was its job. *Explained in:* [Command line](subjects/command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Errors](subjects/errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract)

### `migration check`

A read-only filesystem operation[^POS-74183] that verifies on-disk migration packages are internally consistent and the graph is well-formed.[^TRM-824846] Shape: `migration check [<m>]` — per-migration with the argument; graph-wide without. Exit codes: `0` (OK), `2` (PRECONDITION — bad argument or unknown migration), `4` (INTEGRITY_FAILED — one or more checks failed). Which check failed is said by the code:[^POS-35781]

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Scope:* Every target. *Explained in:* [ADR 218](../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md), [ADR 364](../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^TRM-824846]: **TRM-824846.** **`migration check`** `migration check` is the command that checks whether the migrations in the repository and their graph are sound, and changes nothing.
[^POS-35781]: **POS-35781.** In `diagnostics`, `migration check` must have an entry for each problem, with the code for this kind of problem. *Scope:* `migration check` with `--json`. *Explained in:* [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)

| Code | Meaning |
| --- | --- |
| `MIGRATION.CHECK_HASH_MISMATCH` | Recomputed migration hash disagrees with stored value |
| `MIGRATION.CHECK_FILE_MISSING` | `migration.json` or `ops.json` missing on disk |
| `MIGRATION.CHECK_UNREACHABLE_MIGRATION` | Migration has no graph-connecting predecessor |
| `MIGRATION.CHECK_DANGLING_REF` | Ref points at a contract hash absent from the graph |
| `MIGRATION.CHECK_SNAPSHOT_HASH_MISMATCH` | Migration's `metadata.to` disagrees with its snapshot store entry's `storageHash` |
| `MIGRATION.CHECK_SNAPSHOT_UNPARSEABLE` | Migration's snapshot store entry exists but cannot be parsed |
| `MIGRATION.CHECK_NOOP_SELF_EDGE` | Migration's source equals its target (`from === to`) with no data invariant — a true no-op self-edge |
| `MIGRATION.CHECK_ORPHAN_SPACE_DIR` | A contract-space directory exists on disk but no extension declares it |
| `MIGRATION.CHECK_DECLARED_BUT_UNMIGRATED` | An extension is declared in `extensions` but has no on-disk migrations directory |
| `MIGRATION.CHECK_HEAD_REF_MISSING` | A contract space is missing its `refs/head.json` head ref |
| `MIGRATION.CHECK_HEAD_REF_NOT_IN_GRAPH` | A contract space's head ref points at a hash absent from its migration graph |
| `MIGRATION.CHECK_REF_UNREADABLE` | A contract space's ref file is corrupt or unparseable |
| `MIGRATION.CHECK_TARGET_MISMATCH` | A contract space targets a different database than the project |
| `MIGRATION.CHECK_SPACE_DISJOINTNESS_VIOLATION` | A storage element is claimed by more than one contract space |
| `MIGRATION.CHECK_CONTRACT_UNREADABLE` | A contract space's on-disk contract cannot be read or deserialized |

`CHECK_UNREACHABLE_MIGRATION`, `CHECK_DANGLING_REF`, `CHECK_SNAPSHOT_HASH_MISMATCH` and `CHECK_SNAPSHOT_UNPARSEABLE` are app-space on-disk graph and snapshot checks. `CHECK_HASH_MISMATCH` and `CHECK_FILE_MISSING` are reported per package across every contract space (the app space plus extensions). The others are the aggregate, cross-space checks (self-edge plus layout / head-ref / contract / disjointness drift) that run only in the graph-wide form. Does not consult the database.[^POS-87424]

[^POS-87424]: **POS-87424.** `migration check` must need no database. *Scope:* Every project. Everything that it checks is in the repository. *Explained in:* [What a script can rely on](subjects/command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Errors](subjects/errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can)

---

## Terminology Alignment Tracker

Planned refactors to bring internal naming in line with user-facing terminology:

| User-facing term          | Current internal term               | Scope                                                             | Status  |
| ------------------------- | ----------------------------------- | ----------------------------------------------------------------- | ------- |
| extension / `extensions`  | extension pack / `extensions`   | Config property, contract key, docs, CLI output, error messages   | **Done** |
| middleware / `middleware` | plugin / `plugins`                  | Runtime options, types, docs                                      | **Done** |
| query builder             | query lane / lane                   | Architecture docs, package names, internal naming                 | Pending |
| `migrate` (advance DB) / `run` (execute a migration) | `apply` (verb) / `migrationApply` | Control-api method + types, internal naming, docs | **In progress** |
