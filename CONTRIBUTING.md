# Contributing to Prisma 8

Thanks for your interest in Prisma 8. This document is the entry point for external contributors. Maintainer-onboarding lives elsewhere ([`AGENTS.md`](./AGENTS.md), [`docs/onboarding/`](./docs/onboarding/)) and may be linked as deeper-dive reference, but you do not need it to file a bug report or open a PR.

## Status — please read first

- **What is Generally Available (GA) stays compatible for all of Prisma 8.** A pull request may break something GA only in the next major version. [What stays compatible](./docs/oss/versioning.md#what-stays-compatible) says what the promise covers and lists its five exceptions, and [Which packages are at which level](./docs/oss/versioning.md#which-packages-are-at-which-level) says what is GA. Something below GA, such as MongoDB or SQLite support, may still change in any release.
- **A change that users or extension authors must act on carries upgrade instructions.** The [upgrade instruction lifecycle](./upgrade-instructions/README.md) says how to write them. Each release publishes them under [`skills/prisma-8/upgrading/`](./skills/prisma-8/upgrading/), and the `prisma-8` skill applies them.
- **Only the latest Prisma 8 release receives fixes, security fixes included.** Prisma 7 is maintained on the `v7` branch. See [Supported versions](./docs/oss/versioning.md#supported-versions).
- **New projects should start on Prisma 8.** The gap you are most likely to hit is a feature that is not built yet, and the [`prisma-8` skill](./skills/prisma-8/) lists them. Existing [Prisma 7](https://www.prisma.io/docs/orm) applications should migrate incrementally. Prisma 7 continues on the [`v7` branch](https://github.com/prisma/orm/tree/v7), maintained for eighteen months after release 8.0 was published.

## Before you start a substantive change

Target `main` for Prisma 8 and `v7` for Prisma 7. Prisma 7 takes fixes, and features from the community that fit its design; [supported versions](./docs/oss/versioning.md#supported-versions) says what each version receives.

For typo fixes, doc nits, small bug fixes, and obvious improvements: **just open a PR**.

For anything substantive — a new feature, a refactor, a new operation, a new adapter, or anything you are not confident a maintainer would automatically agree with — **please open an issue first** so we can give you direction-fit feedback before you invest implementation time. Maintainers will respond within 5 business days. This saves both sides effort: a half-day issue conversation can prevent a one-week PR rewrite.

A new feature in Prisma 8 merges only once the project's governing documents contain the decision to have it. A maintainer makes that decision, and the text can be part of your PR. [Our policy on new features](./docs/oss/new-features.md) says what counts as a feature, and which changes need no decision.

If your change is substantial, expect that landing it may require coordination on follow-up work (docs, examples, related packages). Maintainers will tell you if that's the case when you open the issue.

## Prerequisites

You need:

- **Node.js** matching the `engines.node` field in [`package.json`](./package.json) (currently `>=24`). We recommend installing via [`mise`](https://mise.jdx.dev/) using the in-repo `.tool-versions` / `mise.toml` (the repo's CI uses `mise` to provision the right Node version, so following the same path keeps you aligned).
- **pnpm** via Corepack: `corepack enable` and then any `pnpm` command will use the version pinned by `packageManager` in `package.json`. Do not install pnpm globally with another package manager.
- **git** with commit signoff configured (see [DCO](#developer-certificate-of-origin-dco) below).

Optional, only needed for specific test suites:

- **Docker / `docker compose`** — required only for the Cloudflare Worker integration tests (`pnpm test:vite-plugin`). All other test suites (unit, e2e, integration) use embedded databases (PGlite for Postgres, mongodb-memory-server for Mongo) and don't need Docker.

## Setup

```bash
git clone https://github.com/prisma/orm.git
cd orm

corepack enable                      # if you haven't already
pnpm install --frozen-lockfile
pnpm build                           # required before running most test suites
```

If `pnpm install` warns about a Node version mismatch, your shell isn't pointing at a Node version that satisfies `engines.node`; fix your environment rather than working around it (see the project's `mise` setup).

## Running checks

The repository uses [Turbo](https://turbo.build/repo/docs) to scope tasks to changed packages, so most commands are fast on warm caches. Pick the suite that matches the scope of your change:

| Change scope                       | Command                              |
| ---------------------------------- | ------------------------------------ |
| Type errors only                   | `pnpm typecheck`                     |
| Lint / formatting                  | `pnpm lint`                          |
| Unit tests in `packages/**`        | `pnpm test:packages`                 |
| Examples                           | `pnpm test:examples`                 |
| Postgres / SQLite e2e              | `pnpm test:e2e`                      |
| Database integration               | `pnpm test:integration`              |
| Vite plugin / Cloudflare Worker    | `pnpm test:vite-plugin` *(Docker)*   |
| Everything                         | `pnpm test:all`                      |

Other useful commands:

```bash
pnpm lint:fix                        # auto-fix lint issues
pnpm lint:deps                       # validate package layering and imports
pnpm lint:manifests                  # check publishable packages declare a license
pnpm fixtures:check                  # regenerate and diff contract fixtures
```

Before opening a PR:

```bash
pnpm typecheck && pnpm lint && pnpm test:packages
```

If your change touches the SQL or Mongo runtime, also run `pnpm test:integration` and/or `pnpm test:e2e`.

## Developer Certificate of Origin (DCO)

Every commit on a PR must be signed off under the [Developer Certificate of Origin 1.1](https://developercertificate.org/). The DCO is a lightweight statement that you have the right to submit the contribution under the project's license (Apache-2.0); it is *not* a Contributor License Agreement and does not transfer copyright. (For the reasoning behind choosing DCO over CLA, see [`docs/oss/governance.md`](./docs/oss/governance.md#contributor-provenance).)

To sign off a commit, append a `Signed-off-by:` trailer with `git commit -s`:

```bash
git commit -s -m "feat(sql-orm-client): add SomeFeature"
```

This adds:

```text
Signed-off-by: Your Name <your.email@example.com>
```

The trailer name and email must match the commit author. If you forget, you can sign off the most recent commit with:

```bash
git commit --amend --signoff
```

A GitHub status check will fail if any commit on the PR is missing a `Signed-off-by:` trailer that matches the author. The check links to a per-PR remediation page if you need to retroactively sign off a series of commits.

## Pull request expectations

When you open a PR, the [pull request template](./.github/PULL_REQUEST_TEMPLATE.md) will be pre-filled. Please:

1. **Link the issue you opened** (or "n/a — small change" if you skipped step 1 because the change was small).
2. **Summarise the change** in one or two sentences focused on *why*, not file-by-file *what*.
3. **Tick the kind of change**: every kind your PR contains, at least one. The release notes list each change under its kind, and the `Kind of change stated` check fails until a kind is ticked. It skips bot accounts, and passes a pull request opened before the check started that has no section at all; the release-notes drafter judges the kind of those itself. [Kinds of change](./docs/releases/README.md#kinds-of-change) says how to choose.
4. **List the testing you ran.** "Ran `pnpm test:packages`" is fine for small changes; bigger changes should run more.
5. **Confirm DCO signoff.** The status check will tell you if anything is missing.

A few conventions that will save review round-trips:

- **One logical change per PR.** If you find an unrelated bug while working, file a separate issue or open a separate PR. The same bug in another place is not unrelated: see [Fix the cause, everywhere it occurs](#fix-the-cause-everywhere-it-occurs).
- **Conventional commit titles.** Maintainers write the release notes from your PR's title and description, so `feat(sql-orm-client): support computed includes` is more useful than `update sql-orm-client`. The section a note goes in comes from the Kind of change boxes, not from the title's type. Common prefixes: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`.
- **Update tests in the same PR.** A behavioural change without a test usually triggers a review comment asking for one.
- **Keep a GA API working when you replace it.** Add the new form beside it, mark the old one deprecated, and move our own call sites to the new one; the old form goes in the next major version. For internal code and for anything below GA, change it and update the call sites, and leave no alias behind.

### Fix the cause, everywhere it occurs

An issue reports one place a bug shows up. Before you open a PR for it:

1. **Find the cause, not only the line that throws.** If the reported error is a symptom of a wrong assumption elsewhere, fix that.
2. **Search for the same mistake in the rest of the codebase.** Look in the other database targets, in the other family (SQL and MongoDB), and along the other code paths the same value passes through.
3. **Fix every occurrence in the same PR, with a test for each.** If one is out of your reach, list it in the description.
4. **Say in the description where you looked and what you found.**

A PR that fixes one occurrence and leaves the others will be sent back, or extended by a maintainer.

An example. An issue reported that the Postgres date codec refused a `Date` created in a Jest test file, because the codec checked `value instanceof Date` and Jest runs each test file in its own JavaScript realm. The same check existed in four more places a user's value reaches. On MongoDB it did not throw: it wrote the date as `{}` and lost the data, which is worse than the bug the issue reported. The fix changed all of them, with a test for each.

We do not ask whether a PR was AI-assisted. We do verify the result. If you used an LLM-based agent to author the change, see [Working with agents](#working-with-agents) below.

## Working with agents

If you use an LLM-based agent (Claude, Cursor, Codex, etc.) to author or review your contribution, the [`contrib-pr` skill](./skills-contrib/contrib-pr/SKILL.md) encodes the contribution flow as an agent-runnable workflow: scope the change, write tests, run the right suites, sign off the commit, fill the PR template, link the issue. Pointing your agent at this skill is the easiest way to keep the contribution shape consistent without you having to coach the agent through this document. (For Claude users, the same file is also reachable as `.claude/skills/contrib-pr/SKILL.md` via a workspace symlink.)

The skill is intentionally a "pit of success", not a gate — there is no enforcement in CI that you used it. We rely on the result (passing tests, scoped change, well-formed PR) to do the verification.

## Reporting bugs

Use the [bug report issue template](./.github/ISSUE_TEMPLATE/bug_report.yml). Please include:

- The published `@prisma/*` package and version (or the `prisma` CLI version).
- A minimal reproduction (the smaller the better — we cannot triage "my whole app is broken" reports without isolation).
- Expected vs actual behaviour.
- Whether you are on the latest minor; if not, please upgrade and re-verify before filing.

## Reporting security issues

**Do not file public issues for security reports.** Use [`SECURITY.md`](./SECURITY.md) and follow the GitHub Private Vulnerability Reporting flow.

## Discussion / questions

Open-ended questions, design feedback, or "is this the intended way to do X" go to the **[Prisma Discord server](https://pris.ly/discord)**. For specific bugs or concrete feature requests, please use issues — Discord conversations are easy to lose.

## Code of Conduct

Participation in this project is governed by the [Code of Conduct](./CODE_OF_CONDUCT.md). To report a possible CoC violation, see the *Reporting an Issue* section there.
