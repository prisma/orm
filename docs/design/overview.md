---
type: Subject Page
title: "Overview"
description: "The main concepts of Prisma ORM, and how its parts work together. For example: every part works from the data contract. A rule for only one part belongs to the subject of that part, and what every design has to weigh belongs to Principles."
x-belongs-to: /README.md
---

# Overview

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

Prisma ORM connects a TypeScript application to its database through a *contract*, a file that says what exists in the database and what is allowed there. Every part of Prisma ORM works from this file.

- **You write the contract** in the Prisma schema language or in TypeScript ([ADR 006](../architecture%20docs/adrs/ADR%20006%20-%20Dual%20Authoring%20Modes.md)). `prisma contract emit` turns it into `contract.json` and its types, `contract.d.ts`, and generates no client code ([ADR 007](../architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)).
- **Migrations bring the database in line with the contract.** Each migration leads from one contract to another ([ADR 001](../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md)). The *contract signature*, a record in the database, says which contract the database matches ([ADR 021](../architecture%20docs/adrs/ADR%20021%20-%20Contract%20Signature%20Storage.md)).
- **Queries are built from the contract.** Each way to write a query, such as the query builder or the ORM client, gives an immutable *plan* ([ADR 002](../architecture%20docs/adrs/ADR%20002%20-%20Plans%20are%20Immutable.md)). The runtime sends the plan to the database, and shows middleware what happens ([ADR 271](../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md)).
- **What is specific to one database stands outside the core,** in the code for that database, and extensions add what only some applications need ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md), [ADR 112](../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).

The code for migrations and the code for queries never import each other ([ADR 140](../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)).

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Command line](subjects/command-line.md): What all commands have in common: input, output, questions to the user, exit codes. Also `init`. For example: no command approves a build script for the user. A rule on the commands for one subject belongs to that subject.
- [Data contract](subjects/data-contract.md): What a contract says, and how it is written, emitted, stored in files and compared: models, relations, value objects, namespaces, the TypeScript builders, hashes, the capabilities that a contract requires. For example: a contract lists each capability that it requires, and there is no default. Single types of values belong to "Types and values", and how a database gets to match a contract belongs to "Migrations".
- [Databases](subjects/databases.md): What Prisma needs from the code for one database: target, adapter, driver, how they are described and put together, and what the code for all databases may ask of them. For example: the adapter writes the SQL, and query code doesn't. How a database differs in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
- [Declined features](subjects/declined-features.md): What Prisma ORM will not offer, why, and what to use instead. For example: there is no preview of a deploy without the database, and a dry run with a read-only role takes its place. Read it before you propose a feature, or judge a request for one.
- [Errors](subjects/errors.md): What an error contains, its codes, what its text may advise, and how the code reports failures and bugs. For example: an error must have a code. Which errors one part reports, and when, belongs to that part.
- [Extensions](subjects/extensions.md): What a Prisma extension may contribute and rely on, also in its contract (contract spaces). Integrations with other libraries and services, such as Supabase. For example: the contract of an extension can't refer to models of the application. The names of its packages belong to "Packages and layering".
- [Migrations](subjects/migrations.md): How a change of the contract reaches a database, and why it is designed this way: the principles, the model (contracts, migrations as edges between them, their graph, the signature in the database, contract spaces), how a migration is planned and run, and the rules for its commands. For example: no recovery resets a database. When to use `db update` instead belongs to "Changing a database", and what a contract can say to "Data contract".
- [Packages and layering](subjects/packages-and-layering.md): Which packages there are, also for extensions: what they are called, contain, declare and export, and what they may import. For example: packages contain ES modules only. At which level a package is released belongs to "Versions and support".
- [Queries](subjects/queries.md): What a query can express and what it means, in each lane, which is one way to write it: the query builder, the ORM client, raw SQL. The plan that results. For example: separate lookups are never combined into one. What happens once a query is sent belongs to "Runtime and middleware".
- [Runtime and middleware](subjects/runtime-and-middleware.md): Everything from the moment that a client is created: its options, connections, sending a plan, prepared statements, transactions, middleware, what is logged. For example: a client without a logger writes to the console. What a query means belongs to "Queries".
- [Supported platforms](subjects/supported-platforms.md): On which runtimes, databases and versions of TypeScript Prisma 8 runs, with the oldest supported version, and what an application's `tsconfig.json` has to set. For example, PostgreSQL 15 is the oldest supported version, and Deno isn't supported. The oldest versions of MySQL, MariaDB and SQLite are in ADR 222. How such a minimum may change belongs to "Versions and support", and so does how mature the package for a database is. That packages contain ES modules only belongs to "Packages and layering".
- [Types and values](subjects/types-and-values.md): Which scalar types there are, what they are called, how a value is converted between database and application (codecs), and how values are generated and defaulted. For example: a scalar type is named after what the database stores.

**Design Doc**

- [Prisma 8 — Architecture Overview](../Architecture%20Overview.md): Decides the guiding principles, such as contract first, thin core and fat targets, explicit over implicit, and that no warning gives advice that the user can't follow. It also decides which way packages may depend on each other. Explains the control plane and the execution plane, the subsystems, how a migration and a query run, and the folders. The raw SQL shown is old.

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
