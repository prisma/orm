---
type: Subject Page
title: "Overview"
description: "What Prisma ORM consists of and how its parts work together, from a model to the result of a query: the contract, migrations, plans, the runtime, the core and what is built around it, the two planes, and what every part has to serve. For example: every query becomes a plan before it runs. The ideas behind all this, with their reasons, are on Principles."
x-belongs-to: /README.md
---

# Overview

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

Prisma ORM connects a TypeScript application to its database. Users describe their data as models. Prisma ORM changes the schema of the database to match, and lets the application query it with types that come from the models.

What is particular about Prisma ORM is that people and programs can see beforehand what it will do. The *contract*, a file, describes the data that the application needs. A *migration* consists of a few more files, with the operations that will change the database. And each query first becomes a *plan*, a value in the application that says which single statement will run. The reason is that Prisma ORM is designed for software agents, and for the people who work with them. Both have to know what an operation will do, why it is safe, and how to adapt it.

This page follows an example from the model to the result of a query. An application has a `User` model, and the team adds a field for the country:

```prisma
model User {
  id      Int     @id
  email   String
  country String?
}
```

Then it lets the application query the users of one country. The page describes Prisma 8, the present version. [Purpose](purpose.md) says what Prisma ORM is for, and [Principles](principles.md) on which ideas it is built.

## The contract describes the data that the application needs

The *[contract](glossary.md#contract)* is made from the user's models, which are written in the Prisma Schema Language, as above, or in TypeScript. Prisma ORM writes, or *emits*, two files:

- `contract.json` says which models there are, and how they are stored. The new field stands there twice: as the field `country` of the model `User`, and as a column of its table.
- `contract.d.ts` has the types for TypeScript.

Prisma ORM generates no client code: the client works from the contract itself, while the application runs ([ADR 007](../architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)). All other parts work from the contract, and don't read the models again. So it makes no difference to them in which language the models were written ([Data contract](subjects/data-contract.md)).

## Migrations change the database so that it satisfies the contract

After the change to the model, the contract lists a column that the database doesn't have yet. The repository also records with which contract the development database was last signed, and keeps this contract. Prisma ORM compares it with the new one, and writes a *[migration](glossary.md#migration-noun)* with the operation that adds the column. The team can review it like any other change to the code.

When the migration runs, each operation is checked in the database, before and after it ([Running a migration](subjects/migrations/running.md#every-operation-is-checked-before-and-after) has the exceptions). Then Prisma ORM records in the database which contract it now satisfies. This record is the *[contract signature](glossary.md#contract-signature)*.

While a model is still changing every hour, a migration for each step would only be in the way. For this, `db update` compares the database with the contract and changes it directly ([Changing a database](subjects/migrations/changing-a-database.md#the-two-strategies)).

## A query becomes a plan before it runs

The *[ORM client](glossary.md#orm-client)* queries models. With it, the application asks for the users of one country:

```ts
const users = await db.orm.public.User.where({ country: 'DE' }).all();
```

`public` is the schema in PostgreSQL in which the table is. Prisma ORM first turns this call into a *[plan](glossary.md#plan)*, which describes a single statement. In the SQL of PostgreSQL, it reads like this:

```sql
SELECT "User"."country" AS "country", "User"."email" AS "email", "User"."id" AS "id"
FROM "public"."User" WHERE "User"."country" = $1
```

The plan also has the parameter, `DE`, and the hash of the contract for which it was built. It is immutable: whoever wants to change it makes a new one.

A query can also be written with the SQL query builder, or in raw SQL. Each of these gives a plan, too, and each plan is one statement. One call of the ORM client can need several plans, for example if it writes to several tables ([Queries](subjects/queries.md)).

TypeScript knows the type of the result before anything runs, because it follows from the types of the contract. In the example, `country` is a `string` or `null`.

## The runtime runs the plans in the database and returns the results

The *runtime* is the part of Prisma ORM that runs plans, inside the application. These parts work together in it:

- The *[adapter](glossary.md#adapter)* writes the statement from the plan in the language of the application's database, here the SQL of PostgreSQL. For raw SQL, it puts in the placeholders of the parameters.
- *[Codecs](glossary.md#codec)* convert the values, on the way to the database and back.
- The *[driver](glossary.md#driver)* sends the statement and receives the rows.
- *[Middleware](glossary.md#middleware)*, which the user can add, sees each query. It can pass on another plan, answer a query from a cache, or stop it.

Before its first query, the SQL runtime compares the contract signature in the database with the application's contract. If the new version of the application starts before the migration has run, they differ. The runtime then logs a warning and goes on, because a running application must not stop for this ([ADR 333](../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)). To stop a deploy in such a case, there is the command `db verify` ([Runtime and middleware](subjects/runtime-and-middleware.md)).

## The core is small and knows no database, and everything else is built around it

The *core* has what applies to every database: what a contract and a plan are, the steps in which a query runs, and where rules such as a policy against data loss are applied. The support for a database is built around it in layers:

- A *[family](glossary.md#family)* has what several databases have in common. SQL is one, with tables, columns and joins, and MongoDB is another.
- A *[target](glossary.md#target)* is the support for one database, such as PostgreSQL. It has an adapter and a driver of its own ([Databases](subjects/databases.md)).

The query builders and the ORM client stand outside the core, too. So do packages such as pgvector, which adds vector search. An *[extension](glossary.md#extension)* is a package that adds something to Prisma ORM, as pgvector does. But the support for a database, the query builders and the ORM client are built on the same public interface as pgvector. So in a wider sense, every part is an extension ([Extensions](subjects/extensions.md)).

A feature that not every database or connection offers is a *[capability](glossary.md#capability)*, such as `RETURNING` in SQL, by which a statement returns the rows that it has written. The contract lists the capabilities that the application requires, and a feature is available only if its capability is on the list. Prisma ORM checks that a database provides them before it writes a signature there, and the client checks its connection.

This design also answers the largest weakness of Prisma 7, its monolithic, tightly coupled codebase. There, a new feature needed changes in several layers. In Prisma 8, it is added as a package, instead of by a change to the core ([Packages and layering](subjects/packages-and-layering.md)).

## The code that changes the schema and the code that runs queries are kept apart

Prisma ORM is divided into two *[planes](glossary.md#plane)*, with a small shared part between them:

- The *control plane* emits contracts, and writes and runs migrations. It is used when an application is built and deployed.
- The *execution plane* builds and runs queries inside the application.

```mermaid
flowchart TB
  M["Models"] --> E
  subgraph Control["Control plane"]
    E["Emit the contract"]
    P["Write and run migrations"]
  end
  E --> C["Contract"]
  C --> P
  C --> Q
  subgraph Execution["Execution plane"]
    Q["Build plans"] --> R["Runtime"]
  end
  P -- "changes the schema, writes the signature" --> D[("Database")]
  R -- "reads the signature, runs statements" --> D
```

Neither plane imports the code of the other. They meet in the contract and the contract signature: the control plane writes them, and the execution plane reads them. So an application doesn't carry the code for migrations. What both need, such as the types of a contract and the code that validates one, is in the *shared plane* ([ADR 140](../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)).

## Agents and people can predict what Prisma ORM does, and learn early what is wrong

The architecture has three aims, which every part serves:

- **Deterministic behavior.** The contract, the migrations and the plans define everything that runs, and Prisma ORM verifies them before data is touched. The table below shows how.
- **Explicit contracts that a machine can read.** The contract is the boundary of the system. It describes the models and how they are stored, the capabilities, and what is allowed, for queries and for migrations alike.
- **Guardrails with frequent feedback.** At each step, Prisma ORM shows what an operation is meant to do, whether it is valid, and which policies concern it, before the database and the contract can drift apart.

Both planes go through the same five stages, and something is checked or reported at each:

| Stage | Control plane | Execution plane |
| --- | --- | --- |
| Authoring | The contract is validated when it is built | The types offer only what the contract's capabilities allow |
| Planning | Each operation of a migration gets its checks ([exceptions](subjects/migrations/running.md#every-operation-is-checked-before-and-after)) | A plan gets the hash of its contract |
| Verification | `migration check` checks the files of migrations without a database, and `db verify` compares a live database with the contract | The SQL runtime compares the contract signature with the contract, and warns |
| Execution | Each operation is checked before and after it runs | Middleware sees each query, and can change or stop it |
| Feedback | The database records what has run. An error is tied back to a statement of the contract, or to an extension | Success, failure, a missing capability or a wrong contract is reported at once |

A difference between contract and database is called *[drift](glossary.md#drift)*. Prisma ORM looks for signs of it at several moments. When the application first uses the database, the SQL runtime compares the signature with the contract. Before a query, it checks the hash in the plan, and doesn't run a plan that was built for another contract. Before a migration, `db migrate` checks the signature. And `db verify` compares the schema itself with the contract, so it also finds a change by hand after which the database no longer satisfies the contract.

Programs can read what has happened. Plans and their results, what a policy has decided, and changes of the contract can be logged in a form that agents, dashboards and other tools work from.

*Prisma Postgres*, our hosted PostgreSQL service, knows contracts, too. It records which contracts and migrations a database has had, so it detects drift at once. It is optional. Whoever uses it gets such guardrails for a team and its agents without setting them up.

## Where each part is explained

Each of these pages explains one part, and leads to more about it. The first ones follow the order of this page:

- [Data contract](subjects/data-contract.md): what a contract says, how it is written and emitted, and what its hashes show.
- [Migrations](subjects/migrations.md): how changes to a database are planned, reviewed and run.
- [Queries](subjects/queries.md): the ways to write a query, and the plan that results.
- [Runtime and middleware](subjects/runtime-and-middleware.md): what happens from the creation of a client to the result of a query.
- [Databases](subjects/databases.md): targets, adapters, drivers and capabilities.
- [Extensions](subjects/extensions.md): what a package can add to Prisma ORM.
- [Packages and layering](subjects/packages-and-layering.md): how the code is divided, and what may import what.
- [Types and values](subjects/types-and-values.md), [Command line](subjects/command-line.md), [Errors](subjects/errors.md), [Supported platforms](subjects/supported-platforms.md) and [Declined features](subjects/declined-features.md) concern all parts.

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Command line](subjects/command-line.md): How the commands of Prisma ORM are designed, for a person, a script and an agent alike: their names, setting up a project, the config, questions and consent, output, JSON and exit codes. Also how a program does the same work without a command, what the commands leave to others, and what they report to Prisma. For example: `--yes` never agrees to a loss of data. Which command to use for a migration belongs to "Migrations", and the form of an error to "Errors".
- [Data contract](subjects/data-contract.md): What the agreement between an application and its database says, how it is written, emitted, identified and verified, and why it is designed this way: models, relations and how they are stored, value objects, namespaces, required capabilities, hashes. For example: whatever would need a migration changes the storage hash. The structure of the file, the steps of emitting and the Prisma Schema Language stand on the pages below. Single types of values belong to "Types and values", and how a database comes to satisfy a contract belongs to "Migrations".
- [Databases](subjects/databases.md): How Prisma ORM works with databases that differ: what a database target consists of, what a family is, how a query finds out what a database can do, who writes the statement and who sends it, and what somebody has to write to add a database. For example: the adapter writes the SQL, and no shared code asks which database it is working with. How a database differs in one respect, such as its migrations, belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
- [Declined features](subjects/declined-features.md): What Prisma ORM will not offer, why, and what to use instead. For example: there is no preview of a deploy without the database, and a dry run with a read-only role takes its place. Read it before you propose a feature, or judge a request for one.
- [Errors](subjects/errors.md): What an error of Prisma ORM tells a person, a program or an agent: the kinds of errors, their fields and codes, what stays the same between versions, what it may advise, when a mistake is found, how the errors of SQL databases arrive, what is a bug, a finding or only a warning, and which data is safe to pass on. For example: no error advises the user to reset a database. Which errors one part has belongs to the page on that part, and how a command prints them to "Command line".
- [Extensions](subjects/extensions.md): What an extension can add to Prisma ORM: types in the contract, functions in queries, operations and tables in migrations, and conversion of values in the running application. Also how an application adds one, what an extension can't replace, and how packages for Supabase and for libraries such as Better Auth work. For example: a function of an extension is used like a built-in one, but can't replace one. How an extension's tables are kept apart belongs to "Contract spaces", and how somebody writes the support for another database to "Databases".
- [Migrations](subjects/migrations.md): How changes to a database are planned, reviewed and run with Prisma ORM, and why it is designed this way. For example: a migration that doesn't do what it promises can't change the signature. What a planner may decide, how a run behaves in detail and how the commands are named stand on the pages below.
- [Packages and layering](subjects/packages-and-layering.md): How the code of Prisma ORM is divided into internal packages, which of them may import from which and why, how a check compares the imports with these rules, and which packages are published on npm, for whom, with which names and versions. For example: the code for commands and the code that runs queries never import from each other. What target, adapter and driver do belongs to "Databases", and how somebody writes an extension to "Extensions".
- [Queries](subjects/queries.md): The three ways to write a query with Prisma ORM, which are the ORM client, the query builder and raw SQL, what each can express, and the plan that results. For example: a query in the builder or in raw SQL is always one statement, while a call of the ORM client can run several. How a plan is run belongs to "Runtime and middleware".
- [Runtime and middleware](subjects/runtime-and-middleware.md): How Prisma ORM runs a query inside the application, from the creation of the client to the result: the check of the contract signature, the steps that each plan goes through, reading rows, middleware, transactions, prepared statements, broken connections and closing. For example: a contract signature that differs only gives a warning, and never stops the application. What a query means belongs to "Queries", and what the adapter and the driver do to "Databases".
- [Supported platforms](subjects/supported-platforms.md): On which JavaScript platforms Prisma ORM runs and what makes this possible, what it does where platforms differ, in which module format it is published, and how we decide which versions of runtimes, databases and TypeScript are supported. For example: CommonJS isn't supported, and a new feature of a database doesn't raise the oldest supported version. How the serverless client is used belongs to "Runtime and middleware", and how long a release of Prisma ORM is supported to "Versions and support".
- [Types and values](subjects/types-and-values.md): Which type a field can have, how the database stores a value, and as what the application reads it, for numbers, dates, enums, structured data and generated values. For example: a decimal is stored as a numeric column and read as a BigNumber, and a calendar date is read as text. The list of all types is in the reference "Scalar types". What a model or a value object is belongs to "Data contract".

**Design Doc**

- [Prisma 8 — Architecture Overview](../Architecture%20Overview.md): Decides which way packages may depend on each other, and leads to the guiding principles, which stand in Principles. Explains the control plane and the execution plane, the subsystems, how a migration and a query run, and the folders. The raw SQL shown is old.

**Undivided Page**

- [TypeScript and Architecture Patterns](../reference/typescript-patterns.md): It decides how the classes for nodes of a contract or a syntax tree are built: when a node has a `kind` of its own, that it is frozen, and how it is written to JSON and read back. It explains how contributors write TypeScript here, such as generics without defaults, no blind casts, static imports, and mocks in tests. Some examples use packages that no longer exist.

**Pages that aren't binding**

- [Testing Guide](../Testing%20Guide.md): How to write tests in this repository: unit, integration, end-to-end and type tests, shared helpers and fixtures, common mistakes, and tests on MongoDB. It also explains which commands run them, how package coverage is measured, and how CI combines the results. Many examples import from packages that no longer exist.
- [Common Tasks Playbook](../onboarding/Common-Tasks-Playbook.md): Where to begin with a few recurring tasks: adding an SQL operation, dividing a large package, repairing a forbidden import, and updating the list of a package's public API (`api.txt`) when CI says that it differs from the build. Three of the four tasks only name a plan that isn't in the repository any more.
- [Conventions](../onboarding/Conventions.md): Which tools and habits the code of this repository follows, as a short list with links to the rules for agents: pnpm and Turbo, TypeScript patterns, no branching on a target, no barrel files, Arktype for validation, and pathe for paths. The links lead to `.cursor/rules/`, which isn't in the repository. The rules are in `.agents/rules/`.
- [Cursor Cloud Agents](../onboarding/Cursor-Cloud-Agents.md): How Cursor's cloud agents work on this repository: where their environment is configured, how to change it or add a secret, how to start a run, what to check when one fails, and what these agents can't do. It also says which files hold the instructions for each kind of agent.
- [Getting Started](../onboarding/Getting-Started.md): What a new contributor reads first, how to build and test one package, and how to run the example apps, including the one that runs Prisma 7 and Prisma 8 side by side.
- [Testing](../onboarding/Testing.md): Which command runs which tests and measures coverage, which jobs CI runs on a pull request, and why integration tests need a fresh build. For how to write a test, see the Testing Guide. Its list of CI jobs is incomplete: see "PR CI pipeline".
- [Arktype Usage Guidelines](../reference/arktype-usage.md): How to write validation schemas with Arktype in this codebase: tying a schema to a TypeScript type, optional keys, arrays and records, what a transformation does to its input, and how to read errors, also from a schema that another package supplies.
- [Modular Refactoring Patterns](../reference/modular-refactoring-patterns.md): How to divide a large source file into modules in small steps without changing its public API: first pure helpers, then modules by domain, then state, then a thin facade. Two earlier refactorings serve as examples. The packages in its examples no longer exist.
- [Test Import Patterns](../reference/test-import-patterns.md): From where a test imports what it tests: from the source files within its own package, and from the package's exports across packages and in fixtures. It also says what to do with tests when code moves to another package, and why nothing is exported only for tests. The packages and paths in its examples no longer exist.

<!-- recall:end -->
