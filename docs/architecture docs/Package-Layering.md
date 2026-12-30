---
type: Undivided Page
title: "Package Layering & Naming Conventions"
description: "Decides which package may import which, by domain, layer and plane, how internal packages are named, and what to register for a new one. Explains the folder tree under `packages/`, which package stands where, and how `pnpm lint:deps` checks imports. Where it differs from Packages and layering, that page is right."
x-belongs-to: "/design/subjects/packages-and-layering.md"
---

# Package Layering & Naming Conventions

> The rules on this page are binding. Its steps and its descriptions of the code are not. It belongs to [Packages and layering](../design/subjects/packages-and-layering.md). <!-- recall -->

This document describes the package layering structure and naming conventions for Prisma 8, as decided in [ADR 140](adrs/ADR%20140%20-%20Package%20Layering%20&%20Target-Family%20Namespacing.md). [ADR 278](adrs/ADR%20278%20-%20Each%20database's%20packages%20live%20in%20one%20folder.md) records why each database's packages share one folder.

## Overview

The package structure encodes **three orthogonal ideas**:

1. **Domains** (the framework, the families, the targets and the extensions). The framework domain is target-agnostic; the families (SQL and MongoDB) are family-specific.
2. **Layers** (responsibility-based layers). Layers express dependency *direction*: packages may depend on peers in the same layer (lateral relationships) and on layers closer to core (downward), but never "upward."
3. **Planes** (migration, runtime and shared). Migration plane code, such as authoring and tooling, must not import runtime plane code. Runtime plane may consume artifacts (JSON/manifests) from migration, but not code imports. Shared code imports from neither.

This separation keeps the architecture flexible (per the original Clean Architecture guidance) while still making it obvious where SQL/document packages live and enforcing clear boundaries between migration and runtime concerns.

## Directory Structure

The repository uses numbered prefixes in directory names to make the hierarchy explicit:

```text
packages/
  1-framework/           # Domain 1: Framework (target-agnostic)
    0-foundation/        # Layer 0: Foundation
    1-core/              # Layer 1: Core
    2-authoring/         # Layer 2: Authoring
    3-tooling/           # Layer 3: Tooling
  2-mongo-family/        # Domain 2: Mongo family
  2-sql-family/          # Domain 2: SQL family
    1-core/              # Layer 1: Core
    2-authoring/         # Layer 2: Authoring
    3-tooling/           # Layer 3: Tooling
    4-lanes/             # Layer 4: Lanes
    5-runtime/           # Layer 5: Runtime
  3-extensions/          # Domain 3: Extensions
  3-targets/             # Domain 3: Targets, one folder per database (ADR 278)
    postgres/            # 1-target, 2-adapter, 3-driver, 4-codec-testkit, 9-facade
    sqlite/              # the same
    mongo/               # 1-target, 2-adapter, 3-driver, 9-facade
    mysql/
      1-mysql/           # 1-target, 2-adapter, 3-driver, 9-facade
      2-mariadb/         # 1-target, 2-adapter, 3-driver, 9-facade
      3-live-tests/      # one test-only package that depends on both facades
  9-public/              # the published packages, and nothing else
```

The numbered prefixes serve two purposes:
1. **Visual hierarchy**: Makes domain/layer relationships clear at a glance
2. **Dependency direction**: Lower numbers can be imported by higher numbers if the planes of the two allow it, never the reverse

The direction rule exists to prevent cycles between packages. It adapts Clean Architecture's rule that dependencies point one way: if a package imports only from lower-numbered folders, no chain of imports can lead back to where it started. Numbers compare only between folders in the same parent.

Planes are a conceptual grouping recorded in `architecture.config.json` but do not appear as intermediate subdirectories.

## Domain and Layer Structure

### Framework Domain (Target-Agnostic)

The framework domain (`packages/1-framework/`) contains target-agnostic packages that work across all target families:

```
* 1-framework
|-- 0-foundation
|   |-- contract/      → @internal/contract
|-- 1-core
|   |-- config/        → @internal/config
|   |-- errors/        → @internal/errors
|   |-- framework-components/ → @internal/framework-components
|   |-- operations/    → @internal/operations
|-- 2-authoring (migration plane)
|   |-- contract/      → @internal/contract-authoring
|   |-- psl-parser/    → @internal/psl-parser
|-- 3-tooling (migration plane)
    |-- cli/           → @internal/cli
    |-- emitter/       → @internal/emitter
    |-- migration/     → @internal/migration-tools
```

### SQL Family Domain

The SQL domain (`packages/2-sql-family/`) contains SQL-specific packages organized by layer:

```text
* 2-sql-family
|-- 1-core (shared plane)
|   |-- contract/      → @internal/sql-contract
|   |-- errors/        → @internal/sql-errors
|   |-- operations/    → @internal/sql-operations
|   |-- schema-ir/     → @internal/sql-schema-ir
|-- 2-authoring (migration plane)
|   |-- contract-prisma7/ → @internal/sql-contract-prisma7
|   |-- contract-psl/  → @internal/sql-contract-psl
|   |-- contract-ts/   → @internal/sql-contract-ts
|-- 3-tooling (migration plane)
|   |-- emitter/       → @internal/sql-contract-emitter
|-- 4-lanes (runtime plane)
|   |-- relational-core/ → @internal/sql-relational-core
|   |-- sql-builder/   → @internal/sql-builder
|-- 5-runtime (runtime plane)
    |-- → @internal/sql-runtime
|-- 9-family (migration plane)
    |-- → @internal/family-sql
```

### Mongo Family Domain

The Mongo family domain (`packages/2-mongo-family/`) contains Mongo-specific packages organized by layer:

```text
* 2-mongo-family
|-- 1-foundation (shared plane)
|   |-- mongo-contract/   → @internal/mongo-contract
|-- 2-authoring (migration plane)
|   |-- contract-psl/     → @internal/mongo-contract-psl
|   |-- contract-ts/      → @internal/mongo-contract-ts
|-- 3-tooling (migration plane)
|   |-- emitter/          → @internal/mongo-emitter
|-- 4-query (runtime plane)
|   |-- query-ast/        → @internal/mongo-query-ast
|-- 5-query-builders (runtime plane)
|   |-- orm/              → @internal/mongo-orm
|   |-- query-builder/    → @internal/mongo-query-builder
|-- 6-transport (shared plane)
|   |-- mongo-lowering/   → @internal/mongo-lowering
|   |-- mongo-wire/       → @internal/mongo-wire
|-- 7-runtime (runtime plane)
|   |-- → @internal/mongo-runtime
|-- 9-family (migration plane)
    |-- → @internal/family-mongo
```

### Targets Domain

The targets domain (`packages/3-targets/`) holds one folder per database, for every family ([ADR 278](adrs/ADR%20278%20-%20Each%20database's%20packages%20live%20in%20one%20folder.md)). Target, adapter, driver and facade stay separate packages, so an application can replace one of them; the folder keeps them together. Inside a database folder the numbers give dependency order: the adapter imports the target, the facade imports all three, the driver imports none of them. A package imports only from lower-numbered folders. Numbers compare only between folders in the same parent.

`0-shared/` beside the database folders holds packages that several databases' packages share ([ADR 314](adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets'%20type%20implementations%20lives%20in%20one%20package.md)). Today that is `@internal/type-implementations`: value logic that more than one target's codecs, data types and `now()` generators use, depending on no database and no family; and `@internal/target-package-config`: what every target package's `defineConfig` shares, such as restating its target's and adapter's type declarations with its own module. Both are registered in the `targets` domain, plane `shared`, so the target packs, the adapters and the target packages can import them. The top-level `packages/0-shared/` is a different folder: it holds repository tooling, such as the map of published packages, registered in the framework domain.

```text
* 3-targets
|-- 0-shared
|   |-- target-package-config → @internal/target-package-config (what every target package's defineConfig shares)
|   |-- type-implementations → @internal/type-implementations (value logic several targets' type implementations share)
|-- postgres
|   |-- 1-target          → @internal/target-postgres (target pack: descriptor, codecs, data types, migrations)
|   |-- 2-adapter         → @internal/adapter-postgres (lowering, control adapter; multi-plane)
|   |-- 3-driver          → @internal/driver-postgres (connections and transport)
|   |-- 4-codec-testkit   → @internal/postgres-codec-testkit
|   |-- 9-facade          → @internal/postgres (source of @prisma/orm-postgres)
|-- sqlite                  (the same five)
|-- mongo
|   |-- 1-target          → @internal/target-mongo
|   |-- 2-adapter         → @internal/adapter-mongo
|   |-- 3-driver          → @internal/driver-mongo
|   |-- 9-facade          → @internal/mongo (source of @prisma/orm-mongo)
|-- mysql
    |-- 1-mysql           (1-target, 2-adapter, 3-driver, 9-facade; @internal/mysql is the source of @prisma/orm-mysql)
    |-- 2-mariadb         (1-target, 2-adapter, 3-driver, 9-facade; @internal/mariadb is the source of @prisma/orm-mariadb)
    |-- 3-live-tests      → @internal/mysql-live-tests (private, tests only: the ORM live suites run against MySQL and MariaDB, so it depends on both facades)
```

### Extensions Domain

The extensions domain (`packages/3-extensions/`) contains what is optional and built on top of the other domains, such as the ORM client for SQL and the extension for pgvector:

```
* 3-extensions
|-- sql-orm-client/ (runtime plane)
|   |-- → @internal/sql-orm-client
|-- pgvector/ (multi-plane)
    |-- → @internal/extension-pgvector
```

### Layer Structure

The layers of the SQL family, from the innermost to the outermost. The framework has `foundation`, `core`, `authoring` and `tooling`, and MongoDB has layers of its own ([Where the code of Prisma ORM stands](../design/subjects/packages-and-layering/where-the-code-stands.md)).

- **Core** – what a contract for SQL and the schema of a SQL database look like.
- **Authoring** – PSL/TS authoring surfaces plus shared descriptor types that produce contracts.
- **Tooling** – what `contract.d.ts` contains for a family.
- **Lanes** – the form of a plan, and the ways to write a query, such as the query builder. The ORM client for SQL is an extension.
- **Runtime** – per-family runtime implementations that extend `RuntimeCore` from `@internal/framework-components/runtime` (core layer).
- **Family** – the family's descriptor, through which the commands get what the family supplies.

Adapters and drivers stand in the targets domain, where the folders of each database give the order instead.

Dependencies flow downward (toward core); lateral dependencies within the same layer are permitted. Example: `@internal/sql-builder` lives in the Lanes layer, so it may use helpers from `@internal/sql-relational-core` in the same layer, but may not depend on Runtime.

```
Core → Authoring → Tooling → Lanes → Runtime → Family
             (lateral deps allowed within each layer)
```

### Layer Diagram

```mermaid
graph LR
  Core[Core] --> Authoring
  Authoring --> Tooling
  Tooling --> Lanes
  Lanes --> Runtime
  Runtime --> Family

  %% lateral relationships (same ring) shown as loops
  Core --> Core
  Authoring --> Authoring
  Tooling --> Tooling
  Lanes --> Lanes
  Runtime --> Runtime
  Family --> Family

  style Core fill:#e1f5ff,stroke:#01579b,stroke-width:2px
  style Authoring fill:#f3e5f5,stroke:#4a148c,stroke-width:2px
  style Tooling fill:#fff3e0,stroke:#e65100,stroke-width:2px
  style Lanes fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
  style Runtime fill:#fce4ec,stroke:#880e4f,stroke-width:2px
  style Family fill:#e0f2f1,stroke:#004d40,stroke-width:2px
```

The runtime ring is a single layer: `RuntimeCore` (the abstract base) lives on `@internal/framework-components/runtime` (core layer) and is extended directly by family runtimes (`@internal/sql-runtime`, `@internal/mongo-runtime`). See [ADR 204](adrs/ADR%20204%20-%20Single-tier%20runtime.md).

### Dependency Rules

**Within a domain:**
- Layers may depend laterally (same layer) and downward (toward core), never upward.
- Example: `@internal/sql-builder` lives in the Lanes layer, so it may use helpers from `@internal/sql-relational-core` in the same layer, but may not depend on Runtime.

**Cross-domain:**
- The framework imports from no other domain, a family only from the framework, targets from the framework and the families, and extensions from every domain ([ADR 140](adrs/ADR%20140%20-%20Package%20Layering%20&%20Target-Family%20Namespacing.md)).
- Example: SQL domain packages can import from framework domain packages, but not from other target families.

**Plane boundaries:**
- Migration plane, such as authoring and tooling, must not import runtime plane code.
- Runtime plane may consume artifacts (JSON/manifests) from migration, but not code imports.
- Shared plane must not import from migration or runtime planes.
- Example: `@internal/sql-contract-ts` (migration plane) cannot import from `@internal/sql-builder` (runtime plane).

Plane import constraints are enforced declaratively via `planeRules` in `architecture.config.json`. Each plane specifies which planes it can import from (`allow`) and which are forbidden (`forbid`).

### Core Layer (Framework Domain)

The two innermost layers, `foundation` and `core`, containing target-family agnostic types and utilities.

- `packages/1-framework/0-foundation/contract/` → `@internal/contract` - Core contract types + plan metadata
- `packages/1-framework/1-core/operations/` → `@internal/operations` - Target-neutral operation registry
- `packages/1-framework/1-core/framework-components/` → `@internal/framework-components` - Component descriptors, control-plane types (`./control`), execution-plane types (`./execution`), emission SPI types (`./emission`)
- `packages/1-framework/1-core/errors/` → `@internal/errors` - CLI/runtime error factories and error types (`./control`)
- `packages/1-framework/1-core/config/` → `@internal/config` - Config authoring types and validation

**Dependency Rules:** `foundation` imports from no other layer. `core` can import from `foundation`, and a family's innermost layer from the framework, if the planes allow it.

### Authoring Layer

Contract authoring surfaces for creating contracts programmatically.

**Framework Domain (Migration Plane):**
- `packages/1-framework/2-authoring/contract/` → `@internal/contract-authoring` - shared target-neutral authoring descriptors (`ColumnTypeDescriptor`, `IndexDef`, FK metadata)
- `packages/1-framework/2-authoring/psl-parser/` → `@internal/psl-parser` - PSL parser, shared by all families

**SQL Domain (Migration Plane):**
- `packages/2-sql-family/2-authoring/contract-ts/` → `@internal/sql-contract-ts` - SQL TS authoring surface, composed helper DSL, and lowering pipeline

**Mongo Domain (Migration Plane):**
- `packages/2-mongo-family/2-authoring/contract-psl/` → `@internal/mongo-contract-psl` - PSL interpretation into Mongo contract input
- `packages/2-mongo-family/2-authoring/contract-ts/` → `@internal/mongo-contract-ts` - Mongo TS authoring surface for `defineContract(...)`

**Dependency Rules:** Can import from its own layer and from layers further in, and in a family also from the framework, if the planes allow it. It can't import from the `tooling` layer of its own domain.

### Tooling Layer (Family Domains, Migration Plane)

Target-family specific emitter hooks and family-provided helpers for CLI assembly.

- `packages/2-sql-family/3-tooling/emitter/` → `@internal/sql-contract-emitter` - SQL emitter hook
- `packages/2-sql-family/9-family/` → `@internal/family-sql` - SQL family descriptor and authoring-time family pack
- `packages/2-mongo-family/3-tooling/emitter/` → `@internal/mongo-emitter` - Mongo emitter hook
- `packages/2-mongo-family/9-family/` → `@internal/family-mongo` - Mongo family descriptor and authoring-time family pack
- `packages/1-framework/3-tooling/cli/src/pack-assembly.ts` - Generic assembly functions that loop over descriptors and delegate to family's `convertOperationManifest()` for conversion
- Pack entrypoints: use `/control` for control plane descriptors and helpers (no runtime), `/runtime` for factories (runtime only). The app config imports from `/control` to keep emit pure.

**Dependency Rules:** Can import from its own layer and from layers further in, and in a family also from the framework, if the planes allow it. The packages in `9-family` are in the outermost layer of their family, `family`, and can import from all its layers under the same condition.

### Lanes Layer (SQL Domain, Runtime Plane)

Lanes use the helpers of relational-core to produce AST plans. Packages in this layer may depend laterally on other lane utilities (e.g., shared relational helpers) and on inner layers if the planes allow it, but not on the runtime layer, and never on an adapter.

- `packages/2-sql-family/4-lanes/relational-core/` → `@internal/sql-relational-core` – shared schema/column builders, operation attachment, AST factories
- `packages/2-sql-family/4-lanes/sql-builder/` → `@internal/sql-builder` – the SQL query builder and raw SQL lane

### Runtime Layer

Per-family runtime implementations that extend the abstract `RuntimeCore` from `@internal/framework-components/runtime` (core layer). There is no separate target-agnostic runtime package; the kernel collapsed into `framework-components` per [ADR 204](adrs/ADR%20204%20-%20Single-tier%20runtime.md).

**SQL Domain (Runtime Plane):**
- `packages/2-sql-family/5-runtime/` → `@internal/sql-runtime` – SQL family runtime that extends `RuntimeCore` from `@internal/framework-components/runtime` and calls the adapter through an interface

**Mongo Domain (Runtime Plane):**
- `packages/2-mongo-family/7-runtime/` → `@internal/mongo-runtime` – Mongo family runtime that extends `RuntimeCore` from `@internal/framework-components/runtime` and calls the adapter through an interface

**Dependency Rules:** Family runtimes import the runtime SPI (`RuntimeCore`, `RuntimeMiddleware`, `RuntimeExecutor`, `StatementRows`, `executeStatement`) from `@internal/framework-components/runtime` (core layer) and may also import from their family's lanes and transport packages. They call an adapter through an interface, and never import one. There is no separate target-agnostic runtime package; per [ADR 204](adrs/ADR%20204%20-%20Single-tier%20runtime.md), the runtime kernel collapsed into `@internal/framework-components` and family runtimes extend it directly.

### Target, Adapter and Driver Packages (Targets Domain, Multi-Plane)

A database's target pack, adapter and driver are separate packages in `packages/3-targets/<db>/`. Each spans planes through its entrypoints: `src/exports/control.ts` (migration), `src/exports/runtime.ts` (runtime), and shared code under `src/core/`.

- `packages/3-targets/postgres/1-target/` → `@internal/target-postgres` - Postgres target pack: descriptor, codecs, data types, migration planner and runner
- `packages/3-targets/postgres/2-adapter/` → `@internal/adapter-postgres` - Postgres adapter: lowering, control adapter
- `packages/3-targets/postgres/3-driver/` → `@internal/driver-postgres` - Postgres driver

In `architecture.config.json` the target pack and facade are registered in the `extensions` domain and the adapter, driver and codec testkit in the `targets` domain. They do not yet share one domain.

## Naming Conventions

### Internal Package Names

**Key Principle:** The package name is the import specifier. Directory layout is for humans and guardrails.

- Use the package name as the only import specifier
- Encode target family in the package name prefix (e.g., `@internal/sql-...`)
- Collapse nested directories to hyphenated names (no slashes after scope)
- Keep conventional names for adapters/drivers (e.g., `@internal/adapter-postgres`, `@internal/driver-postgres`). They are separate packages (target, adapter, driver), grouped in `packages/3-targets/<db>/`.
- Layers constrain dependencies but don't generally appear in package names

### Examples

| Directory | Package Name |
|-----------|------------------------|
| `packages/1-framework/0-foundation/contract/` | `@internal/contract` |
| `packages/1-framework/1-core/operations/` | `@internal/operations` |
| `packages/1-framework/1-core/framework-components/` | `@internal/framework-components` |
| `packages/1-framework/1-core/errors/` | `@internal/errors` |
| `packages/1-framework/1-core/config/` | `@internal/config` |
| `packages/1-framework/2-authoring/contract/` | `@internal/contract-authoring` |
| `packages/1-framework/2-authoring/psl-parser/` | `@internal/psl-parser` |
| `packages/1-framework/3-tooling/cli/` | `@internal/cli` |
| `packages/1-framework/3-tooling/emitter/` | `@internal/emitter` |
| `packages/2-mongo-family/1-foundation/mongo-contract/` | `@internal/mongo-contract` |
| `packages/2-mongo-family/2-authoring/contract-psl/` | `@internal/mongo-contract-psl` |
| `packages/2-mongo-family/2-authoring/contract-ts/` | `@internal/mongo-contract-ts` |
| `packages/2-mongo-family/3-tooling/emitter/` | `@internal/mongo-emitter` |
| `packages/2-mongo-family/4-query/query-ast/` | `@internal/mongo-query-ast` |
| `packages/2-mongo-family/5-query-builders/orm/` | `@internal/mongo-orm` |
| `packages/2-mongo-family/5-query-builders/query-builder/` | `@internal/mongo-query-builder` |
| `packages/2-mongo-family/6-transport/mongo-lowering/` | `@internal/mongo-lowering` |
| `packages/2-mongo-family/6-transport/mongo-wire/` | `@internal/mongo-wire` |
| `packages/2-mongo-family/7-runtime/` | `@internal/mongo-runtime` |
| `packages/2-mongo-family/9-family/` | `@internal/family-mongo` |
| `packages/2-sql-family/1-core/contract/` | `@internal/sql-contract` |
| `packages/2-sql-family/1-core/operations/` | `@internal/sql-operations` |
| `packages/2-sql-family/1-core/schema-ir/` | `@internal/sql-schema-ir` |
| `packages/2-sql-family/2-authoring/contract-ts/` | `@internal/sql-contract-ts` |
| `packages/2-sql-family/3-tooling/emitter/` | `@internal/sql-contract-emitter` |
| `packages/2-sql-family/9-family/` | `@internal/family-sql` |
| `packages/2-sql-family/4-lanes/relational-core/` | `@internal/sql-relational-core` |
| `packages/2-sql-family/4-lanes/sql-builder/` | `@internal/sql-builder` |
| `packages/2-sql-family/5-runtime/` | `@internal/sql-runtime` |
| `packages/3-targets/0-shared/target-package-config/` | `@internal/target-package-config` |
| `packages/3-targets/0-shared/type-implementations/` | `@internal/type-implementations` |
| `packages/3-targets/mongo/1-target/` | `@internal/target-mongo` |
| `packages/3-targets/mongo/2-adapter/` | `@internal/adapter-mongo` |
| `packages/3-targets/mongo/3-driver/` | `@internal/driver-mongo` |
| `packages/3-targets/postgres/1-target/` | `@internal/target-postgres` |
| `packages/3-targets/postgres/2-adapter/` | `@internal/adapter-postgres` |
| `packages/3-targets/postgres/3-driver/` | `@internal/driver-postgres` |
| `packages/3-targets/sqlite/1-target/` | `@internal/target-sqlite` |
| `packages/3-targets/sqlite/2-adapter/` | `@internal/adapter-sqlite` |
| `packages/3-targets/sqlite/3-driver/` | `@internal/driver-sqlite` |
| `packages/3-targets/mysql/1-mysql/1-target/` | `@internal/target-mysql` |
| `packages/3-targets/mysql/1-mysql/2-adapter/` | `@internal/adapter-mysql` |
| `packages/3-targets/mysql/1-mysql/3-driver/` | `@internal/driver-mysql` |
| `packages/3-targets/mysql/1-mysql/9-facade/` | `@internal/mysql` |
| `packages/3-targets/mysql/2-mariadb/1-target/` | `@internal/target-mariadb` |
| `packages/3-targets/mysql/2-mariadb/2-adapter/` | `@internal/adapter-mariadb` |
| `packages/3-targets/mysql/2-mariadb/3-driver/` | `@internal/driver-mariadb` |
| `packages/3-targets/mysql/2-mariadb/9-facade/` | `@internal/mariadb` |
| `packages/3-targets/mysql/3-live-tests/` | `@internal/mysql-live-tests` |
| `packages/3-extensions/sql-orm-client/` | `@internal/sql-orm-client` |
| `packages/3-extensions/pgvector/` | `@internal/extension-pgvector` |

## Dependency Rules

### General Rules

1. **Within a domain, layers may depend laterally (same layer) and downward (toward core), never upward** - This is enforced by import validation within a package
2. **Domains** - The framework imports from no other domain, a family only from the framework, targets from the framework and the families, and extensions from every domain ([ADR 140](adrs/ADR%20140%20-%20Package%20Layering%20&%20Target-Family%20Namespacing.md)).
3. **Migration plane must not import runtime plane code** - Authoring and tooling, for example, cannot import from the ways to write a query or the runtime
4. **Runtime plane may consume artifacts (JSON/manifests) from migration, but not code imports** - Runtime packages can read contract.json and manifest.json files, but cannot import TypeScript code from migration plane packages
5. **Domain, layer and plane decide the allowed dependencies.** The folders show the domain and the layer of code in the framework and the families, and `architecture.config.json` records all three; package name dictates how consumers import

### Specific Rules by Layer

- **`1-framework/0-foundation`** → can import only from its own layer. **`1-framework/1-core`** → can import from its own layer and `foundation`, if the planes allow it
- **`2-sql-family/1-core`** and **`2-mongo-family/1-foundation`** → can import from their own layer and the framework, if the planes allow it
- **`authoring/*`** → can import from its own layer, the layers further in and the framework, if the planes allow it
- **`3-tooling/*`** of a family → can import from its own layer, the layers further in and the framework, if the planes allow it
- **`9-family`** → can import from all layers of its family and the framework, if the planes allow it
- **`2-sql-family/4-lanes/*`** → can import from its own layer, `2-sql-family/1-core/*` and the framework's shared and runtime code, but not from `2-authoring` or `3-tooling`, which belong to the migration plane
- **`2-sql-family/5-runtime`** → can import from `1-framework/1-core/framework-components` (for `RuntimeCore` / `RuntimeMiddleware` / `StatementRows` / `executeStatement`) and the framework's other shared and runtime code, `2-sql-family/1-core/*`, and `2-sql-family/4-lanes/*`; it never imports from `3-tooling` or a concrete database's packages
- **`2-mongo-family/4-query/*`, `5-query-builders/*`, `6-transport/*`, `7-runtime`** → follow the same downward-only rule within the Mongo family plus allowed framework imports (notably `1-framework/1-core/framework-components` for the runtime SPI)
- **`3-targets/<db>/2-adapter`** (SQL databases) → can import, if the planes allow it, from the framework, the SQL family (lanes included, where the interface for adapters stands), its own database's `1-target` and `3-targets/0-shared`. MariaDB's adapter can also import from MySQL's packages, under the same condition
- **`3-targets/mongo/2-adapter`** → can import, if the planes allow it, from the framework, the Mongo family, `3-targets/mongo/1-target` and `3-targets/0-shared`, not from SQL family packages

### Domain Rules

- Framework domain packages are target-agnostic and can be imported by any target family
- SQL domain packages can import from framework domain and their own SQL family packages
- Mongo domain packages can import from framework domain and their own Mongo family packages
- Family packages cannot import from other target families (e.g., `sql/*` cannot import `mongo/*`, and `mongo/*` cannot import `sql/*`)
- SQL family packages use the `@internal/sql-...` prefix and Mongo family packages use the `@internal/mongo-...` prefix for discoverability

## Package Exports Pattern

Use curated subpath exports to keep public API stable across internal moves:

```json
{
  "name": "@internal/sql-builder",
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    },
    "./sql": {
      "types": "./dist/exports/sql.d.ts",
      "import": "./dist/exports/sql.js"
    },
    "./schema": {
      "types": "./dist/exports/schema.d.ts",
      "import": "./dist/exports/schema.js"
    },
    "./param": {
      "types": "./dist/exports/param.d.ts",
      "import": "./dist/exports/param.js"
    }
  },
  "files": ["dist"]
}
```

## Workspace Configuration

The `pnpm-workspace.yaml` includes patterns for all packages:

```yaml
packages:
  - packages/**
  - examples/*
  - test/**
```

The numbered directory prefixes ensure packages appear in dependency order when browsing the filesystem.

## Import Validation

Import dependencies are validated using Dependency Cruiser:

```bash
pnpm lint:deps
```

Dependency Cruiser:
- Scans all TypeScript files in `packages/`. The examples, the tests in `test/` and the scripts in `scripts/` have no layer, so the layering rules don't bind them
- Validates imports against domain, layer, and plane rules
- Reports violations with detailed context
- Can be run locally or in CI
- Supports incremental checks for lint-staged hooks
- Enforces the order of layers within a package, for SQL `core → authoring → tooling → lanes → runtime → family`

**Implementation:**
- Uses data-driven configuration from `architecture.config.json`
- Maps package directory globs to {domain, layer, plane} based on configuration
- Converts glob patterns to regex patterns in `dependency-cruiser.config.mjs`
- Uses TypeScript path resolution for accurate module resolution
- Allows same-layer imports (e.g., `sql-builder` can import from `sql-relational-core`)
- Enforces the rules for domains within a package
- Enforces plane boundaries via declarative `planeRules` in `architecture.config.json`:
  - Shared plane cannot import from migration or runtime
  - Migration plane cannot import from runtime
  - Runtime plane cannot import from migration

**Status:** Import validation checks imports between files of the same package. It does not yet see imports from one workspace package to another: those resolve to `dist/`, which is excluded. Between the packages of one database, `pnpm lint:deps` compares the imports with the numbers of the folders. Plane rules are defined declaratively in `architecture.config.json` rather than hardcoded in the dependency cruiser config.

## Adding New Packages

When adding a new package:

1. **Choose the correct domain** (the framework, a family such as `sql`, `targets` for the support of a database, or `extensions` for what is optional)
2. **Choose the correct layer** based on dependencies and purpose. Code that several layers share goes in the lowest layer that all of them can import. Code that only one family can use, such as code that builds SQL expressions, goes in that family's packages. Code that several targets share and that depends on no database and no family goes in `packages/3-targets/0-shared/`, not in the framework, unless it is an interface or a base class that each of them fills in ([ADR 314](adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets'%20type%20implementations%20lives%20in%20one%20package.md))
3. **Choose the correct plane** (migration, runtime, or shared)
4. **Follow naming conventions** - use hyphenated names, encode family in prefix
5. **Add package mapping** to `architecture.config.json` with domain/layer/plane
   - For multi-plane packages, add separate, non-overlapping globs for each plane (e.g., `src/core/*.ts` for shared, `src/core/migrations/**` and `src/exports/control.ts` for migration, `src/exports/runtime.ts` for runtime). Every source file must match exactly one glob
6. **Add project references** to `tsconfig.base.json`.
7. **Add workspace pattern** to `pnpm-workspace.yaml` if needed
8. **Create README.md** documenting purpose, dependencies, and architecture with domain/layer/plane labels
9. **Run import check** to verify no violations

## Multi-Plane Packages

Some packages span multiple planes (e.g., adapters that have both control plane entry points and runtime code). These packages use a structured layout:

- **`src/core/*.ts`**: Shared plane code that can be imported by both migration and runtime planes
- **`src/core/migrations/**`**: Migration plane code (planner, runner, operations)
- **`src/exports/control.ts`**: Migration plane entry point (control plane descriptors)
- **`src/exports/runtime.ts`**: Runtime plane entry point (runtime factories)

**Example:** `@internal/adapter-postgres` spans three planes:
- `packages/3-targets/postgres/2-adapter/src/core/*.ts` → domain: `targets`, layer: `adapters`, plane: `shared`
- `packages/3-targets/postgres/2-adapter/src/exports/control.ts` → domain: `targets`, layer: `adapters`, plane: `migration`
- `packages/3-targets/postgres/2-adapter/src/exports/runtime.ts` → domain: `targets`, layer: `adapters`, plane: `runtime`

**Note:** Target, adapter, and driver are separate packages, grouped in `packages/3-targets/<db>/`, so an application can replace one of them. The adapter package uses multi-plane entrypoints to support both control plane configuration (migration plane) and runtime usage (runtime plane) while keeping shared core code (shared plane) accessible to both.

This structure allows the same package to provide both control plane configuration (migration plane) and runtime implementation (runtime plane) while keeping shared code (core) accessible to both.

## Migration Notes

**Directory Structure Status:** ✅ Complete

The package layering structure uses numbered directory prefixes for visual hierarchy:
- All domain directories created with numbered prefixes (`1-framework/`, `2-sql-family/`, `2-mongo-family/`, `3-targets/`, `3-extensions/`). `9-public/` holds the published packages, and is no domain
- Each database's packages live in one folder under `3-targets/` (ADR 278)
- All layer directories created with numbered prefixes (e.g., `1-core/`, `2-authoring/`, `3-tooling/`, `4-lanes/`, `5-runtime/`)
- Plane subdirectories removed (`shared/`, `migration/`, `runtime/` intermediate directories flattened)
- Workspace configuration updated (`pnpm-workspace.yaml`)
- TypeScript project references updated (`tsconfig.base.json`)
- Import validation configured (Dependency Cruiser with `dependency-cruiser.config.mjs`)
- Architecture configuration file updated (`architecture.config.json`)
- `pnpm lint:deps` script validates dependency direction

**Package Layout:**

- `packages/1-framework/` - Framework domain (target-agnostic)
- `packages/2-mongo-family/` - Mongo family domain
- `packages/2-sql-family/` - SQL family domain
- `packages/3-targets/` - Targets domain, one folder per database (target, adapter, driver, codec testkit, facade)
- `packages/3-extensions/` - Extensions domain (what is optional and built on top of the others)
- `packages/9-public/` - The published packages, and nothing else

The numbered prefixes ensure:
1. Packages appear in dependency order when browsing the filesystem
2. Visual reinforcement of the architecture hierarchy
3. Lower numbers can be imported by higher numbers if the planes of the two allow it, never the reverse

## References

- [ADR 140 - Package Layering & Target-Family Namespacing](adrs/ADR%20140%20-%20Package%20Layering%20&%20Target-Family%20Namespacing.md)
- [ADR 005 - Thin Core, Fat Targets](adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)
