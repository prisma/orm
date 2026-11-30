# ADR 140 — Package Layering & Target-Family Namespacing

## At a glance

Every package, or each entry point of a package that spans planes, is placed by three facts, recorded in `architecture.config.json`:

```json
{ "glob": "packages/2-sql-family/4-lanes/**", "domain": "sql", "layer": "lanes", "plane": "runtime" }
```

`pnpm lint:deps` fails a pull request in which a package imports across a boundary those facts forbid, for example a SQL package importing a MongoDB one, or a migration-plane package importing runtime-plane code.

## Decision

Packages are organized by **domain**, then **layer**, then **plane**, and the import rules follow from that:

- **Domains.** The framework domain (`packages/1-framework`) is independent of any database. Each database family has its own domain: `sql` (`packages/2-sql-family`) and `mongo` (`packages/2-mongo-family`). Targets and extensions are domains too. The targets domain holds each database's adapter and driver; its target and facade packages, though they live under `packages/3-targets`, are registered in the extensions domain. The framework imports from no other domain; a family imports only from the framework, and no family imports from another; targets import from the framework and the families; extensions may import from any domain.
- **Layers.** In the framework, SQL and MongoDB domains, layers are ordered from the core outwards, for example for SQL: core, authoring, tooling, lanes, runtime, adapters, drivers, family. A package may import from its own layer and from layers closer to the core, never from a layer further out. Under `packages/3-targets`, a package may depend only on packages of its own database in lower-numbered folders. Extensions have no layer order.
- **Planes.** A package belongs to the migration plane, the runtime plane, or the shared plane. Migration-plane code never imports runtime-plane code, and the reverse; both may import shared code, and shared code imports neither. The runtime may read what the migration plane produces, such as `contract.json`, but not import its code.
- **Names.** A family package's name starts with its family (`@internal/sql-builder`, `@internal/mongo-orm`); a database package names its role and database (`@internal/adapter-postgres`). The folder path, not the name, gives the layer, and folder numbers order domains and layers on disk.

Dependency Cruiser enforces the rules in `architecture.config.json` (`packages`, `layerOrder`, `crossDomainRules`, `planeRules`). `pnpm lint:deps` runs it, and also scripts that check every source file is registered once, that target packages depend only on lower-numbered folders of their own database, and three narrower rules: no `@internal/target-*` import in the framework, one source for the application's contract space id, and one import root per package. [ADR 278](ADR%20278%20-%20Each%20database's%20packages%20live%20in%20one%20folder.md) records where each database's own packages live, and [Package Layering](../Package-Layering.md) is the guide to the folder tree.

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
