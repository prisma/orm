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
  test/…/pack-fixture               test-only pack that keeps the index-type registry covered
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
- **The new repository's first release does not wait for release 8.0 (decided 2026-12-01).** It publishes as soon as an ORM release candidate contains what the source needs and a `prisma` CLI release depends on that release candidate's toolchain, so the CLI overrides can go. Waiting for release 8.0 would leave ParadeDB users with no version that accepts any ORM release after `8.0.0-rc.25` until then.
- **Until release 8.0 its versions are the ORM's release candidates; from release 8.0 they are `8.0.1-ea.N` (2026-11-29, revised 2026-12-01).** A version built for `8.0.0-rc.26` is `8.0.0-rc.26`, with its peers at that exact version, as the ORM's versioning rules ask of every Prisma package before release 8.0 and as the versions this repository published under the name (`8.0.0-rc.1` to `8.0.0-rc.25`) were. Each later release candidate gets its own release. The cost is that no fix can be published between two release candidates. At release 8.0 the version is `8.0.1-ea.0`, with peers `^8.0.1`. The publish refuses a version that is already on the registry or sorts below one, leaving out the old development builds (such as `8.0.0-rc.9-dev.13`, which sorts above every later release candidate). `0.18.0`, the earliest plan, sorts below every version on the registry, so no user's range, update tool or skill run would ever reach it.
- **The package is hand-written and imports only `@prisma/orm-*` packages**, listed as peer dependencies, the way the library-integration record (ADR 328) does it for Better Auth. Today's split into an internal source package and a generated shell exists only because of this repository's build; outside it, one package is simpler.
- **The repository keeps its git history.** The three folders have stable paths in this repository's history, so their history can be carried across.

## Non-goals

- **Handing the repository to the ParadeDB team.** Agreeing that is not work an agent can do. This project makes the handover a repository transfer, nothing more.
- **New ParadeDB features**, such as BM25 indexes in `contract.prisma`. The extension moves as it is.
- **Changing what the published packages export.** Where the extension needs something unpublished, it carries a small substitute and records the gap in its developer notes (as ADR 328 describes). Closing a gap in the published packages is separate work.
- **Moving the other extensions** (pgvector, PostGIS, Supabase, the contrib packs). ADR 313 keeps them here.
- **A general tool for creating extension repositories.** The new repository is set up by hand from this one as a template.

## Place in the larger world

- **This repository's release.** prisma/orm#31251 removed the package's own-version entry, the release plan's handling of it and the publish script's skip. This repository's release procedure and release notes do not mention ParadeDB: the new repository publishes when its maintainers choose, and its `CONTRIBUTING.md` says how its first release retires the release candidates published from here.
- **The framework's own tests.** ParadeDB is the only extension that registers an index type (ADR 210). Integration and end-to-end tests here use it for that, and for the contract-space, PSL and declaration-emit paths. Each such test either moves to the new repository (when it tests ParadeDB) or moves to a test-only pack here (when it tests the framework).
- **The Prisma 7 adoption path.** prisma/orm#31251 removed the mapping of a Prisma 7 `pg_search` extension to this package; Prisma 7's `pg_search` is now read as a plain database extension.
- **The `prisma-8` skill.** prisma/orm#31251 removed ParadeDB from it. Its upgrade flows treat a Prisma package published from another repository like an extension published by someone else, and tell an application and an extension author how to choose the `prisma` CLI's version; a step that a package with versions of its own (or `prisma`) has no release for is taken together with the next step that has one.
- **The docs site (`prisma/web`).** The ParadeDB pages are hidden. They change only to say where the package is maintained, and only if they are published.
- **npm.** Publishing from the new repository needs a trusted publisher configured on npm for this package. Only a Prisma npm admin can do this.

## Requirements across the project

- **The new repository has the same standard of machinery as this one**, cut down to one package: build, typecheck, lint, unit tests, tests against a real ParadeDB database, a check that committed contracts and migrations match their sources, a check of the packed tarball, a check of the manifest, a check of Markdown links, a check of workflow triggers, secret and code scanning, Dependabot with a cooldown, actions pinned by commit hash, DCO sign-off, code owners, issue and pull request templates, agent guidance, a changelog, and publishing through npm trusted publishing with provenance.
- **A test that cannot reach its database fails with a message on how to start one.** It never skips. Today the demo's database test skips in CI, so nothing checks the extension against a real `pg_search`.
- **The new repository finds out early when the ORM breaks it.** A scheduled CI run builds and tests it against the ORM's `dev` packages, published on every push to `main`, beside the run against the versions it declares.
- **The new repository follows the `prisma-8` skill's extension-upgrade flow** to move to each new ORM release, as any outside extension author would. Where the flow fails it, the flow is fixed here.
- **The removal comes first (decided 2026-11-29).** This repository's main need is to stop carrying ParadeDB, so it is deleted here now, before the new repository publishes. The cost is a gap: release candidates cut in between ship no ParadeDB release, and an application that uses ParadeDB stays on the ORM release it is on until the new repository publishes one that accepts a later release. This repository's release notes carry one line for them: stay on `8.0.0-rc.25` until the new repository publishes the first release candidate that contains what its source needs; the upgrade flow then takes them there in one move.

## Shape between slices

- prisma/orm#31251 stopped publishing the package from this repository; the deletion of its source and tests followed in its own pull request. The new repository publishes when its CI and release machinery are done.
- The replay ended at this repository's commit `5a526ee8a9`. After it, `main` changed the three folders only by #31251's deletions and a README edit, so no code needed carrying over.
- The test-only index-type pack lands here before ParadeDB is removed, so the framework's coverage of the index-type registry never lapses.
- Between this repository's deletion and the new repository's first green CI run, nothing runs ParadeDB's tests. The removal-first decision accepts that gap.
- The new repository never publishes a version that names an ORM development build.

## Done when

- `prisma/orm-extension-paradedb` publishes its first version of `@prisma/orm-extension-paradedb` with provenance from its own CI, and a fresh application installs it beside `@prisma/orm-postgres`, emits a contract with a BM25 index, applies its migrations to a ParadeDB database and runs a ranked search.
- Its CI runs every check listed above, its database tests run against a pinned `paradedb/paradedb` image and fail when they cannot connect, and its scheduled run against the ORM's `dev` packages is green.
- npm lists only `prisma/orm-extension-paradedb`'s `publish.yml` as trusted publisher of the package; the one that named `prisma/orm` is removed.
- This repository has no ParadeDB source, shell, demo or release-plan entry. Its documentation no longer describes ParadeDB as part of this repository. Its CI is green with the framework tests moved to the test-only pack.

## References

- [ADR 210 — Index-type registry](../../docs/architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)
- [ADR 242 — Public npm surface](../../docs/architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)
- [ADR 308 — Community packages are named `prisma-orm-<name>`](../../docs/architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)
- [ADR 313 — Postgres extension packs are published by tier](../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md)
- [ADR 328 — A library integration uses only published entrypoints](../../docs/architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)
- [ADR 330 — A maturity level is written in a package's version](../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)
- [Package naming conventions](../../docs/reference/Package%20Naming%20Conventions.md)
- [Extension upgrade flow](../../skills/prisma-8/references/upgrade-extension.md)
- [Maturity project spec](../maturity-versions-and-dependencies/spec.md), non-goal on the ParadeDB handover
