# The ParadeDB extension moves to a repository of its own

## Purpose

This repository is the ORM framework. The ParadeDB extension adds full-text search through `pg_search`, a PostgreSQL extension from a third party, and it has its own release cycle and its own version numbers. Our recorded plan is to take it out of this repository before release 8.0, so that its maintainers can hand it over to the ParadeDB team. The extension moves to its own repository, which builds, tests and publishes it on its own. This repository keeps testing the framework features the extension used to exercise for it.

A second purpose: the extension is the first real Prisma 8 extension built outside this repository. Building it there shows whether the published packages and the extension-author guidance are enough for an outside author. Every gap we find is a gap a community author would hit too.

## At a glance

Before:

```text
prisma/orm
  packages/3-extensions/paradedb/                    @internal/extension-paradedb (source)
  packages/9-public/@prisma/orm-extension-paradedb/  the published shell, built from the source
  examples/paradedb-demo/                            demo app
```

After:

```text
prisma/orm-extension-paradedb
  packages/orm-extension-paradedb/   @prisma/orm-extension-paradedb, hand-written, published from here
  examples/paradedb-demo/            demo app, tested against a real ParadeDB database in CI

prisma/orm
  test/…/fixture-index-type-pack     test-only pack that keeps the index-type registry covered
  (no ParadeDB source, shell, demo or release-plan entry)
```

An application sees no change. It installs the same package under the same name:

```ts
import paradedb from '@prisma/orm-extension-paradedb/control';
```

## Decisions

Each is our current best judgment, with its reason. Any of them can be reopened with evidence.

- **The npm name stays `@prisma/orm-extension-paradedb`.** Prisma still publishes it, and the published-surface record (ADR 242) and the extension-tier record (ADR 313) name a third-party extension that Prisma publishes `@prisma/orm-extension-<name>`, in a package of its own. Keeping the name means no application changes an import. If the ParadeDB team takes it over and publishes it themselves, the community-package record (ADR 308) gives `@paradedb/prisma-orm`; renaming is their call at that time.
- **The repository is `prisma/orm-extension-paradedb`.** No document sets a convention for repository names, so the repository takes the name of the one package it publishes. A GitHub transfer to the ParadeDB org later keeps the history and redirects the old URL.
- **The version line continues at `0.18.0`, published from the new repository at release 8.0.** ADR 330 already gives this package its own numbers, starting at `0.18.0`, and the release procedure and the `prisma-8` skill tell users to write `^0.18.0`. A `0.18.0` published earlier, on the release-candidate line, would have to name the exact `8.0.0-rc.N` and could not accept `8.0.1`. So this repository keeps publishing the package with every release candidate, and the new repository's first publish is `0.18.0`, accepting `^8.0.1`, right after release 8.0 is published. Until then the new repository builds against the ORM's development builds, which match `main`.
- **The package is hand-written and imports only `@prisma/orm-*` packages**, listed as peer dependencies, the way the library-integration record (ADR 328) does it for Better Auth. Today's split into an internal source package and a generated shell exists only because of this repository's build; outside it, one package is simpler.
- **The repository keeps its git history.** The three folders have stable paths in this repository's history, so their history can be carried across.

## Non-goals

- **Handing the repository to the ParadeDB team.** Agreeing that is not work an agent can do. This project makes the handover a repository transfer, nothing more.
- **New ParadeDB features**, such as BM25 indexes in `contract.prisma`. The extension moves as it is.
- **Changing what the published packages export.** Where the extension needs something unpublished, it carries a small substitute and records the gap in its developer notes (as ADR 328 describes). Closing a gap in the published packages is separate work.
- **Moving the other extensions** (pgvector, PostGIS, Supabase, the contrib packs). ADR 313 keeps them here.
- **A general tool for creating extension repositories.** The new repository is set up by hand from this one as a template.

## Place in the larger world

- **This repository's release.** The release plan, `levels.ts`, the publish script and their test fixtures know about the package's own version. All of that goes. The release procedure already covers both cases: "If the package has been removed from this repository by then, it is not in the table, and the notes say who publishes it now."
- **The framework's own tests.** ParadeDB is the only extension that registers an index type (ADR 210). Integration and end-to-end tests here use it for that, and for the contract-space, PSL and declaration-emit paths. Each such test either moves to the new repository (when it tests ParadeDB) or moves to a test-only pack here (when it tests the framework).
- **The Prisma 7 adoption path.** `prisma7-binding.ts` maps a Prisma 7 `pg_search` extension to `@prisma/orm-extension-paradedb/control` by import path. The package still exists under that name, so the mapping stays.
- **The `prisma-8` skill.** Its upgrade flows treat this package as one with its own version that Prisma publishes from this repository. They change to "published from its own repository". The ParadeDB-specific usage guidance moves with the package.
- **The docs site (`prisma/web`).** The ParadeDB pages are hidden. They change only to say where the package is maintained, and only if they are published.
- **npm.** Publishing from the new repository needs a trusted publisher configured on npm for this package. Only a Prisma npm admin can do this.

## Requirements across the project

- **The new repository has the same standard of machinery as this one**, cut down to one package: build, typecheck, lint, unit tests, tests against a real ParadeDB database, a check that committed contracts and migrations match their sources, a check of the packed tarball, a check of the manifest, a check of Markdown links, a check of workflow triggers, secret and code scanning, Dependabot with a cooldown, actions pinned by commit hash, DCO sign-off, code owners, issue and pull request templates, agent guidance, a changelog, and publishing through npm trusted publishing with provenance.
- **A test that cannot reach its database fails with a message on how to start one.** It never skips. Today the demo's database test skips in CI, so nothing checks the extension against a real `pg_search`.
- **The new repository finds out early when the ORM breaks it.** A scheduled CI run builds and tests it against the ORM's `dev` packages, published on every push to `main`, beside the run against the versions it declares.
- **The new repository follows the `prisma-8` skill's extension-upgrade flow** to move to each new ORM release, as any outside extension author would. Where the flow fails it, the flow is fixed here.
- **Users are never left without a release that accepts the ORM release they are on.** The handover is a step of the release-8.0 procedure: this repository's removal merges just before release 8.0 is cut, and the new repository's `0.18.0` is published right after release 8.0 and before its release notes go out. If the new repository is not ready on that day, the removal waits and this repository publishes `0.18.0` itself, as `levels.ts` already provides.

## Shape between slices

- Until this repository's removal pull request merges, this repository is the publisher, with every release candidate. The removal is a step of the release-8.0 procedure (see the requirement above), not a guess at which release candidate is the last.
- Until then the source lives in both repositories. A ParadeDB change merged here after the replay (the replay ends at this repository's commit `5a526ee8a9`) is ported to the new repository; slice 5 checks `git log 5a526ee8a9.. -- <the three paths>` before deleting them.
- The test-only index-type pack lands here before ParadeDB is removed, so the framework's coverage of the index-type registry never lapses.
- While this repository publishes the package, its tests of ParadeDB stay here. They are removed in the same pull request that stops publishing it, by which time the new repository runs the same checks.
- The new repository never publishes a version that names an ORM development build.

## Done when

- `prisma/orm-extension-paradedb` publishes `@prisma/orm-extension-paradedb@0.18.0`, accepting release 8.0, with provenance from its own CI, and a fresh application installs it beside `@prisma/orm-postgres`, emits a contract with a BM25 index, applies its migrations to a ParadeDB database and runs a ranked search.
- Its CI runs every check listed above, its database tests run against a pinned `paradedb/paradedb` image and fail when they cannot connect, and its scheduled run against the ORM's `dev` packages is green.
- This repository has no ParadeDB source, shell, demo or release-plan entry. Its documentation and the `prisma-8` skill describe the package as published from its own repository. Its CI is green with the framework tests moved to the test-only pack.

## References

- [ADR 210 — Index-type registry](../../docs/architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)
- [ADR 242 — Public npm surface](../../docs/architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)
- [ADR 308 — Community packages are named `prisma-orm-<name>`](../../docs/architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)
- [ADR 313 — Postgres extension packs are published by tier](../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
- [ADR 328 — A library integration uses only published entrypoints](../../docs/architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)
- [ADR 330 — A maturity level is written in a package's version](../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)
- [Package naming conventions](../../docs/reference/Package%20Naming%20Conventions.md)
- [Releasing](../../docs/oss/releasing.md), step 3
- [Extension upgrade flow](../../skills/prisma-8/references/upgrade-extension.md)
- [Maturity project spec](../maturity-versions-and-dependencies/spec.md), non-goal on the ParadeDB handover
