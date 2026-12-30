---
type: ADR
title: "Public npm surface: single `@prisma` scope with consolidated publish packages"
description: "All published packages are `@prisma/orm-*`: facades, extensions, library integrations, and the platform packages they are built on. All others are private. Each module is published from one package, and others re-export it, never bundle a copy. Application code imports from the facade and extensions, with two exceptions in the config. No package of this repository publishes a command: the `prisma` command runs ours."
x-belongs-to: "/design/subjects/packages-and-layering.md"
---

# ADR 242 — Public npm surface: single `@prisma` scope with consolidated publish packages

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Packages and layering](../../design/subjects/packages-and-layering.md). <!-- recall -->

> **Partially superseded by [ADR 324](ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md) (2026-11).** The emitter no longer picks an import root by reading the application's manifest, and a decomposed install is no longer read from it. The config names the modules generated files import from, and the facade puts them there; "Who each package is for" now says so. The sentence under "Decomposing a facade" that "the emitter reads that from the manifest" describes the earlier mechanism. The rule that generated code imports only from packages the application depends on directly stands.

> **Amended (2026-11): library integrations.** Prisma also publishes packages that connect an outside library to an application's Prisma 8 client. Such a package is named `@prisma/orm-<library>`, after the library and with no word for the kind of package: `@prisma/orm-better-auth`. An application installs one beside its facade, as it does an extension pack. A package of this kind that someone else publishes follows [ADR 308](ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md).

## Decision

An application that uses Prisma ORM against Postgres imports from **one** package, the facade `@prisma/orm-postgres`, and declares it together with the platform packages the facade is built on:

```jsonc
// package.json
{
  "dependencies": {
    "@prisma/orm-postgres": "^8.4.0",
    "@prisma/orm-framework": "^8.4.0",
    "@prisma/orm-family-sql": "^8.4.0",
    "@prisma/orm-target-postgres": "^8.4.0",
    "@prisma/orm-toolchain": "^8.4.0"
  }
}
```

The facade wires the platform packages together and re-exports what application code needs. It names them as peer dependencies rather than bringing its own copies, so the application holds exactly one copy of each ([ADR 329](ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)):

```text
@prisma/orm-postgres            facade: wiring + re-exports
@prisma/orm-framework           contracts, components, runtime core
@prisma/orm-family-sql          SQL-family contract, lanes, runtime
@prisma/orm-target-postgres     target package: target descriptor + adapter + driver
@prisma/orm-toolchain           CLI commands, emitter, config-loader, LSP
```

Every published package lives under the single `@prisma` scope. Every other workspace package is `"private": true`: it exists for code organization and layering guardrails, and reaches npm only as a subpath entrypoint of a published package (for example, the SQL runtime is importable as `@prisma/orm-family-sql/runtime`).

| Published package | Role |
|---|---|
| `@prisma/orm-postgres`, `orm-sqlite`, `orm-mysql`, `orm-mariadb`, `orm-mongo` | database facades — an application imports from one |
| `@prisma/orm-extension-postgis`, `-pgvector`, `-supabase`, `-arktype-json`, `-middleware-cache`, `@prisma/orm-postgres-contrib` | optional extension packs, additive installs |
| `@prisma/orm-better-auth` | library integration, an additive install, named `@prisma/orm-<library>` |
| `@prisma/orm-framework` | target-agnostic runtime: contract, components, authoring surface |
| `@prisma/orm-toolchain` | dev/build tooling: CLI commands, emitter, config-loader, language server, telemetry, vite plugin |
| `@prisma/orm-family-sql`, `@prisma/orm-family-mongo` | family domains |
| `@prisma/orm-target-postgres`, `orm-target-sqlite`, `orm-target-mysql`, `orm-target-mariadb`, `orm-target-mongo` | target packages, each exposing entrypoints under `/target`, `/adapter` and `/driver`; `orm-target-mariadb` publishes only MariaDB's own packages and depends on `orm-target-mysql` for the MySQL packages it extends |

## What an application depends on

One facade, the platform packages that facade names as peer dependencies, and whatever extension packs and library integrations it installs. `prisma orm init` writes those lines. The application declares the platform packages so that it holds one copy of each; its code imports from the facade and the extensions, with two exceptions in `prisma.config.ts`, described under "Who each package is for" below: a PSL contract that sets a default control policy, and a config that names its own family, target, adapter and driver.

An application should import only from packages it lists, because strict package managers refuse anything else, and its code imports only from the facade. So the facade must give every module an application uses a path of its own, and it does so by republishing the module. A republished entrypoint re-exports the platform package that owns the module, and never copies it, so that each module exists once in the application (the identity rule under "Why entrypoints, not bundles").

| What the application reaches for | PostgreSQL facade entrypoint |
|---|---|
| the client, in its three forms | `@prisma/orm-postgres/{runtime,serverless,static}` |
| the config and the contract builder | `.../{config,contract-builder}` |
| a control client for running migrations and other control operations from code, already wired to the target, adapter and driver | `.../control` |
| what `prisma orm init` adds to a new project | `.../init` |
| the target's and the family's descriptor, as each module's default export | `.../{target,family}` |
| the helper a scaffolded migration file imports | `.../migration` |
| the types a generated `contract.d.ts` imports | `.../contract-types` |
| the types that files written by earlier releases import | `.../{contract/types,family-contract/types,target/codec-types,target/operation-types}` |
| the modules generated migration files import | `.../{target/migration,family/control,target/planner-target-details}` |
| the runtime and query surfaces of the SQL family and the framework | `.../{family-runtime,orm-client,builder/runtime,builder/types,components/runtime}` |
| column types, codec ids, full-text search, and the target's runtime descriptor | `.../{adapter/column-types,target/codec-ids,target/full-text,target/runtime}` |
| the on-disk migration format and the Vite plugin | `.../{migration-tools/aggregate,migration-tools/hash,migration-tools/io,migration-tools/spaces,vite-plugin-contract-emit}` |

That is the whole list for PostgreSQL. Each other facade publishes only those of these entrypoints that its database has: for example, only PostgreSQL has `serverless` and `target/full-text`, only PostgreSQL and MongoDB have their own `target` and `family`, and the MariaDB facade has no `init`. A few entrypoints exist only on other facades:

| Facade | Also publishes |
|---|---|
| `@prisma/orm-sqlite`, `@prisma/orm-mariadb` | `adapter/codec-types`, which `contract.d.ts` files from earlier releases import |
| `@prisma/orm-mysql` | `adapter/codec-types`, for the same reason, and `define-contract` |
| `@prisma/orm-mongo` | its own `bson` module, the MongoDB family's query modules (`orm`, `query-builder`, `query-ast/execution`, `value`), and the `family-contract` root |

Each facade's full list is the `exports` field of its `package.json`. Where the facade's own code already owns a name, a republished entrypoint takes a qualified one: `runtime` is the facade's Postgres client and `family-runtime` is the SQL family's.

The facade republishes single entrypoints, never a whole platform package, because every path it publishes is promised until the next major version. The list is what applications, generated files and the user documentation import, and no more. The general helpers (`@prisma/orm-framework/utils/*`), the drivers, and the parts of a control stack (the target's, adapter's and driver's `control`) stay out: an application does not need Prisma for a cast, a facade wires its own driver, and the facade's `control` gives the assembled control client. Two types of the general helpers are the exception, by name and not by path: `FutureCase` and `NonExhaustive`, which write a set of values that a later release may add to ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)). Every entry of a facade or an extension re-exports both as types, for the reason given below; no `utils/*` path is forwarded. Extension packs, and tests that drive the migration planner or runner by hand, build against the platform packages.

The facade also has to name the types that an application's declarations mention. An application that exports its contract and builds with `declaration: true` asks TypeScript to write the contract's inferred type into a `.d.ts` file, and that type refers to types declared in the platform packages and in `temporal-spec`. TypeScript can write such a reference only if it can name a module the application may import. Under pnpm's isolated layout it does not use the application's own links to the platform packages, even though the application lists them: it knows only the `node_modules/.pnpm/…` path it followed from inside the facade, refuses to write that path, and stops with TS2742 ("cannot be named without a reference to … This is likely not portable"). That is what the test below shows with TypeScript 5.9; `temporal-spec`, which the application does not list at all, fails the same way. It succeeds when a module the contract file imports re-exports the type. So each facade's `contract-builder` entrypoint re-exports, as types, every type that the result of its `defineContract` refers to, and the emitted file names each of them through that entrypoint, for example:

```ts
// src/contract.ts
import { defineContract } from '@prisma/orm-postgres/contract-builder';
export const contract = defineContract(/* the contract definition */);
```

```ts
// part of src/contract.d.ts, as TypeScript emits it
readonly storageHash: import("@prisma/orm-postgres/contract-builder").StorageHashBase<string>;
```

A SQL contract's type includes the target's codec map and operation map: for each column type the target supports, the TypeScript types a query reads and writes for it, and the argument types of the operations on it, such as full-text search options. The SQL family builds both maps from the definition, merging in the extensions' entries, so they have no name TypeScript could use, and the contract's type writes them out in full. A SQL facade therefore re-exports every type in its target's maps, such as `PgInterval` and `FullTextRankOptions`, even for a contract that uses neither, and a new codec type or operation argument type in a target is a new re-export. A Mongo contract's type includes the family and target packs themselves, so each pack's package exports an interface for its pack (`MongoFamilyPack`, `MongoTargetPack`), the facade re-exports those, and the declaration names the packs instead of writing out their structure.

The same holds for types an application's own code reaches by taking a value apart. An exported value whose inferred type is a narrowed value of an open union, or holds its discriminant, such as `export const kind = geometry.type`, prints `FutureCase`; one that holds an open union of strings written on a property, such as a runtime error's `category`, prints `NonExhaustive<…>`. Both are declared in `@prisma/orm-framework/utils/types`. TypeScript names them only through an entry the application's file imports, and a file may reach an open set through an entry that does not name it, such as a middleware context's `scope` reached from `@prisma/orm-postgres/runtime`. So `entryTypeReexports` in `packages/0-shared/publish-surface/src/shells.ts` declares that every entry of a facade or an extension re-exports both as types, the shell build writes that line into each entry, and TypeScript prints them through the entry the application imports. The platform packages do not re-export them: extension authors build against `@prisma/orm-framework` and import them from `utils/types`. The line covers only these two types. A set written with the helper around a named type, such as a middleware context's `mode`, `NonExhaustive<RuntimeMode>`, also needs that named type re-exported from the entry the application imports, and `@prisma/orm-postgres/runtime` does not re-export `RuntimeMode`; that gap is older than the helper. An application's declaration then reads, for example:

```ts
// part of src/geometry.d.ts, for `export const kind = geometry.type`
export declare const kind: import("@prisma/orm-extension-postgis/geojson").FutureCase | "Point" | "LineString" | …;
```

[`declaration-emit.test.ts`](../../../packages/9-public/@prisma/orm-framework/test/declaration-emit.test.ts) checks this. Like the other tests in that package, it packs the published packages and installs them with pnpm, here into an application that lists what this section says. It emits declarations for a contract of each facade, for contracts that use the Postgres extensions, for rows read through an emitted contract, and for values taken from an open set (`ColumnDefault`, `Geometry`, a runtime error's `category`, and a middleware context's `scope` from a file that imports only `@prisma/orm-postgres/runtime`), and fails when a type one of those names cannot be named.

## Who each package is for

The package boundary states the audience, so "is this public API?" needs no documentation lookup:

- **App developers** import from the facades and the extensions, and run the `prisma` command. Nothing else appears in application code or in a tutorial's code, with two exceptions:
  - A config that names its own family, target, adapter and driver (its own driver with a driver-specific connection, or no contract at all) imports the generic `defineConfig` from `@prisma/orm-toolchain/cli/config-types`, because the facade's `defineConfig` supplies its own driver, takes only a string connection and requires a contract ([ADR 345](ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package%27s%20names.md)).
  - A config whose PSL contract sets a default control policy, which says whether Prisma manages the contract's tables by default, passes `defineConfig` a contract source it builds itself: `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider`, whose options include `postgresCreateNamespace` from `@prisma/orm-target-postgres/target/types` because a source built by hand must supply every PostgreSQL setting `defineConfig` would. `defineConfig` has no option for the policy. The PostgreSQL facade's README shows the whole config, under [A PSL source with a default control policy](../../../packages/3-targets/postgres/9-facade/README.md#a-psl-source-with-a-default-control-policy).
- **Code inside an application that reaches further into the platform,** such as a codec lookup built by hand, is extension code, wherever it lives. It imports the platform package, as an extension author does.
- **An application's `package.json`** declares the platform packages its facade names, which `init` writes.
- **Generated code** imports only from packages the application directly depends on — never from transitive dependencies, which strict package managers refuse to resolve and which the application has no version contract with. The facade's `defineConfig` names the modules generated files import, and the facade republishes them as its own entrypoints: a generated `contract.d.ts` imports `@prisma/orm-postgres/contract-types` ([ADR 324](ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)).
- **Extension authors** build against the platform packages (`orm-framework`, the families, the target packages), and name each of them as a peer dependency. So do decomposed installs. Applications reach the same modules through their facade's entrypoints, and the copies the application installs are the only ones, so the extension and the application share one copy of each ([ADR 329](ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)). One extension of ours builds on a facade instead: `@prisma/orm-extension-supabase` wraps the client the PostgreSQL facade builds, so it names `@prisma/orm-postgres` as a peer and imports the parts of that client it reuses from the facade, under names that carry the Early Access level, such as `ea_buildPostgresQueryMembers`. It is the only such extension.
- **Nobody** installs a private workspace package; they are not on npm.

Platform package names are strict and symmetric: `orm-family-sql`, not `orm-sql`. These names are typed by tooling and generated code, not by humans running `npm install`, so regularity beats brevity.

## Decomposing a facade

A facade is thin: real wiring code, with the platform packages as peer dependencies. It bundles nothing. An application that outgrows the default wiring — say it needs a custom Postgres adapter — already declares the platform packages, and recomposes them itself:

```ts
import { createSqlExecutionStack } from '@prisma/orm-family-sql/runtime'
import postgresDriver from '@prisma/orm-target-postgres/driver/runtime'
import postgresTarget from '@prisma/orm-target-postgres/target/runtime'
import { myPooledAdapter } from './my-adapter' // replaces @prisma/orm-target-postgres/adapter/runtime

const stack = createSqlExecutionStack({
  target: postgresTarget,
  adapter: myPooledAdapter,
  driver: postgresDriver,
})
```

An application imports the runtime entries, as here, and not the `/driver` aggregate, because an aggregate re-exports every published entry of its namespace, the control-plane entries included.

Because the application already declares the platform packages the facade was built on, the decomposed install keeps exactly that combination, minus the part being replaced. (Every package has the same release number, such as `8.3`, and its own version within that release; see [ADR 330](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md).)

Decomposing means dropping the facade from the application's declarations; the platform packages are already there. Scaffolding a decomposed project is a different template rather than the same one under a different import root — `prisma orm init` writes an application around a facade's `runtime` entrypoint, which is that facade's own wiring code and has no counterpart in a layout that does the wiring itself.

## Why entrypoints, not bundles: module identity

The runtime recognises some of its values by which copy of a module made them, such as the private field a data-type value carries, so that recognition only works when a given module exists **once** in an application's module graph. For the same reason, every published package names the platform packages it uses as peer dependencies ([ADR 329](ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)). This yields the core packaging rule:

> Every internal module is published from exactly one package. Consolidation happens by re-exporting internal packages as subpath entrypoints of a single published shell — never by bundling the same code into multiple packages.

So `@prisma/orm-family-sql` is a shell whose entrypoints map 1:1 onto the internal SQL-family packages:

| Internal workspace package (private) | Published entrypoint |
|---|---|
| `packages/1-framework/0-foundation/contract` | `@prisma/orm-framework/contract` |
| `packages/1-framework/1-core/framework-components` | `@prisma/orm-framework/components` |
| `packages/1-framework/2-authoring/psl-parser` | `@prisma/orm-framework/psl-parser` |
| `packages/2-sql-family/1-core/contract` | `@prisma/orm-family-sql/contract` |
| `packages/2-sql-family/5-runtime` | `@prisma/orm-family-sql/runtime` |
| `packages/3-targets/postgres/2-adapter` | `@prisma/orm-target-postgres/adapter/*` |
| `packages/3-targets/postgres/3-driver` | `@prisma/orm-target-postgres/driver` |
| `packages/1-framework/3-tooling/cli` | `@prisma/orm-toolchain/cli` |

(The complete mapping lives in `docs/reference/Package Naming Conventions.md`.)

A facade's republished entrypoints are the same rule applied twice: `@prisma/orm-postgres/family-runtime` and `@prisma/orm-family-sql/runtime` are two names for one module, because the facade forwards to the platform package rather than carrying its own copy. Only the facade's own wiring source is compiled into the facade.

Internal packages keep their granularity — they remain the unit of code organization and of dependency-direction guardrails. The published shells are an outer skin, not a reorganization of the source tree.

A platform package publishes only the entrypoints someone outside it needs, because every published path and name is promised until the next major version. `packages/0-shared/publish-surface/src/shells.ts` lists them for each internal package that has others, such as the planner modules of the PostgreSQL target. An unlisted module is still bundled, and the other internal packages of the same published package import it by its workspace name, but no path publishes it, and the shell build fails if a published declaration or another published package refers to it. An internal package with no root module can get a package-level path, such as `@prisma/orm-framework/contract`, that re-exports its published entrypoints and nothing else, so it promises no name that a single entrypoint does not. The path is published only when someone outside the package imports it, like any other: `@prisma/orm-target-postgres/target` and `/adapter` are not, because everything they re-exported is on an entrypoint of its own. An entrypoint is left out of the package-level path when re-exporting it there would add names the last release did not publish on that path: `@prisma/orm-framework/contract/stored-format`, wiring our own packages use to read every kind of stored file, is the one such case. [ADR 345](ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package%27s%20names.md) gives the tests a path or name must pass to be published.

The consolidation boundaries follow the domain directories, and the dependency graph guarantees they compose acyclically: framework ← families ← targets ← facades, extensions on top, tooling depending only on the framework. The families are disjoint (SQL never imports mongo, and vice versa).

## The framework/toolchain split

`packages/1-framework` publishes as two packages, split along its layer boundary:

- `@prisma/orm-framework` — layers `0-foundation`, `1-core`, `2-authoring`: everything application code and emitted contracts reach **at runtime**.
- `@prisma/orm-toolchain` — layer `3-tooling`: the CLI, emitter, config-loader, language server, telemetry, and vite plugin, along with their heavy dependencies (prettier, clipanion, vscode-languageserver).

The split exists for deployment weight: a serverless bundle traces the runtime import graph and should not drag in a compiler toolchain.

The split is a necessary condition for that, not yet a sufficient one. Packages in the runtime layers still reach tooling — the families and targets depend on the emitter and migration tooling — so today a deployed application's dependency graph does include `@prisma/orm-toolchain`, and bundle weight still relies on tree-shaking. Making the separation structural requires moving those runtime-bound surfaces out of the tooling layer, which is the emitter-placement question left open below. The package boundary is drawn where it will need to be; the dependencies have yet to follow it.

## The `prisma` command

No package of this repository publishes a command. `@prisma/orm-toolchain` publishes the `orm` command family as code, at `@prisma/orm-toolchain/cli`, and the unified `prisma` command, which has its own repository, mounts it. So a user has one command for all of Prisma's products. A workspace-local `prisma` command on `@internal/cli` serves only this repository's own examples and tests.

## Repository layout: `packages/9-public/`

Publishability is a directory property. Every publishable package lives under `packages/9-public/`, extending the numbered-layer convention (`9` = the outermost, user-visible layer). Scoped packages nest under an `@prisma/` directory so the on-disk path mirrors the published name:

```text
packages/9-public/
  @prisma/
    orm-postgres/          # facades (wiring code lives here)
    orm-sqlite/
    orm-mongo/
    orm-extension-postgis/
    ...
    orm-framework/         # platform shells (entrypoint re-exports)
    orm-toolchain/
    orm-family-sql/
    orm-family-mongo/
    orm-target-postgres/
    orm-target-sqlite/
    orm-target-mongo/
```

`pnpm-workspace.yaml` includes the scoped level (`packages/9-public/@prisma/*`). Lint enforces the invariant in both directions: no package outside `9-public` may be publishable, and every package inside it must be. Import-allowlist and dependency-cruiser rules likewise permit only published names in emitted output and in anything a user compiles.

## Consequences

- Every Prisma Next package on the npm registry has a stated audience; internals are structurally absent rather than "present but discouraged".
- Generated code and documentation reference only published names; the private workspace names cannot leak because they do not resolve outside the repo. Those names are `@internal/*`, with `@repo/*` for the repository's own tooling — two scopes that cannot be mistaken for a published `@prisma/*` name, which the single old scope could not offer once it stopped matching what shipped.
- Extension packs name the platform packages they use as peer dependencies (e.g. `@prisma/orm-target-postgres`), and the application declares those packages in both the facade and decomposed configurations, so an extension and the application's client share one copy of each.
- Each release publishes the packages together, and each package gets its own version within the release ([ADR 330](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)).
- Adding a new database means adding one target package, one facade, and (if it starts a new family) one family package — the public surface grows by two or three packages, not by a per-module count.

## Deferred decisions

1. **Emitter placement.** The emitter sits in the tooling layer, but the SQL family and config-loader depend on it and emitted contracts import it. Either it moves into `orm-framework`, or its type-only surface is split from its code-generating surface. Requires an inventory of what emitted code actually uses.

Language-server distribution is settled: the language server ships inside `orm-toolchain` as code, and publishes no module entrypoint of its own. An editor reaches it by spawning the CLI's `lsp` command and speaking the protocol over stdio, which is how a language server is consumed — nothing imports it. A published entrypoint would have been surface with no importer, and the split from the CLI was for code organization rather than API. If a VS Code extension needs a standalone artifact, that is a build output of the extension, not an additional published package.

## Alternatives considered

### A second npm scope for internals (`@prisma-orm/*`)

Publishing the platform/internal packages under a separate scope was attractive as a visual separation of public from internal. Rejected:

- A single scope proves ownership. A second prisma-ish scope trains users to trust lookalike scopes, which is precisely the pattern typosquatters exploit; enterprise supply-chain review also flags unfamiliar scopes.
- Near-collisions are guaranteed confusion: `@prisma/orm-postgres` and `@prisma-orm/postgres` would be different things.
- npm's unpublish policy blocks removing any package that another published package depends on, so a second scope cannot be trialed reversibly once a facade depends on it.
- A second org permanently doubles token, provenance, 2FA, and permission administration.

The underlying itch — too many packages of unclear audience in one scope — is solved better by shrinking and structuring the published set, which this ADR does. Defensively registering the `@prisma-orm` org and leaving it empty is still worthwhile.

### Letting application code import the platform packages

The facade would carry only its own wiring, and an application would install `@prisma/orm-family-sql` or `@prisma/orm-toolchain` alongside it whenever it needed the ORM client, the SQL builder, or migration tooling. Nothing would have to be republished, and the facade would stay genuinely thin.

Rejected because it gives up the property the facade exists for. An application would again accumulate several Prisma dependencies whose correct combination it has to maintain by hand, and each one is a version contract it can get wrong: upgrading the facade without upgrading the family resolves to two copies of the SQL runtime, and the failure is silent — both copies type-check and behave identically in isolation, and the divergence only shows up as an `instanceof` that stops holding. Republishing costs the facade a generated re-export per surface and nothing at runtime, since a re-export is not a copy.

### Publishing every workspace package

The zero-effort option: keep publishing each internal package under its own name. Rejected because the registry surface then documents nothing — users cannot tell facade from internal, tutorials accrete deep imports of internals, and every internal package name becomes de-facto public API that is breaking to rename. The visible symptom was applications with a dozen-plus direct Prisma dependencies just to talk to one database.

### Bundling internals into each facade

Compile each facade with its internal dependencies inlined (the classic esbuild approach), publishing only the facades. Rejected on correctness: two published packages that both inline the same internal module ship two copies, breaking the values each copy recognises as its own and extension peer-dependencies. It also forecloses decomposition — a user could not replace the adapter if the adapter were sealed inside the facade.

### One framework package instead of framework + toolchain

Simpler by one package, and "the framework domain as a whole" is a clean conceptual unit. Rejected because the tooling layer's dependencies (a compiler, a formatter, a language server) would then sit in the runtime dependency graph of every deployed application, which serverless deployments pay for directly. The layer boundary already exists in the source tree; publishing along it costs nothing extra now, whereas splitting later would be a breaking change.

### Relaxed platform naming (`orm-sql` instead of `orm-family-sql`)

`orm-sql` reads better, and no SQL facade exists to collide with. Rejected to keep the name grammar uniform (`orm-family-<x>`, `orm-target-<x>`): platform names are consumed by tooling and generated code, where regularity matters and ergonomics do not, and the mongo side needs the full grammar anyway (`orm-mongo` the facade vs `orm-family-mongo` vs `orm-target-mongo`).

### Re-exporting whole type modules from `contract-builder`

`export type * from '<module>'` for each module a contract's type draws on would cover a new codec or operation type without a new line. Rejected because it republishes whole platform modules rather than the types a contract names. The Postgres `contract-builder` would grow from about 90 exports to about 460, most of them internal functions and constants that would then fill the import completions of the entrypoint users write contracts with. The modules also clash: the SQL family's core and authoring layers each declare a different `SqlNamespaceFactory`, so the facade would have to pick one or invent a name for a platform type. And it does not remove the upkeep, since a type in a new module still needs a new line. The named list costs one line per new type, and the declaration-emit test fails when one is missing, because every SQL contract writes out the target's full codec and operation maps.

### A command of the ORM's own, `prisma-next`

An unscoped package `prisma-next` that held nothing but the command, with no `exports`, `main` or `types`. Its `dist` was a copy of the CLI's or a launcher for `@prisma/orm-toolchain`, and each facade carried a launcher as well. It gave users a short name to install. Rejected: the unified `prisma` command runs the same commands, so parsing, help and rendering would exist twice. Two other ways to publish that command also lost: renaming the CLI's workspace package would have put an unscoped name among the internal ones, and a package that starts another installed package adds a step at run time and a second install for one command.
