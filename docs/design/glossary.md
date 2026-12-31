---
type: Glossary
title: "Glossary"
description: "What each term of Prisma 8 means, and which name documents, commands, error messages and public APIs use for it: the contract, models, queries, the parts of a stack, capabilities, and how a database moves between contracts. It also has rules that belong to a subject, such as how a command names a contract."
x-belongs-to: "/README.md"
---

# Glossary

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

User-facing terminology for Prisma 8. This is the **source of truth** for how we name things in documentation, CLI output, error messages, and public APIs.

Types in the code have the names that the team uses when it speaks, even if two names then aren't symmetrical, such as `ApplicationDomain` and `Storage`.

Where internal terminology currently diverges from the desired user-facing term, the divergence is noted with a refactoring status.

---

## Core Concepts

### Contract

A verifiable agreement between an application and its database. Users author their contract in PSL (Prisma Schema Language) or TypeScript builders — describing models, fields, relations, how they map to storage, and the [capabilities](#capability) that the application requires. The system compiles this into `contract.json` + `contract.d.ts`, which downstream tools (ORM, runtime, migrations) consume. The authored contract definition is the user's source of truth; `contract.json` is a derived build artifact in the same sense as `package-lock.json`.

The application carries its contract and the database is signed with the contract's storage hash and profile hash, making the agreement verifiable at both migration and runtime.

### Schema

The structure of the database itself — tables, columns, indexes, constraints (SQL) or collections and indexes (MongoDB). The schema lives in the database; the contract lives in source code. Prisma 8 manages the schema through migrations that bring the database in line with the contract.

In other ORMs, "schema" often refers to the user-authored model definitions. In Prisma 8, that's the contract. "Schema" refers specifically to the database's actual structure.

### Contract Provider

The part of your config that tells Prisma 8 where your contract source lives and what format it's in. Prisma 8 ships these built-in providers:

| Provider               | Description                              |
| ---------------------- | ---------------------------------------- |
| `prismaContract()`     | Reads the `.prisma` files that match a pattern and begin with `// use prisma-8` |
| `typescriptContract()` | Accepts a TypeScript-defined contract    |
| `prisma7Schema()`, on MongoDB `prisma6Schema()` | Reads the schema of a project on an earlier version of Prisma ([From a source to the files](subjects/data-contract/emitting.md#you-can-start-from-an-existing-database-or-an-earlier-prisma-schema)) |

Configured via the `contract:` property in `prisma.config.ts`.

### Extension

In the wide sense, every part of Prisma 8 that is built on its public interface: the support for each database, the ORM client and the query builders are extensions, too ([Purpose](purpose.md#what-this-project-is)). Usually, and everywhere below, the word has a narrower sense: a component that adds features to Prisma 8 — new data types, database-specific operations, or custom behavior. It is usually installed from an npm package, and a team can also keep one in its own repository. For example, the pgvector extension adds vector search support. Extensions integrate across the full stack: they can extend the contract language, contribute types and operations, and provide runtime behavior. They declare no [capabilities](#capability).

Most packages hold one extension; `@prisma/orm-postgres-contrib` holds one for each trusted PostgreSQL contrib module it supports, under its own entrypoints. A Prisma extension does not declare the PostgreSQL extension its types need. The application declares it in its own contract, for example `extension citext {}`, so the planner creates it in the schema the application chooses and `db sign` checks a database has it there.

Configured via the `extensions` array in `prisma.config.ts`; emitted into the contract under the top-level `extensions` key. Concept-level type names (`ExtensionPackRef`, `ControlExtensionDescriptor`) keep the "pack" vocabulary.

### Library integration

A package that lets a library, such as Better Auth, store its data through the application's client. It is no [extension](#extension), because it adds nothing to Prisma ORM. The library's tables are described by models in the application's contract. See [Library integrations](subjects/extensions/connecting-another-library.md).

### Client

The object with which an application runs its queries, usually called `db`. A function of the package for the database, such as `postgres()`, creates it from the contract. Older documents and the code also call a package that runs queries for the user a client, as in "client activity". The *serverless client*, which `postgresServerless()` creates, holds no database connection itself: each request opens a connection with its `connect`, and that connection has everything a client has except `connect`. See [Creating and closing a client](subjects/runtime-and-middleware/client.md).

### Dedicated connection

A connection that your code or an extension keeps for certain queries, such as those of one user, until their work is done. Your code can take one from the runtime with `connection()`. The extension for Supabase takes one from the pool for each statement or transaction of a user, sets the role and the user on it, and resets it before it gives it back. Settings on such a connection, for example a role, can decide which rows a query returns. So Prisma ORM's cache neither answers a query there nor keeps its result. See [Writing a middleware](subjects/runtime-and-middleware/writing-middleware.md).

### Middleware

An object of hooks that the runtime calls while it runs queries: lifecycle events, which observe every activity, and interceptors, with which it can change a statement, stop it, or answer it, or a whole call of the ORM client, in place of the database. Middleware can inspect statements, enforce limits, collect metrics, or block unsafe operations — without changing how queries are built. Example: the cache middleware, the only one that Prisma ORM brings.

At the framework level, middleware is defined by the `RuntimeMiddleware` interface in `@internal/framework-components`. A middleware can be family-agnostic (runs in any runtime), scoped to a family (`familyId: 'sql'`), or scoped to a target, for which it names both (`familyId: 'sql'` and `targetId: 'postgres'`). Family-specific interfaces (`SqlMiddleware`, `MongoMiddleware`) narrow the plan and context types.

### Activity

One act the runtime's middleware observes: a statement sent to the database (`kind: 'statement'`), a transaction from `transaction()` to its `commit()` or `rollback()` (`kind: 'transaction'`), or an act that a package reports which runs queries for the user, such as a call of the ORM client on a SQL database (`kind: 'orm-call'`; a kind that a package has defined always contains a hyphen). An activity has an `id`, a `kind`, the `annotations` the user put on it, and may have a parent: a statement sent on an open transaction is that transaction's child, and what an ORM call does is beneath that call: its statements, or the transaction in which they run. A savepoint is a transaction beneath another activity, for which `ctx.inTransaction()` is true. Every hook of one activity receives the same context, with `ctx.state(key)` for per-activity state. See ADR 271.

### Lifecycle event

One of the three hooks every activity has: `activityStarted` when the act begins, `activityEnded` when it ends (`succeeded`, `failed` or `stopped`), and `activityFinalized` when its effects are final. Lifecycle events observe: they cannot replace an activity's result. An error thrown from `activityStarted` fails the activity. One thrown from `activityEnded` reaches the caller if the activity has succeeded, or if the application has stopped reading its rows. It is only logged if the activity has failed, or if it is a transaction that was rolled back because its function has thrown. One thrown from `activityFinalized` is always only logged.

### Interceptor

A hook that can change or stop a statement while the runtime runs it: `beforeCompile` (SQL only) rewrites the query tree, `beforeEncode` can block the statement or change its parameter values, `intercept.onQuery` and `intercept.onExecute` can supply its result instead of running it, and `onRow` sees each row the driver returns. `intercept.onActivity` can supply the result of a whole activity of a package, such as a call of the ORM client. A transaction has no interceptor.

### Finalized

An activity is finalized when its effects are final, and `activityFinalized` reports the outcome: `committed`, `rolled-back`, or `unknown` when the runtime cannot tell whether the writes landed. A statement with no enclosing transaction is finalized right after it ends; one inside a transaction is finalized when the transaction ends, with its outcome, or when a savepoint around it is rolled back, as `rolled-back`. A statement whose rows are still being read at that moment is finalized when the reading ends.

### Plan

What Prisma ORM writes down before it runs a query or changes the schema, and then carries out exactly so. You, an agent or a tool can read it beforehand. A finished plan never changes.

- **For a query,** it describes exactly one statement. A call of the ORM client that needs several statements has a plan for each.
- **For a change to the schema,** it is usually a [migration](#migration-noun): files in your repository with the operations that change the database. `db update` makes a plan without writing a migration, and runs it at once. It asks before a loss of data and before it removes row-level security, unless the [policies](subjects/migrations/policies.md) of the database permit or forbid this. With `--dry-run`, it only shows the plan.

Where code or a document about queries says *plan*, it means the first of these, the compiled form of a query: the query payload, its parameters, and metadata. The code calls the plan of a change to the schema a `MigrationPlan`. Middleware operates on the plans of queries, not raw queries. Such a plan has two levels. The *query plan* is what a query surface builds. The runtime lowers it into the *execution plan*, which is what the driver sends. Each family has its own types for both: on SQL, `SqlQueryPlan` carries the query as a tree and `SqlExecutionPlan` the SQL text and its parameters. On MongoDB, `MongoQueryPlan` carries a typed command and `MongoExecutionPlan` the command in the form that is sent.

### Adapter

The part of a [target](#target) that writes statements in the language of the database. For SQL targets, it translates queries into the correct dialect. On MongoDB, it writes the command that the driver sends. An adapter provides no [capabilities](#capability): the target says what each database version provides, and the driver what its connection provides.

### Driver

The part of a [target](#target) that connects to the database. It wraps a library, such as `pg` for PostgreSQL or `mongodb` for MongoDB, and manages connections and transactions. Most users configure a driver once and don't interact with it directly.

### Target

The component of the Prisma ORM stack that provides support for one database — Postgres, MySQL, MongoDB, etc. In full, it is called a *database target*. Its npm package is the [target package](#target-package). Each target belongs to a family (e.g., Postgres is a SQL target; MongoDB is a Mongo target) and supports a specific set of capabilities.

### Target descriptor

The part of a [target](#target) that describes the database: its types, the kinds of objects in it, its migrations, and the [capabilities](#capability) of each version. The other parts are the [adapter](#adapter) and the [driver](#driver). See [Databases](subjects/databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver).

### Target package

The npm package that provides a target, such as `@prisma/orm-target-postgres`. It is one of the platform packages. An application lists it so that it holds one copy, and normally imports from the [facade](#facade) and not from it ([ADR 329](../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

### Facade

The package an application's code imports Prisma from, named after the facade design pattern. There is one for each database, such as `@prisma/orm-postgres` for PostgreSQL.

A facade puts the framework, the family, the target, the adapter and the driver together, so that an application starts with one call, and it re-exports what application code imports, apart from a few classes of the database library, such as `Pool` of `pg`. It is not a [target package](#target-package).

An application's `package.json` lists the facade and, beside it, the [platform packages](#platform-package) the facade is built from ([ADR 329](../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

### Platform package

One of the packages extension authors build against: `@prisma/orm-framework`, `@prisma/orm-toolchain`, `@prisma/orm-family-*` and `@prisma/orm-target-*`. An application lists the ones its facade names as peer dependencies, so it holds one copy of each (a monorepo whose applications are on different Prisma versions can still get two; see [ADR 329](../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md#consequences)), but application code normally imports from the facade and the extensions. It imports from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, in code that does the work of an extension, or if it replaces a part, such as the adapter ([Prisma ORM's npm packages](subjects/packages-and-layering/npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)).

### Maturity level

How finished a package or a function is. There are four levels: Early Access, Preview, Release Candidate and Generally Available (GA). "Below GA" means any of the first three. Only what is GA is kept compatible within a major version.

A package's level shows in its version. `8.3.0` is GA. `8.3.0-ea.0`, `8.3.0-preview.0` and `8.3.0-rc.0` are below GA.

A function that is below its package's level has the level at the start of its name: `ea_search`, `preview_search`, `rc_search`.

No other word, such as "experimental" or "unstable", is used for something that is not finished. See [Versions and support](../oss/versioning.md#maturity-levels) and [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md).

### Release number

The first two parts of a version, which every package of one release shares. Release `8.3` publishes every package at `8.3`, and the last part of the version belongs to each package: `8.3.1` for one, `8.3.0-ea.2` for another. See [Versions and support](../oss/versioning.md#version-numbers).

### Root version

The `version` in the repository's root `package.json`. It names the release a commit belongs to, and it decides what the publish workflow publishes.

- For release 8.0 it is `8.0.1`.
- For every later release it is the [release number](#release-number) with patch 0, such as `8.3.0`.

It is not the version of every published package. Those come from the release plan. See [Releasing](../oss/releasing.md#the-root-version-decides-what-is-published).

### Init contribution

What a facade tells `prisma orm init`: the default export of its `init` entrypoint, typed `InitContribution`. It holds the starter contract, the `db.ts` and `.env.example` text, the driver packages, the quick reference and an optional server probe. Unlike a descriptor's contributions, no stack aggregates it; `init` loads it from the one facade the user chose. `contract infer` also reads its `starterContract`, to recognise the untouched starter `init` wrote, so changing the starter affects `infer` too. See [ADR 325](../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md).

### Family

A category of databases that share fundamental characteristics. SQL is a family — Postgres, MySQL, and SQLite are all SQL targets that share concepts like tables, columns, and joins. MongoDB is its own family (not a target under a generic "document" family). Prisma 8 defines shared behavior at the family level so individual targets only need to handle what's specific to them.

### Framework Component

The umbrella term for the five kinds of building blocks that make up a Prisma 8 configuration: **family**, **[target descriptor](#target-descriptor)**, **adapter**, **driver**, and **extension**. Each framework component follows the same structural pattern: a `ComponentDescriptor` (declarative metadata — identity, version, type imports) plus plane-specific descriptor and instance types (see [Descriptor](#descriptor), [Instance](#instance) in the Architecture section).

Framework components are composed into stacks via `create*Stack()` functions. The framework-components package (`@internal/framework-components`) owns the base types and assembly logic that operate on framework components generically, without knowing which family or target they belong to.

### Contract IR

The [contract](#contract) in memory, as a tree of frozen class instances, while `contract.json` is the same contract on disk. It isn't a second representation with a content of its own: authoring produces it directly, validation and emission work on it, and reading `contract.json` back gives it again without loss. `contract.json` has no trace of the source from which it was made. What a target adds to its instances only for behavior at run time isn't written to the file. See [ADR 182](../architecture%20docs/adrs/ADR%20182%20-%20Unified%20contract%20representation.md).

### Emission

The process of generating `contract.json` and `contract.d.ts` from a Contract IR. The emitter validates the IR, computes hashes, resolves type imports from the control stack, and returns the texts of the two files. It reads and writes no files itself: its caller, such as the command line, does. Emission is a control-plane concern — it runs at build time, not at runtime. The control plane orchestrates emission through `ControlFamilyInstance.emitContract()`.

---

## Domain Modeling

### Aggregate Root

A model that owns its own storage unit (table or collection), is no [variant](#variant), and serves as an ORM entry point. In the contract, aggregate roots are declared in the `roots` section. Models not in `roots` are only reachable through a parent — either via an embedded relation or as a polymorphic variant. The SQL ORM client also offers each variant as a collection, which is the base's collection narrowed to the variant ([ADR 353](../architecture%20docs/adrs/ADR%20353%20-%20A%20variant%20model's%20collection%20is%20its%20base%20narrowed%20to%20the%20variant.md)).

### Model (Entity)

A data description with unique identity and a lifecycle. Models appear in the contract's section `domain`, under their namespace. Each model has one canonical storage location — either its own table/collection (aggregate root) or inside another model's storage (embedded). A [variant](#variant) is stored with its base: in the table or collection of the base, or, on SQL, with the fields that it adds in a table of its own, which is joined with that of the base. The distinction from value objects is identity: two Posts with the same title are still different Posts.

### Value Object

An object defined entirely by its field values, with no separate identity. Two instances with the same values are interchangeable — an Address with the same street/city/state is the same Address regardless of which User it belongs to. This is the key distinction from models (entities), which have identity independent of their fields.

In the contract, a value object is an entity of the storage part, with a name of its own, because its fields are the keys that every row or document stores: a change to them changes the storage hash. A field refers to it by its full coordinate. It has no entry point for queries and no referential integrity. See [ADR 178](../architecture%20docs/adrs/ADR%20178%20-%20Value%20objects%20in%20the%20contract.md) and [ADR 309](../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md).

### Owner

A domain-level property on a model declaring aggregate membership. If Address says `"owner": "User"`, it means Address is a component of User's aggregate — its data is co-located within User's storage (embedded document in MongoDB, JSONB column in SQL). Owned models don't appear in `roots` and have no independent storage unit (they may still include `storage.relations` for nested owned children). The parent's `storage.relations` maps the relation to its physical location. See [ADR 177](../architecture%20docs/adrs/ADR%20177%20-%20Ownership%20replaces%20relation%20strategy.md).

### Relation

A connection between two models in the contract. Relations are plain graph edges: they declare `to` (target model), `cardinality` (`1:1`, `1:N`, `N:1`, or `N:M` through a table between the two), and optionally `on` (join details for referenced relations). Relations carry no storage annotations — whether the target model is co-located or independent is determined by whether it has an `owner` property.

### Discriminator

The field on a base model that distinguishes between variant shapes in a polymorphic model. The contract records the field name and the possible values: e.g., `"discriminator": { "field": "type" }` with variants mapping to values like `"bug"`, `"feature"`.

### Variant

A specialized model distinguished by a discriminator value. Variants appear in the contract's section `domain` as sibling models, each with a `base` property pointing back to the base model. Variants carry only their type-specific fields; shared fields live on the base. In the SQL ORM client, a variant's collection, such as `db.orm.public.Bug`, has both: it is the base's collection narrowed to the variant.

### Base (Model)

The model that a variant specializes. Chosen over "parent" or "superclass" to describe a structural relationship without implying OOP inheritance semantics. The contract says "Bug's base is Task" — a domain fact about the data, not a statement about class hierarchies.

### Specialization / Generalization

The terminology used instead of "inheritance" or "subclassing" for polymorphic models. A variant *specializes* a base model (adds type-specific fields). A base model *generalizes* its variants (captures shared structure). This framing describes data relationships without OOP baggage.

---

## Query Surfaces

### Query Builder

A type-safe interface for constructing queries that compile to plans. Each query builder is subject to the **one-query-one-statement rule**: a query in a builder is always exactly one statement. The query builder for SQL databases composes a SQL statement from tables and columns, via chained method calls (`db.sql.public.users.select(...).limit(...).build()`). The one for MongoDB builds aggregation pipelines and writes to one MongoDB collection. See [Queries](subjects/queries.md).

> **Divergence:** Currently named "query lane" / "lane" in code and architecture docs. The desired user-facing term is "query builder". **Status: pending refactor.**

### Raw SQL

SQL that the user writes as text: a whole statement with `db.raw.sql`, or a piece of a query with `fns.raw`. It is for what is clearest in SQL, or what the query builder can't express. It isn't a query builder. A raw statement is a plan like any other, and goes through the same middleware as queries from the builder and the ORM client. See [Queries](subjects/queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql).

### ORM Client

A higher-level query interface that coordinates multiple queries on your behalf. Unlike query builders, the ORM client is **not** bound by the one-query-one-statement rule — a call such as `.include(...).all()` may issue several queries behind the scenes to load related data. Its methods stand on a [Collection](#collection): queries are chained, such as `.where(...).all()`, and there is no `findMany`.

### Collection

The primary ORM abstraction for querying a model. On SQL databases, each model has a `Collection`, also a variant (e.g., `db.orm.public.User`). On MongoDB, each aggregate root has one (e.g., `db.orm.users`). Collections use immutable fluent chaining — each method call (`.where()`, `.include()`, `.limit()`) returns a new Collection with accumulated state. Nothing executes until a terminal method (`.all()`, `.first()`) compiles the state into a family-specific query plan. The Collection interface is shared across families; only the terminal compilation differs. See [ADR 175](../architecture%20docs/adrs/ADR%20175%20-%20Shared%20ORM%20Collection%20interface.md).

### Runtime types (SQL)

The SQL family has four types for "something that runs statements". The first three form a chain, from the most members to the fewest; the ORM's `RuntimeQueryable` sits beside the chain, not below it. In `ClientRuntime`, "client" means the object `postgres()`, `mysql()`, `mariadb()` or `sqlite()` returns, as in `PostgresClient`, not the runtime subsystem's sense of code that calls the runtime on the user's behalf.

| Type | Module | What it is |
| --- | --- | --- |
| `Runtime` | `@prisma/orm-family-sql/runtime` | The runtime as its owner sees it. It adds `close()`, `prepare()` and `telemetry()` to `ClientRuntime`. Only code that creates a runtime holds one. |
| `ClientRuntime` | `@prisma/orm-family-sql/runtime` | The runtime a client hands out with `db.runtime()` and `db.connect()`, to code that runs work on it but does not own it: `query`, `execute` and `connection()`. The client closes it, through `db.close()`. |
| `RuntimeQueryable` | `@prisma/orm-family-sql/runtime` | Any queryable: a runtime, a connection or a transaction. It runs statements and has no `connection()`. |
| `RuntimeQueryable` | `@prisma/orm-family-sql/orm-client` | What the ORM accepts as its `runtime`: anything that runs statements, with optional `connection()` and `transaction()`. A different type from the runtime module's, with the same name. |

See [Runtime & Middleware Framework](../architecture%20docs/subsystems/4.%20Runtime%20%26%20Middleware%20Framework.md), "Shutdown".

---

## Architecture

### Plane

One of three isolation zones that split the system by lifecycle phase. Code in the control plane and code in the execution plane never import from each other, and code in the shared plane imports from neither. Some packages belong to both the control and the execution plane, such as an adapter, which has a separate entry point for each of the two. See [Packages and layering](subjects/packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code).

| Plane | Phase | Concern |
| --- | --- | --- |
| **Control plane** | Build / migration time | Authoring contracts, emitting artifacts, planning and running migrations, verifying database state |
| **Execution plane** | Runtime | Validating contracts, building and executing query plans, ORM, middleware |
| **Shared plane** | Both | What both others need, such as the types of a contract and the code that validates one |

The control plane produces artifacts (contract JSON, `.d.ts`, migrations); the execution plane consumes them. Both planes share types from the shared plane but never import across the control/execution boundary.

### Control client

The object with which a TypeScript program does the work of the commands on a database, such as updating, migrating or verifying it. The program creates it with `createControlClient`, and passes the packages for its database and the contract. It isn't the [client](#client), with which an application runs its queries. See [Command line](subjects/command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands).

### Error code

The name by which programs recognize an error, such as `MIGRATION.HASH_MISMATCH`. It consists of a namespace, which says in which kind of work something went wrong, and a name. In what is Generally Available, it stays the same within a major version. See [Errors](subjects/errors.md#programs-compare-an-errors-code-and-never-its-text).

### Finding

A problem that a command was asked to look for and has found, such as a column that `db verify` misses in a database. It is a part of the command's result and no error, and has the same fields as one. In JSON, findings stand in the list `diagnostics`. See [Errors](subjects/errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract).

### Descriptor

A declarative, immutable object that describes *what* something is and *what it provides*, without carrying mutable state. Descriptors are configuration inputs — they declare identity and contributions so that the framework can compose them without executing anything. Only runtime driver and runtime adapter descriptors have a `capabilities` member, and every adapter's list is empty ([Capability](#capability)).

The pattern is used throughout Prisma 8, not only for [framework components](#framework-component). For example, codec descriptors declare type mappings and encoding/decoding behavior. The most prominent use is in framework components, where each component kind has a base descriptor (`FamilyDescriptor`, `TargetDescriptor`, `AdapterDescriptor`, `DriverDescriptor`, `ExtensionDescriptor`) plus plane-specific extensions (`ControlFamilyDescriptor`, `RuntimeTargetDescriptor`, etc.) that add factory methods for creating instances.

Descriptors are typically exported as singleton const values (e.g., `mongoFamilyDescriptor`, `postgresTargetDescriptor`).

### Instance

A runtime object created from a descriptor via a factory method (typically `create()` on the descriptor). Instances carry state and behavior specific to one plane — a `ControlFamilyInstance` knows how to emit contracts and run migrations; a `RuntimeAdapterInstance` knows how to encode/decode values and lower queries to a target dialect.

Instances are created during stack assembly or instantiation, not imported directly.

### Stack

A composition of [framework components](#framework-component) for a given plane. A stack carries pre-computed aggregations of the contributions from all its components (type imports, renderers, authoring contributions, etc.), so downstream code can consume the combined result without knowing which component contributed what.

Each plane has its own stack type:

| Stack | Plane | What it carries |
| --- | --- | --- |
| `ControlStack` | Control | The component descriptors and their aggregated contributions (type imports, renderers, extension IDs, authoring contributions) needed for contract emission and migration |
| `ExecutionStack` | Execution | Runtime descriptors (target, adapter, driver, extensions), ready for instantiation |

> Use `createControlStack()` from `@internal/framework-components/control` to build a `ControlStack`.

---

## Infrastructure

### Capability

A specific feature that a database version or a connection **provides** and a contract **requires** (e.g., `RETURNING` clauses, interactive transactions). Capabilities are your contract's dependencies. You write the list where you write the contract, from the lists Prisma exports: `requiredCapabilities: [...postgres17, ...postgresDriver]` on PostgreSQL, `[...mysql8_4, ...mysqlDriver]` on MySQL, `[...mariadb10_11, ...mariadbDriver]` on MariaDB, `[...sqlite3_39, ...sqliteDriver]` on SQLite 3.39 or newer, and `[...sqlite3_38, ...sqliteDriver]` on SQLite 3.38. A contract written in PSL lists them in its `capabilities` block, where the same lists are [supplied mixins](#supplied-mixin): the block holds `+postgres17` and `+postgresDriver`. Until Prisma 9.0 it may list them in the config instead, beside the path, but not in both places. Each key says who provides it: `db.returning` the database, `conn.interactiveTransactions` the connection. `contract.json` stores the list as `requiredCapabilities`, sorted and without duplicates. Signing a database checks that it provides the `db.` capabilities the contract requires, and creating a client checks that its connection provides the `conn.` ones, so you find out about a missing capability before any query runs. A feature whose capability your contract does not require is unavailable until you add it to the list. A database that lacks a capability is not drift: no change to its tables can add it, so it is reported as its own failure, with no advice to update the database.

### Mixin

A named set of block members in PSL, written once and included in any number of blocks of one kind with `+<Name>`. It is declared with the keyword of the blocks it is for, as in `model mixin Timestamps { … }` or `capabilities mixin MyCapabilities { … }`. The contract is the same as if each member had been written where the mixin is included. A member provided twice is an error. See [ADR 269](../architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md).

### Supplied mixin

A [mixin](#mixin) that a contract source provides, not one the schema declares. Each SQL database package supplies the capability lists it exports, under the same names, so a `capabilities` block can include `+postgres17` or `+mysqlDriver`. It is a name, its keys and a one-line description, with no schema text. An inclusion reaches it only when the schema declares nothing of that name. Supplying a mixin adds nothing to a contract: a contract requires only what its `capabilities` block names. See [ADR 269](../architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md).

### Codec

Handles the translation between JavaScript values and database values. When you read a timestamp from the database, a codec converts it to a JavaScript `Date`; when you write it back, the codec converts it the other way. Extensions provide codecs for specialized types like vectors or geometries. A codec belongs to one [data type](#data-type), which can have several: they differ in the value that the application gets. A codec also declares, by its [traits](#trait), which operators queries offer. It reads what the driver passes on. On SQL databases, it never relies on what the driver's library makes of a value.

### Data type

The type of a value that Prisma ORM stores or passes to the database. Most are types of the database itself, such as `pg/numeric`. A data type owns its name in the database, its parameters, its values with their form in the contract, and its [casts](#cast). It belongs to the target or the extension that brings it. The one exception is `sql/expression`, which belongs to the SQL family. See [Types and values](subjects/types-and-values.md).

### Cast

A conversion that a [data type](#data-type) declares for values of another type which it takes. It is applied to values that are written in a contract source, such as a default, and not to those of queries. A cast that the [adapter](#adapter) writes into SQL is something else.

### Tag

The word before a text in backticks or quotes that names the [data type](#data-type) of the text in a Prisma schema, as in `` date`2027-03-14` ``. The tag `sql` stands before raw SQL, such as an expression that the database computes.

### Trait

Something that can be done with the values of a [codec](#codec), such as comparing or ordering them. Queries offer an operator that needs a trait only for a codec that declares it. There are five: `equality`, `order`, `boolean`, `numeric` and `textual`.

### Enum

A list of the values that a field may have, each with a name for the application. It is no type of its own, but restricts a column of an ordinary type. What enforces it depends on the database, on PostgreSQL a check constraint. The *value set* is the list of its stored values in the section `storage`, to which columns refer. A *native enum* is a type of PostgreSQL's own. See [Enums and structured data](subjects/types-and-values/enums-and-structured-data.md).

### Generator

The part of the client that makes a value which a write leaves out. The model names a function, such as `uuid(7)`, and the contract names the generator that it stands for, here `uuidv7`. See [Generated values](subjects/types-and-values/generated-values.md).

### Raw column

A column of a type that no target and no extension of the application knows, written with `Raw` and the name that the database prints for the type. Prisma ORM creates and verifies it, and passes its values through.

### Convenience type

A type, in PSL or the TypeScript builder (`type.DateTime(...)`), named for what a field means in the application, such as `DateTime`, `Date`, `Time` or `Duration`, that becomes exactly one explicit type. Optional arguments choose which, with defaults. The contract stores only the explicit type. See ADR 279.

### Explicit type

A type, in PSL or the TypeScript builder, that fixes one codec, so it fixes both the column type and the value the application reads. It is named after the database (ADR 257). An explicit type that a convenience type chooses is named after what stores it, with a suffix for the kind of value: the database's column type where the database has one (`TimestamptzTemporal`, `TimestamptzJsDate`), else the target's data type (SQLite's `DateString`, stored as text). It leaves the suffix off only when its column type has one codec and its bare name is not a convenience name, as PostgreSQL's `Timetz`. See ADR 279 and ADR 315.

### Prisma contract space

The [contract space](../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md), named `_prisma`, for the tables Prisma keeps for itself in a database: the [contract signatures](#contract-signature), the [ledger](#ledger) and, on PostgreSQL, the [contract store](#contract-store). The target package carries its contract and migrations. A command that changes a database (`db init`, `db update`, `db migrate`, `db sign`) reads the Prisma contract space's own signature, brings the space up to date from the installed package, and only then reads the other spaces' signatures, so these tables are always in a form the installed release can use, and the user runs no extra command. Every target does this; on MongoDB the records are collections. It is never copied into the user's repository and is not listed among their spaces. On PostgreSQL the tables are in the schema `prisma`. See [ADR 339](../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md).

### Contract signature

A small record stored in the database that says which contract a contract space was last signed with: the space's storage and profile hashes, when it was signed, and the invariants it records. Before a migration runs, `db migrate` compares the contract signature with the contract from which the migration starts, and stops if they differ. When an application first uses a SQL database, the runtime compares the signature with the application's contract, and only warns. This catches a database and an application that have drifted apart, for example when a migration ran but the application was not redeployed. There is one signature per contract space; `db sign` and the migration runner write it. On PostgreSQL each is a row of `prisma.signatures`, on SQLite, MySQL and MariaDB a row of `prisma_signatures`, and on MongoDB a document of the collection `prisma_signatures`. A signature records a space's contract, not the database's policies: those are the [database config](#database-config), kept in `prisma.config` on PostgreSQL and `prisma_config` on the other targets, and read apart from the signatures on every target. Formerly *marker*. Not a cryptographic signature, nor a function or attribute signature.

### Database Config

The settings a database records for itself as a whole, one record per database, apart from every contract space's [contract signature](#contract-signature). Today it holds one setting, the database's policies: its [change policy](#change-policy) and [data protection policy](#data-protection-policy). On PostgreSQL it is the one row of the table `prisma.config`, on SQLite, MySQL and MariaDB the one row of `prisma_config`, and on MongoDB the one document of the collection `prisma_config`. A family reads it with `readDatabaseConfig` and names where it is kept, for messages, with `databaseConfigLocation`. Not the project's config file, `prisma.config.ts`. See [ADR 320](../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md).

### Change Policy

The strategies a database may be changed by, recorded in the database's [database config](#database-config) (`prisma.config` on PostgreSQL, `prisma_config` on the other targets): `migrate` (walk the migration graph with `db migrate`) and `reconcile` (plan and apply the difference to a contract with `db update` or `db init`, or sign the database with `db sign`). A database that changes only through reviewed migrations, such as production, records `["migrate"]`; a database that records nothing permits both. `db init`, `db update` and `db sign` refuse a database whose change policy lacks `reconcile`, and `db migrate` refuses one whose change policy lacks `migrate`, with `MIGRATION.CHANGE_POLICY_FORBIDS`. A [ref](#ref-contract-ref) declares the change policy its database should have; see [data protection policy](#data-protection-policy) for how declared and recorded policies are kept in agreement. Unrelated to [control policy](../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md), which says whether Prisma 8 may write a given database object. See [The change policy and the data protection policy](subjects/migrations/policies.md#the-change-policy-allows-migrations-db-update-or-both).

### Data Protection Policy

Whether a change to a database may lose data or remove row-level security, recorded in the database beside the [change policy](#change-policy) as two settings: `dataLoss` (`data-loss-forbidden`, `data-loss-with-consent`, `data-loss-permitted`) and `accessWidening` (`access-widening-forbidden`, `access-widening-with-consent`, `access-widening-permitted`). `with-consent` is the default and is today's behaviour: `db update` asks before a loss, and a migration carries the consent given when it was planned, for the losses `migration plan` wrote; a loss written by hand into a migration was never consented to. Under `forbidden`, `db update` refuses the change even with `--delete` or `--allow`, `db migrate` refuses a run containing a migration that does it, and `migration plan --to <ref>` refuses to write one when the ref declares it; each fails with `MIGRATION.DATA_PROTECTION_FORBIDS` before anything runs. Under `permitted`, `db update` does not ask. A loss is an operation whose class is `destructive`. `accessWidening` covers disabling row-level security and dropping a policy, on PostgreSQL, and not creating or replacing a policy; the target recognises them from the operation's structure, so one written as raw SQL is not seen. A [ref](#ref-contract-ref) declares the policies its database should have; `db migrate --to <ref>` and `db update --to <ref>` fail with `MIGRATION.POLICY_MISMATCH` when they differ from the database's, and write the ref's policies into the database only when given `--permit-policy-change`. See [The change policy and the data protection policy](subjects/migrations/policies.md#the-data-protection-policy-covers-lost-data-and-removed-row-level-security).

### Namespace

The word has two meanings.

**In a contract,** a group of entities, such as models, tables or collections, with names of its own. It is part of the address of every entity, so `auth.User` and `public.User` are two distinct models. What a namespace is in the database differs by target: a schema on PostgreSQL, a database on MySQL and on MongoDB. A contract for MySQL, MariaDB, SQLite or MongoDB has only one. See [ADR 221](../architecture%20docs/adrs/ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md).

**Of an extension,** a unique name that identifies it. Namespaces keep extensions from colliding with each other and with built-in features. You'll see them in PSL constructor expressions (`pgvector.Vector(...)`) and in the contract (`extensions.pgvector`).

### Naming Mode

Where the name of a database object comes from whose content includes SQL text, such as an index, a check constraint or a policy. Keys and unique constraints are compared by their columns and are in neither mode. An object is **wire-named** when Prisma 8 derives the name (see [wire name](#wire-name)), or **exact-named** when you supply the name and Prisma 8 adopts it verbatim — `map:` on an index, `@@map` on an RLS policy block. The two modes differ in how drift is detected: a wire name commits to the object's content, so its SQL text needs no comparison, while the other properties of an index, such as its columns and type, are still compared; an exact name says nothing about content, so the body is compared byte-for-byte against the database's own reprint.

Naming mode is independent of [control policy](../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md), which answers a different question: whether Prisma 8 may write to the object at all.

### Type implementation

The codecs, data types and `now()` generators that implement a target's types. Code that more than one target's type implementations share, and that depends on no database and no family, lives in `@internal/type-implementations`. See ADR 314.

### Type choice

The declaration a pack contributes for a convenience type: its option arguments with their values and defaults, the arguments it passes on, and a table from each allowed combination of option values to the name of an explicit type constructor. See ADR 279.

### Wire Name

The name Prisma 8 derives for an object it names itself: your prefix, an underscore, and eight hex characters of a hash over the object's content — `user_email_idx_46df9cad`. Because the suffix is content-addressed, an unchanged definition always produces the same name, and a name match shows that Prisma ORM created the object from the same definition. A change made by hand under the same name isn't noticed. Renaming the prefix while leaving the definition alone keeps the suffix, which is how a rename is recognized as a rename rather than a drop and a create. See [ADR 234](../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md).

---

## Migration & Database Lifecycle

Vocabulary that describes how databases move between contracts. The mental-model anchor is **Git**: contracts are like commits, migrations are like patches between them, refs are like branches, and `migrate --to <contract>` is like `git checkout`.

### Migration (noun)

A unit of intent that takes the database from one **contract** to another. On disk, a migration is a directory under `migrations/<space>/` containing `migration.json` (the manifest with `from`/`to` hashes and a content-addressed `migrationHash`), `ops.json` (the operations to execute), and `migration.ts` (the editable authoring surface). Its bookend contracts resolve by hash through the shared content-addressed store at `migrations/snapshots/<hex>/contract.json` — the migration directory itself carries no contract copy.

`migration` is **always a noun** — never a verb. The act of advancing a database is `migrate` (see below).

### Migrate (verb)

The act of advancing a *live database instance* along the migration graph. The canonical command is `prisma db migrate [--to <contract>]`: walks from the contract the database's signature names to the named target contract, executing each migration on the live database. When the target is a [ref](#ref-contract-ref) that declares policies, `migrate` also brings the database to that ref's [change policy](#change-policy) and [data protection policy](#data-protection-policy), with the consent of `--permit-policy-change`. `migrate` never runs a migration backwards: to return to an earlier contract, a further migration leads there.

### Migration Graph

The directed graph of contracts (nodes) connected by migrations (edges). Built by reading every `migration.json` under `migrations/<space>/`. The graph supports path-finding (shortest path from `from` to `to`), divergence detection (multiple reachable leaves), and integrity checks.

### Ref (Contract Ref)

A named pointer at a contract, stored as `migrations/<space>/refs/<name>.json` (`hash`, `invariants`, and an optional `policies` declaring the [change policy](#change-policy) and [data protection policy](#data-protection-policy) its database should have). The contract resolves by its hash through the store at `migrations/snapshots/` ([ADR 240](../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)). Teams usually name a ref after an environment (`production`, `staging`), and `db migrate --to <ref>` takes the database of that environment to the contract that the ref names. The `db` ref records the contract with which the development database was last signed. See [Refs](subjects/migrations/refs.md).

A ref is a specific kind of [contract reference](#contract-reference) — the named, file-backed, persistent kind.

### Statement (migration)

A command-line flag that says what a change between two contracts means: `--rename <old>:<new>`, `--delete`, `--convert` and `--backfill` on `migration plan`, and `--allow` on `db update`. `db update` also takes `--rename`, `--delete` and `--convert` of a variant; it refuses `--backfill` and `--convert` of a field, which need a migration file to fill. A statement names things by the names in the contract source, applies to one planning run, and never enters the contract or its hashes. See [ADR 348](../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md) and [Migration System § Statements](../architecture%20docs/subsystems/7.%20Migration%20System.md#statements). Not to be confused with a SQL statement, which a query sends to the database.

### Invariant

Two different things, which share the word.

- **A data invariant** belongs to a migration. It names a data change, such as a backfill, that the migration performs and declares in `providedInvariants`. A [ref](#ref-contract-ref) lists the invariants its database must have had applied (`{hash, invariants}`), so routing picks a path through migrations that provide them. A ref that names a data invariant no migration provides is a user error, reported with the structured code `MIGRATION.UNKNOWN_INVARIANT`. `prisma migration ref invariant add <ref> <id>` records an id in a ref, and refuses one no migration provides.
- **A code invariant** is a condition Prisma's own code assumes, such as a switch over every known kind. When one breaks, `invariant()` and `assertNever()` throw `InvariantError`, from `@prisma/orm-framework/utils/invariant-error`. That is a bug in Prisma, not a user error: it carries no structured code, and the CLI reports it as a bug to report ([ADR 239](../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

### Ledger

An append-only audit log, per database, of what changed it and when: executed migrations, and the changes that `db init` and `db update` plan themselves, whose rows name no migration. The framework reads the [contract signature](#contract-signature) (not the ledger) for routing decisions; the ledger is for visualization and auditing. One exception: for the [Prisma contract space](#prisma-contract-space), a release that finds the database at a contract it does not know reads that space's ledger rows to learn whether the database has already passed through the release's own form.

### Contract store

The contracts a database keeps, one copy per storage hash: the destination contracts of the migrations applied to it. On PostgreSQL it is the table `prisma.contract`; Prisma's other targets have none. A family that keeps one stores a migration's contract just before that migration's [ledger](#ledger) row, so a failed store never leaves a ledger row. Prisma Studio and the Console read PostgreSQL's table directly, with SQL, to show what each migration changed; a program reads it with the control client's `readContract`. Whether contracts are stored is the project's choice, with `db.ledgerContracts` in `prisma.config.ts`. Not the **snapshot store**, the contract snapshots on disk under `migrations/snapshots/`, which migrations import and the planner reads. See [ADR 344](../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md) and [ADR 240](../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md).

### Drift

Divergence between contract and database. Taxonomy includes drift in the contract signature (missing, corrupt, stale, hash mismatch), schema-level (manual DDL, partial execution, concurrent execution), graph-level (orphan database, no path, path breakage, cycle), transactional, cache/replica freshness, and canonicalization drift.

### Storage Hash

The deterministic hash over a contract's `storage` section. The identity of a *contract* in the migration graph; when the CLI says "hash" without qualification, this is what it means. Formerly `coreHash`.

### Profile Hash

The deterministic hash over the sorted list of capability keys in a contract's `requiredCapabilities` section, such as `db.returning`. The contract signature records it beside the storage hash, and the runtime and `prisma db verify` compare it. A change to the listed capabilities changes it without changing the storage hash, so the change needs no migration; the database is signed again with `prisma db sign`. See [ADR 332](../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md).

### Execution Hash

The deterministic hash over a contract's `execution` section: the defaults the client applies when it writes rows, such as an `id` it generates. It is recorded only in files, never in a database. Nothing compares it; a test in this repository checks only that the rules for computing it do not change within a major version. See [ADR 332](../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md).

### Migration Hash

The content-addressed hash over a migration's `(strippedManifest, ops)`. The identity of a migration as a *physical effect on storage*, independent of cosmetic contract details. Always qualified as "migration hash" in user-facing prose — bare "hash" means the storage hash.

### Contract Reference

The argument grammar for "name a contract" across every flag and positional that accepts one (`db migrate --to`, `db migrate --dry-run --to`, `db update --to`, `db sign [<contract>]`, `migration plan --from/--to`, `migration new --from`, `migration status --to`, `migration ref set`'s second argument). All forms resolve to a contract storage hash:

| Form | Meaning |
| --- | --- |
| `<hash>` or `<hash-prefix>` | Bare hex (6+ chars), matched against contract storage hashes |
| `<ref-name>` | The contract the named ref points at |
| `<migration-dir-name>` | The migration's `to`-contract |
| `<migration-dir-name>^` | The migration's `from`-contract |
| `<migration-dir-path>` and `<migration-dir-path>^` | The same as the directory name and `<migration-dir-name>^`: a path, resolved against the working directory (absolute paths work too), to a directory directly inside the app space's migrations directory, as `migration plan` prints it |

Ambiguity within a namespace (two hashes sharing a short prefix; a hex-named directory colliding with a hash prefix) produces an explicit error with candidate listing — the same rule Git uses for short SHAs. The reserved references `@contract`, `@db` and `@empty`, and which argument accepts which, are in the [contract-reference grammar](../architecture%20docs/subsystems/7.%20Migration%20System.md#contract-reference-grammar).

### Migration Reference

The argument grammar for "name a migration" (used by `migration show <m>`, `migration check <m>`). All forms resolve to a migration package:

| Form | Meaning |
| --- | --- |
| `<hash>` or `<hash-prefix>` | Bare hex (6+ chars), matched against migration hashes |
| `<migration-dir-name>` | The migration directly |
| `<migration-dir-path>` | The same as the directory name: a path to the migration's directory |

The CLI distinguishes contract-grammar input where a migration is expected (or vice versa) with a "wrong grammar" diagnostic naming the right verb-grammar pair.

### `db verify`

A read-only live-database operation that verifies the database satisfies the contract. Shape: `db verify [--schema-only|--signature-only|--strict]`. It reports what it has found as `outcome`: `match`, `signature-mismatch` or `schema-drift`. A difference is a [finding](#finding), and the command then exits with `4`. In JSON, `ok` is `false` only if it couldn't do its work, for example because it can't reach the database. Does not mutate.

### `migration check`

A read-only filesystem operation that verifies on-disk migration packages are internally consistent and the graph is well-formed. Shape: `migration check [<m>]` — per-migration with the argument; graph-wide without. Exit codes: `0` (OK), `2` (PRECONDITION — bad argument or unknown migration), `4` (INTEGRITY_FAILED — one or more checks failed). Which check failed is said by the code:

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

`CHECK_UNREACHABLE_MIGRATION`, `CHECK_DANGLING_REF`, `CHECK_SNAPSHOT_HASH_MISMATCH` and `CHECK_SNAPSHOT_UNPARSEABLE` are app-space on-disk graph and snapshot checks. `CHECK_HASH_MISMATCH` and `CHECK_FILE_MISSING` are reported per package across every contract space (the app space plus extensions). The others are the aggregate, cross-space checks (self-edge plus layout / head-ref / contract / disjointness drift) that run only in the graph-wide form. Does not consult the database.

---

## Terminology Alignment Tracker

Planned refactors to bring internal naming in line with user-facing terminology:

| User-facing term          | Current internal term               | Scope                                                             | Status  |
| ------------------------- | ----------------------------------- | ----------------------------------------------------------------- | ------- |
| extension / `extensions`  | extension pack / `extensions`   | Config property, contract key, docs, CLI output, error messages   | **Done** |
| middleware / `middleware` | plugin / `plugins`                  | Runtime options, types, docs                                      | **Done** |
| query builder             | query lane / lane                   | Architecture docs, package names, internal naming                 | Pending |
| `migrate` (advance DB) / `run` (execute a migration) | `apply` (verb) / `migrationApply` | Control-api method + types, internal naming, docs | **In progress** |
