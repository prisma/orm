---
type: ADR
title: "Package Layering & Target-Family Namespacing"
description: "Each package has a domain, a layer and a plane, and these decide what it may import. The framework imports no other domain, and no family another. A layer imports only itself and layers closer to the core. Migration and runtime code never import each other. Under `3-targets`, folder numbers give the order. CI doesn't check the domain rules between packages."
x-belongs-to: "/design/subjects/packages-and-layering.md"
---

# ADR 140 — Package Layering & Target-Family Namespacing

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Packages and layering](../../design/subjects/packages-and-layering.md). <!-- recall -->

## At a glance

Every package, or each entry point of a package that spans planes, is placed by three facts, recorded in `architecture.config.json`:

```json
{ "glob": "packages/2-sql-family/4-lanes/**", "domain": "sql", "layer": "lanes", "plane": "runtime" }
```

CI fails a pull request in which code imports across a boundary those facts forbid, for example a migration-plane module importing runtime-plane code within one package, or a package under `packages/3-targets` importing one of its database's packages from a higher-numbered folder.

## Decision

Packages are organized by **domain**, then **layer**, then **plane**, and the import rules follow from that:

- **Domains.** The framework domain (`packages/1-framework`) is independent of any database. Each database family has its own domain, for example `sql` (`packages/2-sql-family`) and `mongo` (`packages/2-mongo-family`). Targets and extensions are domains too. The targets domain holds each database's adapter and driver packages. The framework imports from no other domain; a family imports only from the framework, and no family imports from another; targets import from the framework and the families; extensions may import from any domain.
- **Layers.** In the framework, SQL and MongoDB domains, layers are ordered from the core outwards, for example for SQL: core, authoring, tooling, lanes, runtime, adapters, drivers, family. A package may import from its own layer and from layers closer to the core, never from a layer further out. Between packages under `packages/3-targets`, the folder order is the rule instead: a package may depend only on packages of its own database in lower-numbered folders, so a facade (`9-facade`) may import its database's target, adapter and driver, and a driver imports none of them. `scripts/lint-target-layering.mjs`, run by `pnpm lint:deps`, checks it. Extensions have no layer order.
- **Planes.** A package belongs to the migration plane, the runtime plane, or the shared plane. Migration-plane code never imports runtime-plane code, and the reverse; both may import shared code, and shared code imports neither. The runtime may read what the migration plane produces, such as `contract.json`, but not import its code.
- **Names.** A family package's name starts with its family (`@internal/sql-builder`, `@internal/mongo-orm`); a database package names its role and database (`@internal/adapter-postgres`). The folder path, not the name, gives the layer, and folder numbers order domains and layers on disk.

CI checks the domain, layer and plane rules for imports inside each package, and the folder order between packages under `packages/3-targets`. Imports between packages are not checked against the domain rules.

Each database's target and facade packages live under `packages/3-targets`, but `architecture.config.json` registers them in the extensions domain. Since the domain rules apply only inside a package, the registration has no effect on imports between packages. [ADR 278](ADR%20278%20-%20Each%20database's%20packages%20live%20in%20one%20folder.md) records both gaps, and where each database's own packages live. [Package Layering](../Package-Layering.md) is the guide to the folder tree. [Package Naming Conventions](../../reference/Package%20Naming%20Conventions.md) maps each path to its package name.

## Why

An early version of the repository kept contract authoring, schema builders, query lanes and the ORM in one package, so a change to one could break any other, and the runtime was tied to SQL types. Putting the boundaries into the folder structure, and checking them in CI, stops accidental upward or cross-family dependencies before they merge. It also gives a new database family a known shape to copy: MongoDB was added as a domain beside SQL without touching SQL's packages.

## Consequences

- A change's reach is limited by the boundaries: a SQL lane change cannot break MongoDB, and migration tooling cannot pull runtime code into the CLI.
- There are many packages to build and keep in step.
- Families repeat some patterns, such as similar lanes, rather than share code across the boundary. That duplication is accepted.
- A new package must be registered in `architecture.config.json`, or `pnpm lint:deps` fails.

## Alternatives considered

- **Keep large packages and rely on lint rules alone.** Less friction, but the folder tree would hide the boundaries and they would drift.
- **One `sql` package with subfolders.** Better grouping, but it mixes layers in one package, so the import rules could not be checked at package level.
