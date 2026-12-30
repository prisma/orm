---
type: Subject Page
title: "Overview"
description: "What the architecture of Prisma ORM is for, its main concepts, and how its parts work together: it is made for software agents and the people who work with them, every part works from the data contract, and two planes share it. A rule for only one part belongs to the subject of that part, and what applies to every design belongs to Principles."
x-belongs-to: /README.md
---

# Overview

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [The documents of Prisma ORM](../README.md). <!-- recall -->

Prisma ORM connects a TypeScript application to its database through a *[contract](glossary.md#contract)*, a verifiable agreement between the two. It says what exists in the database and what is allowed there. You write its source, Prisma ORM emits it as `contract.json`, and every part of Prisma ORM works from this. Prisma 8 is the version of Prisma ORM that these documents describe.

This page says what the architecture is for and how the parts work together. The guiding principles stand in [Principles](principles.md), what the product is for in [Purpose](purpose.md), and the design of each part on the page of its [subject](#more-on-this-subject). The [Architecture Overview](../Architecture%20Overview.md) is the design doc behind this page, with more detail and with diagrams.

## What the architecture is for

Prisma 8 is an ORM designed for software agents. Agents need deterministic surfaces, machine-readable structure, and tight feedback loops. Prisma 8 makes every operation explicit and inspectable, so agents, and the humans working alongside them, always know what will happen, why it is safe, and how to adapt it. The architecture focuses on three outcomes:

- **Deterministic behavior:** Declarative artifacts define every execution path, and verification happens before data is touched.
- **Explicit, machine-readable contracts:** The data contract sets the system boundary, describing schema, capabilities, and policies for both queries and migrations.
- **Guardrails with frequent feedback:** Authoring tools, Prisma Postgres, and the runtime surface the intent, validation, and policy impact of each operation before it can cause *drift*, a difference between the contract and the database.

In practice, each part works from artifacts that can be read and checked before anything runs, it says what it is going to do, and it reports the result in a form that a program can read. It doesn't mean that every check stops the application. The runtime's check of the signature, for example, only compares and warns ([below](#how-the-parts-work-together)).

The architecture also addresses the largest weakness of Prisma 7, a monolithic, tightly coupled codebase, where a new feature meant changes in several layers. Prisma 8 treats the core as a stable execution kernel, a small center that rarely changes, and modularizes responsibilities. New behavior is introduced by composing modules and extensions instead of patching core implementation.

## How the parts work together

- **You write the source of the contract** in the Prisma schema language or in TypeScript ([ADR 006](../architecture%20docs/adrs/ADR%20006%20-%20Dual%20Authoring%20Modes.md)). `prisma contract emit` emits the contract from it as `contract.json`, with its types, `contract.d.ts`, and generates no client code ([ADR 007](../architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)). An application can also give a contract that is written in TypeScript to the client as a value ([ADR 274](../architecture%20docs/adrs/ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value%2C%20so%20every%20other%20option%20is%20inferred.md)).
- **Migrations bring the database in line with the contract.** Each migration changes a database that matches one contract so that it matches another ([ADR 001](../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md)). The *[contract signature](glossary.md#contract-signature)*, a record in the database, says with which contract the database was last signed ([ADR 021](../architecture%20docs/adrs/ADR%20021%20-%20Contract%20Signature%20Storage.md)). It is a claim: if somebody changes a table by hand, the signature stays the same. `prisma db verify` compares the database itself with the contract.
- **Queries are built from the contract.** Each way to write a query, such as the query builder or the ORM client, gives immutable *plans* ([ADR 002](../architecture%20docs/adrs/ADR%20002%20-%20Plans%20are%20Immutable.md)), of which each is one statement. The runtime sends a plan to the database. Before its first query, the SQL runtime compares the signature with the contract. **This check only warns, and never stops the application** ([ADR 333](../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)). Middleware observes what happens, and can change a statement, answer it in place of the database, or stop it ([ADR 271](../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md)).
- **The core is small, and everything else is built on its public interface:** the support for each database, the query builders, the ORM client, and what only some applications need, such as vector search ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md), [ADR 112](../architecture%20docs/adrs/ADR%20112%20-%20Target%20Extension%20Packs.md)).

## Two planes that share the contract

Prisma 8 is organized around two planes:

- **The control plane** works at build and migration time. It authors and emits the contract, and plans, verifies and applies migrations.
- **The execution plane** works at run time. It authors, validates and executes query plans against live data.

Both operate on the same artifacts: the contract, including the *capabilities* that it requires, which are features that not every database or connection provides, and in the database the contract signature. The two never import each other's code ([ADR 140](../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)). The execution plane consumes what the control plane has produced, which is data. What both need, such as the types of a contract, is in the *shared plane*, which imports neither.

Both go through the same stages, and give feedback at each: something is authored, planned, verified, executed, and its result is reported in a form that programs can read.

| Stage | Control plane | Execution plane |
| --- | --- | --- |
| Authoring | Building the contract validates what the schema is meant to be | The types show which operations the contract's capabilities allow |
| Planning | The planner compares contracts and writes pre- and postconditions into each migration | A query becomes a plan that carries the hash of its contract |
| Verification | `migration check` verifies the files offline, and `db verify` reports how a live database differs | The SQL runtime compares the contract signature with the contract, and only warns on a difference. The query runs |
| Execution | The runner checks each operation before and after it. What happens when an interrupted run is repeated is in [Migration System](../architecture%20docs/subsystems/7.%20Migration%20System.md#idempotency) | Middleware observes the execution, and can change or stop it |
| Feedback | Postconditions verify the effect, and the ledger records what was applied. A failure is traced back to the statement of the contract, or to the hook of an extension, that caused it | Success or failure, a missing capability and drift are reported at once. What policies decided and signs of drift flow back to the tools in which contracts and queries are written |

**Drift is looked for at every stage,** and not in one place: when an application starts, by comparing the contract signature; before queries, because each plan carries the hash of the contract for which it was built; and throughout the work on migrations, by verifying contracts and databases. The earlier a difference shows, the less it has already caused.

**Programs can read what happened.** Plans and their results, what the guardrails decided, and changes of the contract are logged in forms that a machine can read. This is what agents, dashboards and tools for observability work from.

**Prisma Postgres** is a PostgreSQL service that knows about contracts and amplifies this determinism and feedback. It records the hashes of contracts and the migrations that were applied, so it detects drift instantly. It is optional. Whoever uses it gets guardrails for teams and agents that they don't have to set up.

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Command line](subjects/command-line.md): What all commands have in common: input, output, questions to the user, exit codes. Also `init`. For example: no command approves a build script for the user. A rule on the commands for one subject belongs to that subject.
- [Data contract](subjects/data-contract.md): What a contract says, and how it is written, emitted, stored in files and compared: models, relations, value objects, namespaces, the TypeScript builders, hashes, the capabilities that a contract requires. For example: a contract lists each capability that it requires, and there is no default. Single types of values belong to "Types and values", and how a database gets to match a contract belongs to "Migrations".
- [Databases](subjects/databases.md): What Prisma needs from the code for one database: target, adapter, driver, how they are described and put together, and what the code for all databases may ask of them. For example: the adapter writes the SQL, and query code doesn't. How a database differs in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
- [Declined features](subjects/declined-features.md): What Prisma ORM will not offer, why, and what to use instead. For example: Prisma 8 has no `$on` events, and a middleware takes their place. Read it before you propose a feature, or judge a request for one.
- [Errors](subjects/errors.md): What an error contains, its codes, what its text may advise, and how the code reports failures and bugs. For example: an error must have a code. Which errors one part reports, and when, belongs to that part.
- [Extensions](subjects/extensions.md): What a Prisma extension may contribute and rely on, also in its contract (contract spaces). Integrations with other libraries and services, such as Supabase. For example: the contract of an extension can't refer to models of the application. The names of its packages belong to "Packages and layering".
- [Migrations](subjects/migrations.md): How Prisma creates and changes a database, records in it which contract it matches (the signature), and checks this. Migration files, their graph, refs, the commands for all this, and how databases differ in this. For example: no recovery resets a database. What a contract can say belongs to "Data contract".
- [Packages and layering](subjects/packages-and-layering.md): Which packages there are, also for extensions: what they are called, contain, declare and export, what they may import, and why. Also the structures that recur in the code, with when to use each and when not: interfaces that a higher layer implements, services behind an interface and a factory, trees of frozen classes with a visitor, trees on three levels, JSON as the canonical form, and registries of types. For example: packages contain ES modules only. At which level a package is released belongs to "Versions and support".
- [Queries](subjects/queries.md): What a query can express and what it means, in each lane, which is one way to write it: the query builder, the ORM client, raw SQL. The plan that results. For example: separate lookups are never combined into one. What happens once a query is sent belongs to "Runtime and middleware".
- [Runtime and middleware](subjects/runtime-and-middleware.md): Everything from the moment that a client is created: its options, connections, sending a plan, prepared statements, transactions, middleware, what is logged. For example: a client without a logger writes to the console. What a query means belongs to "Queries".
- [Supported platforms](subjects/supported-platforms.md): On which runtimes, databases and versions of TypeScript Prisma 8 runs, with the oldest supported version, and what an application's `tsconfig.json` has to set. For example, PostgreSQL 15 is the oldest supported version, and Deno isn't supported. The oldest versions of MySQL, MariaDB and SQLite are in ADR 222. How such a minimum may change belongs to "Versions and support", and so does how mature the package for a database is. That packages contain ES modules only belongs to "Packages and layering".
- [Types and values](subjects/types-and-values.md): Which scalar types there are, what they are called, how a value is converted between database and application (codecs), and how values are generated and defaulted. For example: a scalar type is named after what the database stores.

**Undivided Page**

- [Prisma 8 — Architecture Overview](../Architecture%20Overview.md): Decides which way packages may depend on each other, and leads to the guiding principles, which stand in Principles. Explains the control plane and the execution plane, the subsystems, how a migration and a query run, and the folders. The raw SQL shown is old.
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
