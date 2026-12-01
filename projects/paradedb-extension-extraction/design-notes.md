# Design notes: the ParadeDB extension moves to its own repository

## What I checked before planning (2026-11-29)

- **No repository exists yet.** Nothing under the `prisma` org, nothing in GitHub repository or code search outside `prisma/orm` and the hidden pages in `prisma/web`. ParadeDB's own org has `paradedb/drizzle-paradedb`, its official Drizzle integration, and nothing for Prisma.
- **The extension already builds on published entrypoints only.** The built shell imports `@prisma/orm-family-sql/*`, `@prisma/orm-framework/utils/*`, `@prisma/orm-toolchain/migration-tools/spaces` and `arktype`. The internal imports in its source are all rewritten to these by this repository's shell build. ADR 242 keeps `migration-tools` off the facade's republished surface, but extension packs reach it through `@prisma/orm-toolchain`, which is what this package does.
- **ParadeDB is the only extension that registers an index type.** So this repository's tests use it as their only real case of the index-type registry. That is why slice 4 exists.
- **Nothing tests the extension against a real `pg_search` today.** The demo's database test is `describe.skipIf(DATABASE_URL === undefined)`, and CI does not set it for that app.

## Principles

- **Nothing changes in an application's code.** Same package name, same entrypoints. Only the version it installs changes, once the new repository publishes.
- **An outside author's position.** The new repository may use only what npm has. A gap is worked around in the package and written down, never closed by importing from this repository.
- **Removal first.** The first design avoided any gap between this repository stopping and the new one starting. On 2026-11-29 we chose to delete ParadeDB here first, because carrying it was the main cost; until the new repository publishes, no new version is published.

## Alternatives considered

- **Move it straight to the ParadeDB org.** Not possible until they agree, and an agent cannot agree it. A repository of ours, transferred later, gets the same end with no wait.
- **Rename the package now to `@paradedb/prisma-orm`** (ADR 308's name for a package the ParadeDB team publishes). We do not own that scope, and every application would change its imports twice if the handover takes a different shape. The publisher renames it if they want to.
- **Keep the internal-source-plus-shell split in the new repository.** The split exists so that this repository can publish one module from exactly one package. With one package, the split is only cost.
- **Keep ParadeDB in this repository's test dependencies, from npm, for the framework tests.** The framework's tests would then depend on a package released from another repository, which is released after the framework changes. A framework change that breaks it would fail here only after a ParadeDB release. A test-only pack keeps the coverage in the same pull request as the change.
- **Keep the `0.x` line (`0.18.0`).** The first plan did, because the release notes and the `prisma-8` skill announced it. #31251 removed those announcements, and `0.18.0` sorts below every version the package has published since August, so nothing would ever reach it. Rejected for the ORM release candidates' versions until release 8.0, then `8.0.1-ea.0` (see the spec).
- **For the gap between ParadeDB's last release candidate and its first release, cut no release candidate after `rc.25`, or have the new repository publish one release per release candidate.** Either would cover ParadeDB alone. On 2026-12-01 we reconsidered the second in part: from its first release, which no longer waits for release 8.0, the new repository publishes one version per release candidate, at that release candidate's version, and a nightly check reports a release candidate it has no version for once the `prisma` CLI is built on it. The gap before the first release stays covered by the skill, which takes a step that a package has no release for together with the next step that has one, which also covers another extension that skips a release candidate, a tilde-pinned extension that skips a minor after 8.0, and the `prisma` CLI.

