---
type: Design Doc
title: "Prisma 8 — Architecture Overview"
description: "Decides the guiding principles, such as contract first, thin core and fat targets, explicit over implicit, and that no warning gives advice that the user can't follow. It also decides which way packages may depend on each other. Explains the control plane and the execution plane, the subsystems, how a migration and a query run, and the folders. The raw SQL shown is old."
x-belongs-to: "/design/overview.md"
---

# Prisma 8 — Architecture Overview

> This page is binding as the design of its subject. A detail of the code in it can be out of date. If the product differs from the design, one of the two is wrong: find out which before you change either. It belongs to [Overview](design/overview.md). <!-- recall -->

## Agent-First ORM

Prisma 8 is an ORM designed for software agents. Agents need deterministic surfaces, machine-readable structure, and tight feedback loops. Prisma 8 makes every operation explicit and inspectable so agents—and the humans working alongside them—always know what will happen, why it is safe, and how to adapt it.

This architecture focuses on three outcomes:

- **Deterministic behavior:** Declarative artifacts define every execution path, and verification happens before data is touched
- **Explicit, machine-readable contracts:** The data contract sets the system boundary, describing schema, capabilities, and policies for both queries and migrations
- **Guardrails with frequent feedback:** Authoring tools, PPg, and the runtime surface the intent, validation, and policy impact of each operation before it can cause drift

Prisma 8 also addresses the largest weakness in Prisma 7: a monolithic, tightly coupled codebase. By modularizing responsibilities, new behaviors are introduced by composing modules and extension packs instead of patching core implementation.

## Guiding Principles

### Contract-first
The contract is the center of gravity. A single canonical `contract.json` defines what exists, what’s allowed, and what’s expected. Both planes ingest the same deterministic data. The control plane verifies `storageHash` and `profileHash` against the database's contract signature before acting; the SQL runtime compares the `storageHash`, and the `profileHash` when the contract has one, once, on its first use of the database, and warns on a difference. Contracts carry no executable logic; they are data that gates execution (ADR 006, ADR 010, ADR 021)

### Plans are the product
We don’t execute intent directly; we compile it into immutable Plans. Every query plan lowers to one statement for predictability, and every migration is a contract→contract edge with verifiable pre and post conditions. Plans are hashable, auditable, and portable across environments (ADR 002, ADR 003, ADR 001, ADR 011)

### Thin core, fat targets
Keep the core small and stable—contracts, plan model, runtime lifecycle, and policy surfaces—while targets, adapters and extension packs carry dialect logic. A contract lists the capabilities it requires: signing checks that the database's version provides the contract's `db.` capabilities, and the client checks its connection against the contract's `conn.` capabilities. So behavior that differs by database is explicit and swappable without touching core (ADR 005, ADR 112, [ADR 335](architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md))

### The framework provides affordances; targets implement specifics
The framework's job is to encode behaviour as *affordances* — interfaces, abstract base classes, shape constraints, SPI contracts (`IRNode`, `Namespace`, `Storage`, `ContractSerializer`, `SchemaVerifier`, `AuthoringContributions.entities`). Targets fill in *specifics* — rendering, dialect quirks, native types, target-only kinds. A target author who reaches for an affordance falls into the framework's intended shape by construction; the framework never branches on target identity, never carries target-shape fields on framework types, and never implements behaviour the target should implement. The three-layer polymorphic IR (framework interface → family abstract base → target concrete classes) and the entities contribution mechanism are the structural reifications of this principle. See [the contract's class hierarchy](architecture%20docs/subsystems/1.%20Data%20Contract.md#in-memory-representation-polymorphic-ir-class-hierarchy) and [ADR 185](architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md).

### Familiar with one target, fluent in another
Because every target consumes the same framework affordances, a developer fluent in one target reads any other target the same way. Learning the second target is learning its *specifics*, not a new architecture: the verifier interface is the same shape across SQL and Mongo families; the hydrator dispatches the same way; the namespace mental model carries even though the underlying object differs (Postgres `schema`, MySQL `database`, Mongo `db`). The framework's affordances produce a common form; the targets fill in their content. This is what makes ecosystem extensibility scale — third-party targets (Cockroach extending Postgres, MongoDB Atlas extending Mongo) inherit the form without inventing a new architecture.

### Domain-first surfaces
User-facing APIs speak in application-domain terms — models, fields, relations, identity — not in storage terms. Database-specific details (table names, column types, index configurations, FK constraint names) are available but secondary: they appear in explicit overlay stages or target-specific packs rather than being interleaved with domain intent. This keeps contracts readable as domain documentation and portable across targets (ADR 178, ADR 172)

### Explicit over implicit
No hidden multi round-trips, fallbacks, or adapter heuristics in a lane: each Plan is one statement. Strategies are chosen explicitly via hints, annotations, and capability checks. The ORM client's own calls may run several statements, such as a write that touches several tables, or one query per relation when the contract lacks the capabilities for a one-query include (ADR 164). Outside the ORM client's own calls, multi-step behavior is expressed as explicit pipelines or transactions (ADR 003, ADR 012, ADR 018)

### Compose, don’t configure
Behavior comes from adapters, extension packs, and runtime plugins, not global flags or magic modes. The ORM is optional and builds the same relational AST the query builder does (ADR 015; ADR 164 for how it runs a call); packs contribute codecs, functions, and ops without changing core implementation (ADR 112), and middleware observes and intercepts what the runtime does (ADR 271)

### Modular, composable packages
All packages are modular and composable with strict tree‑shakability: only imported components end up in the bundle. Exports are curated and side‑effect free with named, per‑module entry points. We ship ESM‑compatible packages and TypeScript source to maximize modern bundler support and DX.

### Feedback before execution
Fast, targeted feedback at authoring, planning, and execution time. Offline artifact checks in CI and contract signature checks catch risks early and explain what to fix. The SQL runtime's contract signature check only warns; `prisma db verify` in the deploy is what stops on a mismatch (ADR 021, ADR 333)

### Advice the user can follow
Prisma gives no warning whose advice the user it reaches can't follow. Nothing they do would make it go away, and it teaches them to ignore the warnings that matter. An error is still reported. So is a fault the user can deal with in another way: the warning then names that way. Prisma also still says what it left out or could not check, because the user would otherwise take the result for complete. A warning that only states a fact and advises nothing, such as a difference in an `observed` object, is still given ([ADR 224](architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md))

## Architecture at a Glance

Prisma 8 is organized around two planes that share the contract, including the capabilities it requires

- **Control Plane** (build time): authoring, planning, verifying, and applying contract changes
- **Execution Plane** (runtime): authoring, validating, and executing query plans against live data

Both planes operate on the same shared artifacts (produced and consumed via a small Common "shared" plane):

- **Data Contract:** Generated from PSL + TypeScript builders + extension manifests and distributed as JSON alongside TypeScript definitions, including `storageHash` and optional `executionHash` for execution defaults
- **Required capabilities:** The contract lists the capabilities it requires in `requiredCapabilities`, and its `profileHash` covers that list alone ([ADR 332](architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). `prisma db sign` and the migration runner write the same `profileHash` to the contract signature, after checking that the database's version provides the contract's `db.` capabilities ([ADR 335](architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md), ADR 021)
- **Plan Factories:** Compile declarative inputs into deterministic plans with hash-stamped metadata (DSL, ORM, Raw SQL, TypedSQL)
- **Middleware:** Hooks that applications and extensions register on the runtime to observe or change execution
- **Signature and ledger:** Contract signature storing `storageHash` and `profileHash` plus an append-only ledger of applied edges for verification and audit (ADR 021, ADR 001)

### Diagram — System map

```mermaid
flowchart LR
  subgraph Shared
    C[contract.json]
    Prof[Required capabilities
    profileHash]
    Mk[(Contract signature + Ledger)]
  end

  subgraph "Control Plane"
    Auth[Authoring
    PSL/TS + Packs]
    Plan[Planner
    contract diff → edges]
    Run[Runner
    idempotent ops + checks]
  end

  subgraph "Execution Plane"
    QF["Plan Factories
    DSL | ORM | Raw | TypedSQL"]
    RT[Runtime
    middleware hooks]
    Adp[Adapter
    lower/execute]
    Cd[Codecs
    branded types]
  end

  C --> Plan
  C --> QF
  Plan --> Run
  Run --> Mk
  QF --> RT
  RT --> Adp
  Adp --> RT
  RT --> Cd
  Prof --> RT
  Prof --> Plan
  Mk --> RT
```

## Subsystems Index

Quick links to detailed subsystem specifications:

- [Data Contract](architecture%20docs/subsystems/1.%20Data%20Contract.md) — Canonical contract (`contract.json`) and types; hashing, capabilities, and contract signature verification
- [Contract Emitter & Types](architecture%20docs/subsystems/2.%20Contract%20Emitter%20&%20Types.md) — PSL/TS parsing, canonicalization, hashing, and `.d.ts` surface
- [Query Lanes](architecture%20docs/subsystems/3.%20Query%20Lanes.md) — Authoring surfaces (SQL DSL, raw SQL, ORM, TypedSQL) compiling to unified Plans
- [Runtime & Middleware Framework](architecture%20docs/subsystems/4.%20Runtime%20&%20Middleware%20Framework.md) — Execution pipeline, hooks, and middleware
- [Adapters & Targets](architecture%20docs/subsystems/5.%20Adapters%20&%20Targets.md) — Adapter SPI for lowering, and who declares which capability
- [Ecosystem Extensions & Packs](architecture%20docs/subsystems/6.%20Ecosystem%20Extensions%20&%20Packs.md) — Pack model, function/operator registry, and branded codecs
- [Migration System](architecture%20docs/subsystems/7.%20Migration%20System.md) — Contract→contract edges, planner/runner, checks, and idempotency
- [CI Integration](architecture%20docs/subsystems/8.%20CI%20Integration.md) — Offline artifact verification, deploy preview, and CI flows
- [MongoDB Family](architecture%20docs/subsystems/10.%20MongoDB%20Family.md) — Mongo-specific contract, query, and runtime path
- [CLI](architecture%20docs/subsystems/11.%20CLI.md) — the `orm` command family's distribution, command surface, init flow, and programmatic API
- [Error Handling](Error%20Handling.md) — Shared taxonomy (failures vs operational errors vs bugs) and boundary conversion patterns

## Control Plane — Self-Verifying Change

**Authoring**

- Contract authors update PSL or TypeScript builders
- Extension packs contribute operations, codecs and code hooks; they declare no capabilities

**Planning**

- Planner computes graph edges between contract revisions
- Each migration edge produces an immutable plan `{ edgeId, fromHash, toHash, ops, tasks, preconditions, postconditions }`

**Verification**

- `migration check` verifies artifact and graph integrity offline; diffing runs against on-disk contract snapshots, never a shadow database
- Pre- and post-checks and policy checks run at apply time
- Before it applies a contract space's migrations, the runner checks that the database's version provides that space's `db.` capabilities. A command first updates the Prisma contract space, so a refusal for the other spaces leaves that update in place ([capabilities reference](reference/capabilities.md#where-each-check-happens))

**Execution**

- Runner executes operations idempotently
- Drift detection ensures the database's contract signature matches the expected `from` hash

**Feedback loop**

- Postconditions verify effects; PPg ledger records contract hashes and applied migrations
- Failures emit diagnostics tied back to contract statements or extension hooks

### Diagram — Migration plan and apply

```mermaid
sequenceDiagram
  autonumber
  participant Author as Author
  participant Planner as Planner
  participant Runner as Runner
  participant DB as Database
  participant Contract signature as Signature + Ledger

  Author->>Planner: Edit contract H0→H1
  Planner-->>Author: Edge{fromHash,toHash,ops,pre,post}
  Author->>Runner: Apply(edge)
  Runner->>DB: Acquire advisory lock
  Runner->>DB: Run ops with pre/post checks
  DB-->>Runner: Success
  Runner->>Signature: Update storageHash/profileHash, write ledger
```

## Domains and Responsibilities

- Framework: Target‑agnostic core (contract base types, plan model, runtime SPI, tooling/CLI).
- SQL (Target‑Family): Dialect‑agnostic SQL family building blocks (contract shape/types, operations specs, emitter hook, lanes). This domain defines how SQL targets integrate but does not include a concrete dialect.
- Extensions: Concrete target and ecosystem packs (e.g., Postgres adapter/driver, codec packs, compat layers). Extensions implement Framework/Family SPIs and are dynamically composed.

Notes
- Family vs Target: “Target‑family” (SQL) applies to any SQL dialect; “target” is a concrete dialect (Postgres, MySQL). Family code lives in the SQL domain; dialect code lives in `packages/3-targets/<db>/`. A target can extend another: MariaDB is its own target, built from MySQL's packages (ADR 325).
- Repository layout: each database's target, adapter, driver and facade live together in `packages/3-targets/<db>/` (ADR 278). Adapters commonly expose multiple entrypoints from a single package — `./adapter` (shared core), `./control` (migration), `./runtime` (runtime) — mapped to planes via subpath globs in `architecture.config.json`.
- Plane boundaries: Shared plane hosts type‑only code and validators safe for both planes. Migration and Runtime must not import code across planes; runtime consumes artifacts and shared‑plane types only.
## Execution Plane — Runtime Assertions

**Authoring**

- Queries are defined through a relational DSL, TypedSQL, or generated functions from extension packs
- Authoring surfaces capability annotations so agents understand available operations

**Planning**

- Every query compiles to a plan `{ sql, params, meta: { storageHash, optional profileHash, lane, annotations, refs } }`
- Plans are immutable and executable across environments

**Verification**

- The SQL runtime compares the contract signature's `storageHash`, and its `profileHash` when the contract has one, with the contract once, on its first use of the database, warning on a difference
 - Runtime validates declared codec `typeId` coverage: if the contract declares a per-column `typeId` (via extension decoration), a matching codec must be present in the composed registry or execution fails with a stable error

**Execution**

- Runtime streams results through adapters while extension codecs decode branded types deterministically
- Results are exposed as an `AsyncIterableResult`, which the caller can iterate row by row or await for all rows (ADR 124, ADR 125)
- Middleware observes execution and can change or stop it, for example to record telemetry or serve cached results
 - Query lanes infer result types from `contract.d.ts` (or builder generics in no‑emit mode) and do not depend on runtime registries for typing; runtime owns encode/decode implementations

**Feedback loop**

- Immediate feedback on query success or failure, capability mismatches, or contract drift
- Plans and results are logged in machine-readable formats for agents and observability tooling

### Raw lane parity

- Raw SQL authoring uses `root.raw\`...\`` or `root.raw(text, options)` to build the same immutable Plans as the DSL. Plans are normalized to a stable fingerprint (ADR 024) so telemetry and caching apply uniformly across lanes.

### Diagram — Query execution

```mermaid
sequenceDiagram
  autonumber
  participant App as App
  participant Factory as Plan Factory
  participant Runtime as Runtime
  participant Caps as Adapter Caps
  participant DB as Database
  participant Plugins as Plugins
  participant Codecs as Codecs

  App->>Factory: Build plan (DSL/TypedSQL/Raw)
  Factory-->>App: Plan{sql,params,meta{storageHash,lane,annotations,refs}}
  App->>Runtime: execute(plan)
  Runtime->>Runtime: SQL runtime only, first use only: compare contract signature storageHash/profileHash, warn on a difference
  Runtime->>Plugins: beforeCompile / beforeEncode / intercept
  alt auto mode selection
    Runtime->>DB: EXPLAIN or probe fetch
  end
  Runtime->>DB: Parse/Bind/Execute
  DB-->>Runtime: Rows (buffer or cursor)
  Runtime->>Codecs: Decode rows to branded types
  Runtime->>Plugins: onRow / activityEnded
  Runtime-->>App: AsyncIterable<Row>
```
## Guardrails and Feedback Matrix

| Stage            | Control Plane                                                  | Execution Plane                                                     |
|------------------|------------------------------------------------------------------|-----------------------------------------------------------------|
| Authoring        | Contract builders validate schema intent and capability usage.   | DSL annotations and TypedSQL expose capabilities and policies. |
| Planning         | Planner simulates edges; hash-stamps preconditions and outcomes. | Plan factories stamp plans with contract hashes and annotations. |
| Verification     | `migration check` verifies artifacts offline; `db verify` reports live drift. | The SQL runtime compares the contract signature with the contract and warns on a difference; the MongoDB runtime makes no signature check. Both run the registered middleware. |
| Execution        | Runner enforces idempotency, signatures, and extension requirements. | Middleware observes streaming execution. |
| Post-feedback    | PPg ledger, drift detectors, and diagnostics inform authors.     | Policy outcomes and drift indicators feed back to authoring tools. |
## Modularity and Extensibility

Prisma 7 required touching multiple layers of a monolithic Rust/TypeScript codebase to add features. Prisma 8 treats the core as a stable execution kernel and exposes extension hooks instead.

- **Extension packs** supply operations, codecs and policies, and an extension that owns storage ships migrations in its own contract space; packs declare no capabilities
- **Adapters** implement database-specific behavior behind the adapter interface
- **Middleware** adds runtime behavior (telemetry, caching, policy enforcement) without altering the executor
- **Capabilities** make behavior that differs by database opt-in: a contract lists the capabilities it requires, and a feature whose capability it does not list is unavailable

Contributors extend behavior by publishing packs or adapters. Core recompilation is not required.

## Package Layout & Families

To make the "thin core, fat targets" principle enforceable in code, the repository is organized by rings (clean architecture) and by target family (e.g., SQL and Mongo). See [ADR 140](architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20&%20Target-Family%20Namespacing.md) for the rules and [Package Layering](architecture%20docs/Package-Layering.md) for the tree.

Key points:
- Core owns contracts, plan model, and a target-agnostic runtime kernel.
- Family packages (e.g., `sql/`) contain family-specific contract types/emitter hooks, lanes, and runtime implementation. Concrete adapters and targets live in the `targets/` domain.
- CLI is family-agnostic: framework CLI reads config and calls family-provided helpers; pack assembly logic lives in family packages, not the framework CLI.
- A replaced Generally Available API keeps working, deprecated, until the next major version. Internal code and anything below that level is changed outright, with no shims ([rule](../.agents/rules/no-backward-compatibility.mdc)).

Example layout (with numbered prefixes for visual hierarchy):

```
packages/
  1-framework/           # Domain 1: Framework (target-agnostic)
    0-foundation/
      contract/          # contract types + plan metadata
    1-core/
      control-plane/     # control plane domain actions
      execution-plane/   # execution plane types
      operations/        # target-neutral operation registry + helpers
    2-authoring/
      contract/          # shared authored storage descriptor types
    3-tooling/
      cli/               # framework CLI (config-only, family-agnostic)
      emitter/           # contract emitter with family hooks
  2-sql-family/          # Domain 2: SQL family
    1-core/
      contract/          # SQL contract types (shared plane)
      operations/        # SQL operation types (shared plane)
      schema-ir/         # SQL schema IR types
    2-authoring/
      contract-psl/      # SQL PSL interpretation
      contract-ts/       # SQL TS authoring surface
      contract-prisma7/  # reads a Prisma 7 schema as a contract source
    3-tooling/
      emitter/           # SQL emitter hook
    4-lanes/
      relational-core/   # AST, column builders, operation attachment
      sql-builder/       # SQL query builder + raw lane
    5-runtime/           # SQL runtime extending RuntimeCore from framework-components
    9-family/            # SQL family descriptor and helpers
  2-mongo-family/        # Domain 2: Mongo family
    1-foundation/
      mongo-contract/    # Mongo contract types + validation
    2-authoring/
      contract-psl/      # Mongo PSL interpretation
      contract-ts/       # Mongo TS authoring surface
    3-tooling/
      emitter/           # Mongo emitter hook
    4-query/
      query-ast/         # Mongo query plan + filter AST
    5-query-builders/
      orm/               # Mongo ORM client
      query-builder/     # Mongo query builder (reads + writes + find-and-modify)
    6-transport/
      mongo-lowering/    # lowering interfaces and transport contracts
      mongo-wire/        # wire commands and result types
    7-runtime/           # Mongo runtime extending RuntimeCore from framework-components
    9-family/            # Mongo family descriptor and family pack
  3-targets/             # Domain 3: Targets, one folder per database
    postgres/
      1-target/          # Postgres target pack
      2-adapter/         # Postgres adapter (multi-plane: shared, migration, runtime)
      3-driver/          # Postgres driver
      4-codec-testkit/   # Postgres codec test harness
      9-facade/          # Postgres facade, the source of @prisma/orm-postgres
    sqlite/              # the same shape
    mongo/               # 1-target, 2-adapter, 3-driver, 9-facade
    mysql/
      1-mysql/           # MySQL: 1-target, 2-adapter, 3-driver, 9-facade
      2-mariadb/         # MariaDB, built from MySQL's packages: 1-target, 2-adapter, 3-driver, 9-facade
      3-live-tests/      # ORM live suites run against MySQL and MariaDB
  3-extensions/          # Domain 3: Extensions
    pgvector/            # pgvector extension pack
```

Every database, whatever its family, gets one folder under `packages/3-targets/`, numbered by dependency order inside: the adapter imports the target, the facade imports the target, adapter and driver, and the driver imports none of them. A new database adds one folder. Extension packs stay in `packages/3-extensions/`. See [ADR 278](architecture%20docs/adrs/ADR%20278%20-%20Each%20database's%20packages%20live%20in%20one%20folder.md).

Dependency direction is strictly one-way: `core → authoring → tooling → lanes → runtime → adapters`. Numbered prefixes reinforce the hierarchy: lower numbers can be imported by higher numbers, never the reverse. Enforce with Dependency Cruiser using data-driven configuration from `architecture.config.json`.

### Diagram — Thin core, fat targets

```mermaid
flowchart LR
  subgraph Core[Core]
    C1["Contracts
      canonicalization & hashing"]
    C2[Plan model
      immutable plans]
    C3[Runtime hooks
    middleware]
    C4[Policy surfaces
    error taxonomy]
  end

  subgraph Adapters[Targets — Adapters]
    A1[Postgres adapter
    lowering, execute, cursors]
    A2[MySQL adapter]
    A3[Mongo adapter]
  end

  subgraph Packs[Extension Packs]
    P1[pgvector
    codecs, ops]
    P2[PostGIS
    codecs, ops]
  end

  Contract[contract.json]
  Profile[Required capabilities
  profileHash]

  Contract --> C1
  C1 --> C2
  C2 --> C3
  C3 --> Profile
  Profile --> A1
  Profile --> A2
  Profile --> A3
  P1 --> A1
  P2 --> A1
  P1 --> C3
  P2 --> C3
```
## Role of Prisma Postgres (PPg)

PPg is a contract-aware Postgres service that amplifies determinism and feedback.

- **Contract ledger:** records contract hashes and applied edges to detect drift instantly

PPg is optional, but using it delivers zero-touch guardrails for teams and agents.

## Operating the System

- **Drift handling:** Contract signature checks, plan hashes, and contract verification detect drift at startup, before queries, and throughout migration workflows
- **Environment policies:** Development environments allow automatic reconciliation while staging and production enforce strict guardrails and human approval
- **Observability:** Plans, guardrail outcomes, and contract changes are logged in machine-readable formats for agents and dashboards
