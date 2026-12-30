---
type: ADR
title: "A package publishes what someone outside it uses, and only a facade passes on another package's names"
description: "A package at General Availability publishes a path or name only if generated files, applications, our documentation or another package or product of ours use it, or a published signature names it. Only a facade re-exports names of our other packages. Exceptions need a listed reason, and `pnpm lint:deps` checks this. No published name contains \"internal\"."
x-belongs-to: "/design/subjects/packages-and-layering.md"
x-concerns:
  - "/oss/versioning.md"
---

# ADR 345 — A package publishes what someone outside it uses, and only a facade passes on another package's names

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Packages and layering](../../design/subjects/packages-and-layering.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-16
**Domain:** Packaging, Public API
**Changes:** [ADR 242](ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md) (which paths a platform package publishes, and why), [ADR 329](ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md) (two exceptions, below)

## At a glance

A facade is the package an application installs for its database, such as `@prisma/orm-postgres`; it republishes the paths of the platform packages (the framework, a family, a target, the toolchain) that an application uses. `Shape` is declared in the framework, on `@prisma/orm-framework/components/runtime`, and the framework's package-level path `@prisma/orm-framework/components`, which combines its `components/*` subpaths, carries it too. Each facade republishes `components/runtime` as its own, so an application writes:

```ts
import type { Scalars, Shape } from '@prisma/orm-postgres/components/runtime';
```

The SQL family does not re-export `Shape` from its own `contract/types`, so the facade's `family-contract/types`, which republishes that family path, does not carry it either. `Shape` is published by the package that declares it, and on the one path each facade forwards for applications, and nowhere else.

## Decision

The rules below apply to every package published as `@prisma/orm-*`. For a package at GA, the maturity level whose names are promised until the next major version ([versioning policy](../../oss/versioning.md)), they decide what that promise covers. Each published package's `api.txt` is the generated list of every path and name it publishes, and CI keeps it in step with the build ([Public API Compatibility](../../Public%20API%20Compatibility.md)).

### A path or name is published when someone outside its package uses it

A GA package publishes a path or a name when at least one of these holds. The first that holds is its reason.

1. **A generator writes it.** A file Prisma writes (`contract.d.ts`, a migration, a type snapshot, a file from `prisma orm init`), today or in an earlier release, imports it. Users keep those files without regenerating them.
2. **An application or the user documentation uses it.** The source of the example applications (not their tests and fixtures, which often reach into internals), this repository's docs and skills, and the docs site. Upgrade guides and release notes do not count. An error or refusal message that tells the user or an extension author to call a name is user documentation, and promises that name: the PostgreSQL target's error for a foreign codec descriptor says to "adapt a generic descriptor with `postgresCodec()`", so `postgresCodec` stays published.
3. **Another published package of ours imports it.** Whatever that package's maturity: a family, target, extension, facade or the toolchain. An outside author building the same kind of package needs what ours need. An import by workspace name (`@internal/contract/types`) that the build maps to the published path counts.
4. **An outside product of ours imports it**: Composer, the `prisma` command-line tool, the control plane, create-prisma.
5. **A kept name's declaration names it.** A type that a kept export's signature names (a parameter, an options or return type, a base class) stays, so a user can write the type they pass or receive.

Two rules widen these tests:

- **A type a user annotates their own code with stays**, even when no kept signature names it, unless the user can already write it from kept types. A helper that returns a `where` argument names its return type with the SQL family's `WhereFilter`.
- **A set is kept whole.** When names each stand for one member of a domain a user picks from by their own schema (PostgreSQL's data types, the column helpers that declare a column of each), and one member passes a test, every member stays. Names that only sit together in one module are not a set, and neither are codec ids, which name Prisma's implementation of one representation.

Otherwise the name is not published. Where only a below-GA package of ours uses it, for a seam of that package, it may instead keep a published name with the Early Access prefix (`ea_foo`, `Ea_Foo`, [ADR 330](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).

No published path and no published name contains "internal", because a published name is promised like any other: `InternalError` is published as `InvariantError`.

A name that is not published stays reachable inside its published package, and behaviour does not change:

- A name only its own workspace package uses is dropped from its `exports/` entrypoint, and the package imports it relatively.
- A name that other workspace packages of the same published package use moves to a subpath that `packages/0-shared/publish-surface/src/shells.ts` records as unpublished, with its reason:
  - **Naming.** The subpath is named for the module the name comes from.
  - **Grouping.** When that name is already a published subpath, or when several small modules that one importer uses together, in one plane, and loads anyway would each get a subpath of one or two names, the subpath is named for what it holds: the PostgreSQL target's `sql-literals`, the toolchain's `aggregate-planning`.
  - **Fallback.** Where no such name fits, the name goes to the workspace package's one fallback subpath, named for the package's role and never "internal": the SQL family's `family-wiring`.
  - **What may import a fallback.** A fallback loads everything it holds. A narrow entry point such as `init`, and runtime code, never import a fallback that would load code they do not otherwise need, such as Node built-ins or control-plane code; such a name gets a subpath of its own.
- A name only tests in other packages use moves to the workspace package's `test` subpath, which no shell publishes.

The publish-surface test (`packages/0-shared/publish-surface/test/shells.test.ts`) fails on a subpath that a framework, SQL family, PostgreSQL target or toolchain package exports and that is neither published nor recorded in `shells.ts` as unpublished with a non-empty reason, so every new subpath of a GA platform package is a decision. It does not judge `./package.json` or the `test` subpaths, which no shell publishes.

### Only a facade passes on another package's names

A facade (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) exists to forward the platform's paths an application uses, so it may republish other packages' paths and names. Every other published package, platform package, extension or library integration, publishes only its own names: it does not act as a barrel or a proxy for another package.

A package other than a facade keeps a re-export only for a reason that the owner's path cannot replace:

- **A file we generated imports the name at that path** (test 1): stored migration files import `MigrationCLI` and the migration authoring helpers from a target's `target/migration`; generated `contract.d.ts` files import `RelationKeys` through a facade path that forwards a family's `contract/types`.
- **An outside product imports it there** (test 4): Composer imports `APP_SPACE_ID` from the toolchain's `migration-tools/spaces`.
- **A target built on another target passes its parent's types on**, so a package built on it needs only one target: the MariaDB target re-exports the MySQL target's operation types.
- **A config that names its own family, target, adapter and driver imports the generic `defineConfig`** from `@prisma/orm-toolchain/cli/config-types`, because the facade's `defineConfig` supplies its own driver, takes only a string connection and requires a contract.
- **A page on the docs site teaches the name at that path.** A change in this repository cannot edit the docs site, so the re-export stays, listed, until the page changes. It then goes when [Public API Compatibility](../../Public%20API%20Compatibility.md) allows removing it, as for any other name. For example, the SQL family kept re-exporting `Scalars` and `Shape` on `contract/types` while the docs site taught them from a facade path that forwards it, and dropped them once the page taught `components/runtime`. The exception never holds back a removal the policy requires: when one is due, the page changes in the same release.

A doc in this repository is not a reason: one that teaches a re-exported path moves to the owner's path, or the facade path that carries it, in the same change. The PostgreSQL facade's README taught `Log` from `@prisma/orm-postgres/family-runtime`; it now teaches `RuntimeLog` from `@prisma/orm-postgres/components/runtime`.

An application's code imports only from its facade and its extensions ([ADR 329](ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)), with two exceptions, both in `prisma.config.ts` and both because the facade's `defineConfig` cannot express the config: the generic `defineConfig` above, and a PSL contract that sets a default control policy, whose config calls `prismaContract` from the SQL family and passes `postgresCreateNamespace` from the PostgreSQL target ([ADR 242](ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)). Each lasts until the facade's config accepts that case.

The rule is about names our own published packages declare. A package may re-export a name of a third-party library that its own kept API uses, such as the framework's `BigNumber` from `bignumber.js`, the value a decimal field reads ([ADR 314](ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)), so a user names the exact version we depend on without installing it. Such a re-export is a name the package publishes, judged by the tests above like any other.

Each kept re-export of another `@prisma/orm-*` package's names is listed, with its reason, in `packages/9-public/re-export-exceptions.json`. `scripts/lint-only-facades-re-export.mjs`, run by `pnpm lint:deps`, reads each published package's `api.txt` and fails on a re-export of another `@prisma/` package's names (`<path>: export <name> from …`) or of a whole path (`<path>: everything from …`) from a package that is not a facade and not listed, on a listed exception whose re-export is gone, and on a published package whose kind is unknown or that has no `api.txt`. `FutureCase` and `NonExhaustive`, which the shell build adds to every facade and extension entry ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)), are allowed by the package's kind. Re-exports of third-party names are outside the lint.

## Why

From a package's GA release, the paths and names it publishes are promised until the next major version, on the terms of [Public API Compatibility](../../Public%20API%20Compatibility.md), which also says how names with a level prefix (`ea_`, `preview_`, `rc_`) may change and what happens to them when they are promoted. Removing a promised name needs a major, and adding one never does. So what a package publishes is a decision we live with for a whole major, made once for each path and each name. Two things make that decision easy to get wrong:

- A name nobody outside the package imports is still a promise. Code written for the package's own use, published only because it sat in an exported module, blocks every later refactor of it.
- A package that re-exports another package's names promises them a second time, at a second path, and hides which package owns them. One name re-exported by the framework, the SQL family and four SQL facades is six promises for one declaration.

## Consequences

- Each published package's `api.txt` lists exactly what it publishes, and the API check holds each GA entry, other than one whose prefix marks it below GA, to the promise ([Public API Compatibility](../../Public%20API%20Compatibility.md)). Publishing a new GA path or name is a decision a reviewer judges against the tests above, because it cannot be taken back within the major; a name published with a level prefix can still change until it is promoted.
- Removing a published path or name before a GA release records a break: an entry in the package's `api-breaks.json` whose reason says what the user's import changes to, such as "`@prisma/orm-family-sql/runtime` no longer re-exports it … Import it from `@prisma/orm-framework/components/runtime`", and the pending upgrade instructions say the same.
- A user finds each name at the package that declares it, and an application finds what it uses on its facade.
- Inside a published package, workspace packages still import each other by workspace name, and the shell build maps those names to published paths. A built declaration that still named an `@internal` package would name a package no user can install.

## Alternatives considered

- **Publish every module of a platform package.** Simple, and nothing is ever missing for an outside author, but it promises thousands of names written for one package's own use, and every refactor of them after the GA release needs a major version.
- **Let any package re-export what its users commonly need with it.** Convenient for one import line, but each re-export is a second promise and hides the owner, and a re-export chain (framework, family, facade) multiplies the promises for one declaration.
- **Convert every import across a published package boundary to the published name first, so that re-exports become visible in source.** It cannot land one package at a time: a package that imports the framework by its published name sees the framework's built declarations, while the packages it works with still see the framework's source, so every framework type exists twice and the two copies do not match. The lint reads `api.txt` instead, which shows a re-export however the source writes it.
