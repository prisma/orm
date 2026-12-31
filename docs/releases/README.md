---
type: Undivided Page
title: "Release notes"
description: "It decides that each release needs a committed file with its notes, in which order these list the changes, and what counts as a bug fix, a breaking change or a change to undocumented detail, which each pull request has to state. It explains how to write an entry, with examples and a template."
x-belongs-to: "/design/policies/releases.md"
---

# Release notes

> The rules on this page are binding. Its steps and its descriptions of the code are not. It belongs to [Releases](../design/policies/releases.md). <!-- recall -->

Every stable (`latest`) release ships a committed notes file at `docs/releases/v<version>.md`. Its contents **are** the GitHub Release body: the publish workflow runs `gh release create --notes-file docs/releases/v<version>.md`, so what you commit here is exactly what readers see on the [GitHub Releases](https://github.com/prisma/orm/releases) page. There is **no auto-generated fallback** — a stable release with no notes file fails to publish rather than shipping flat, uncurated notes.

## When the file must exist

The notes file must be committed **before the release PR merges**. Two modes of the same gate enforce this — both implemented in [`scripts/check-release-notes.mjs`](../../scripts/check-release-notes.mjs) and wired into [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) and [`.github/workflows/publish.yml`](../../.github/workflows/publish.yml):

- **PR mode** (`pnpm check:release-notes --mode pr`) runs on every PR. When a PR changes the root `package.json` `version` (a release bump), it fails unless the matching `docs/releases/v<version>.md` is present — so a release PR that forgot its notes is caught in review, not after merge.
- **Publish mode** (`pnpm check:release-notes --mode publish`) runs in the publish workflow for `latest` builds only, immediately before the Release is created, and fails the publish if the file is missing. Dev/beta builds create no GitHub Release and are not gated.

These files are drafted automatically by the [`draft-release-notes`](../../skills-contrib/draft-release-notes/SKILL.md) skill, which `publish-npm-version` runs before opening the release PR; the maintainer reviews and adjusts the result in the PR. You can also author one by hand using the template below.

## Authoring conventions

- **Write for users, not maintainers.** The audience is someone upgrading their app, not the team that shipped the change. Do not carry internal `TML-NNNN:` issue prefixes — link the PR instead.
- **Categorize** entries by the kind of change their pull request states, under the fixed section order below, and **omit any section that has no entries**.
- **Lead with breaking changes** — they are what a reader scanning the notes most needs to see.
- **Show the impact of breaking changes with a short before/after example.** For the code-visible breaking changes (contract-shape changes, authoring-surface changes, runtime-option changes), nest a compact `before` / `after` snippet under the prose bullet so a reader can see the change at a glance. Source the snippet from the matching `<transition-label>` upgrade recipe so it stays accurate. Lead with PSL (```` ```prisma ````) when the change is on the authoring surface; use TS/JSON only when the change is genuinely a TS/emitted-shape change. Operational-only breaks (version floors, peer-dep changes, package removals) need no example.
- **Link PRs and contributors as absolute markdown links** — `[#1234](https://github.com/prisma/orm/pull/1234)` and `[@handle](https://github.com/handle)`, never bare `#1234` / `@handle`. A change with no PR, such as a fix merged from a private security advisory, links the advisory, or its commit until the advisory is published, as an absolute link. Bare references only autolink inside the GitHub Release body, **not** when this file is read as a repo file or in PR review; explicit links work in every context. Attribute contributors, especially first-time ones.
- **Link migration recipes as absolute, tag-pinned URLs** — not repo-relative paths. This file is published verbatim as the GitHub Release body, where repo-relative links do not resolve; pinning to the release tag keeps the link working and rot-proof. A breaking change can affect either audience or both, so link whichever recipe directories exist:
  - User-facing migrations: `https://github.com/prisma/orm/blob/v<version>/skills/prisma-8/upgrading/app/upgrades/<transition-label>/`
  - Extension-author migrations: `https://github.com/prisma/orm/blob/v<version>/skills/prisma-8/upgrading/extension/upgrades/<transition-label>/`

The section order is: **Breaking changes → Security fixes → Features → Bug fixes → Changes to undocumented detail → Dropped support → Known problems → New contributors**.

1. **Breaking changes**: changes or removals of behaviour the reference documentation describes, or of something else that [has to keep working](../oss/versioning.md#what-has-to-keep-working), such as API removals or renames, contract-format changes and breaks in the structure of errors, but not improved errors or warnings (see 5). Say what the reader must *do*, not just what changed. These are allowed only in a new major version, to something below GA, as a security fix, or if a maintainer permits it because a bug can't be fixed otherwise. So in an 8.x release every entry names the package or API and its maturity level, for example "`@prisma/orm-mongo` (Early Access)", and the second entry of a security fix says it is a security fix and links its Security fixes entry.
2. **Security fixes**: every security fix the release ships, always listed. A security fix may change behaviour the reference documentation describes, but it does not remove or rename a GA export or error code: those follow the [API compatibility checks](../Public%20API%20Compatibility.md) like any other change. Say who is affected. Link the advisory; if it is not yet published when the notes are written, say that the advisory will be linked here once it is published.
3. **Features**: new features, such as a new API, command, option or capability.
4. **Bug fixes**: behaviour that was a mistake and now works as the reference documentation describes or as was intended.
5. **Changes to undocumented detail**: changes to detail the reference documentation does not describe, such as the SQL Prisma sends, if no use that has to keep working breaks, and improved errors and warnings, even documented ones, unless the old one was a mistake. Say what a reader who relied on the old detail sees now.
6. **Dropped support**: versions of Node.js, TypeScript, a database or a driver that Prisma no longer supports because their maker has ended support. Say what to upgrade to.
7. **Known problems**: defects the release is known to ship with and does not fix. Say what the reader sees and what to do, and whether the problem is new in the release. Most releases have none.
8. **New contributors**: first-time contributors, with the PR that welcomed them.

Pull requests that change no behaviour are left out. Every other pull request has an entry, though related small ones may share one. A pull request with several kinds goes in the section of its kind that comes first in this order, with two exceptions:

- A security fix always has an entry under Security fixes. When it changes behaviour the reference documentation describes, or breaks another use that has to keep working, it has a second entry under Breaking changes that says what to do. If it rejects input, the Security fixes entry is the one that starts with **Now rejected:**. The second entry names the package or API and its maturity level, says it is a security fix, and links the Security fixes entry, so a reader sees why a GA package appears there.
- A pull request whose parts are separate changes a reader would look for in different sections gets an entry in each.

An entry for a change that rejects input an earlier release accepted starts with **Now rejected:**, in whichever section its kind puts it, and says what to write instead. These entries are never left out, because they are the ones that stop an application working after an upgrade. [Rejected input](#rejected-input) says which kind such a change is.

## Kinds of change

Every pull request ticks, in its `## Kind of change` section, every kind of change it contains, at least one. The [pull request template](../../.github/PULL_REQUEST_TEMPLATE.md) has the boxes. The `Kind of change stated` check fails a pull request that ticks none, or that ticks **No change to behaviour** with any other box. It skips pull requests opened by bot accounts, such as Dependabot, and passes a pull request opened before the check started that has no section at all; the release-notes drafter judges the kind of those itself. The release notes put each change in the section for its kind, so the notes show which of the exceptions in [What stays compatible](../oss/versioning.md#what-stays-compatible) allowed it.

The definitions below turn on what [has to keep working](../oss/versioning.md#what-has-to-keep-working) and on the **reference documentation**: the precise description of each API, command, file format and error code. Until it is complete, the author and the reviewer judge what it describes from the docs on prisma.io, the package READMEs and the published skills.

| Kind | Release-notes section | Tick it when |
| --- | --- | --- |
| No change to behaviour | left out | Nothing a user can observe changes: refactoring, tests, docs, CI, internal code, a dependency update that changes nothing users see. Tick no other box with it |
| New feature | Features | A new API, command, option or capability, with existing behaviour unchanged |
| Bug fix | Bug fixes | The old behaviour was a mistake, against what the reference documentation describes or what was plainly intended |
| Change to undocumented detail | Changes to undocumented detail | Detail the reference documentation does not describe changes: the SQL Prisma sends, the order of rows without `orderBy`, human-readable output, timing. Or an error or warning improves in what it says, what it suggests next or how Prisma handles the failure, even where the reference documentation describes that; if the old one was a mistake, it is a bug fix. If a use that has to keep working breaks, it is a breaking change instead |
| Security fix | Security fixes | It fixes a vulnerability, even when the fix changes behaviour the reference documentation describes |
| Dropped support | Dropped support | It stops supporting a version of Node.js, TypeScript, a database or a driver whose maker has ended support for it |
| Breaking change | Breaking changes | It breaks the structure of errors, even while improving an error; or it changes or removes behaviour the reference documentation describes, or breaks another use that [has to keep working](../oss/versioning.md#what-has-to-keep-working), and is not an improved error or warning, a security fix or dropped support. Allowed only in a new major version, or to something below GA, or if a maintainer permits it because a bug can't be fixed otherwise |

Also tick **Rejects input that an earlier release accepted** when config, schema, CLI arguments or query input that worked before now fails. It is ticked in addition to a kind, never instead of one.

How to choose:

- Tick every kind that applies. A pull request that adds an option and fixes a bug ticks both.
- Security fix and Dropped support are exceptions of their own. For the same change, tick them instead of Breaking change, never with it, even when the change alters behaviour the reference documentation describes. Breaking change is for a change to described behaviour, or to another use that has to keep working, that no exception covers. A pull request that holds a security fix and a separate breaking change ticks both; so does one that drops support and separately breaks something else.
- Otherwise, the difference between a bug fix, a change to undocumented detail and a breaking change is what the reference documentation describes and what else [has to keep working](../oss/versioning.md#what-has-to-keep-working). If the old behaviour was a mistake, against the reference documentation or what was plainly intended, the change is a bug fix. If not, and the reference documentation described the old behaviour, or the change breaks another use that has to keep working, it is a breaking change, unless it improves an error or warning, as the next point says. Otherwise, the change is to undocumented detail, also when the use that breaks is one that the documentation ruled out. A bug fix that also breaks a use that has to keep working, and that didn't rely on the bug, is a breaking change as well: tick both, unless it is a security fix.
- An improved error or warning is not a breaking change, even when the reference documentation describes the old one. If the old message, advice or handling was a mistake, tick Bug fix; otherwise tick Change to undocumented detail. The structure of errors stays, so these are breaking changes: removing or renaming an error code, a field of an error, a payload field that the [error reference](../reference/error-reference.md) lists for a code or a field of the JSON envelope that `--json` prints, changing the type of such a field, and changing a command's exit code. Adding a code or a field is not: tick New feature. Refusing input that an earlier release accepted is not an improved error or warning: see [Rejected input](#rejected-input).
- A reviewer who sees "Change to undocumented detail" or "Bug fix" ticked looks for uses that have to keep working and that break, also for those that the description leaves out. If there is one, the pull request is a breaking change, and the next point applies, unless a security fix can't do without the break.
- A reviewer who sees "Breaking change" ticked checks that the pull request changes only something below GA, or that a maintainer has permitted it because a bug can't be fixed otherwise. If not, the reviewer stops it until the next major version.

### Rejected input

For the contract, the config file and commands, the [compatibility policy](../oss/versioning.md#what-stays-compatible) promises that what one release accepts, every later release accepts, whether or not the reference documentation describes it. So a change that rejects such input is one of three kinds: a **Bug fix**, when the input was accepted by mistake; a **Security fix**, when accepting it was a vulnerability; or **Dropped support**, when the input names a version whose maker has ended support. Otherwise it is a **Breaking change** instead, never a change to undocumented detail.

For other input, such as query arguments, the usual rule applies: rejecting input that the reference documentation described as accepted, or that a use that has to keep working passes, is a breaking change; otherwise it is a bug fix or a change to undocumented detail.

In every case, also tick **Rejects input that an earlier release accepted**, and the entry starts with **Now rejected:**.

For example, a config key that was misspelled in the code and silently ignored is now refused with an error. Nobody could have relied on it doing anything, so this is a **Bug fix** that rejects input. A config key the docs described, or that plainly worked as intended, is now refused because a new option replaces it: that is a **Breaking change** instead.

### Example: a security fix that changes described behaviour

A fix stops a GA package following symbolic links when it reads migration files, which the reference documentation described. It ticks **Security fix** and **Rejects input that an earlier release accepted**. The notes get two entries:

```md
## Breaking changes

- **`@prisma/orm-postgres` (GA): migration files may no longer be symbolic links**, as part of a [security fix](#security-fixes). Replace each link with the file it points to. ([#1300](https://github.com/prisma/orm/pull/1300))

## Security fixes

- **Now rejected:** a migration file that is a symbolic link. A link could make the migration commands read a file outside the migrations folder. Replace each link with the file it points to. See the [advisory](https://github.com/prisma/orm/security/advisories/GHSA-xxxx-xxxx-xxxx). ([#1300](https://github.com/prisma/orm/pull/1300))
```

## Template

Copy this into `docs/releases/v<version>.md` and fill it in, dropping any section with no entries:

````md
# v<version>

<optional one- or two-sentence summary of the release's theme>

## Breaking changes

- **<short title>** — <what changed and what the reader must do; the package or API and its maturity level>. See the [migration recipe](https://github.com/prisma/orm/blob/v<version>/skills/prisma-8/upgrading/app/upgrades/<transition-label>/) and, for extension authors, the [extension migration recipe](https://github.com/prisma/orm/blob/v<version>/skills/prisma-8/upgrading/extension/upgrades/<transition-label>/) — keep whichever recipes exist for this change. ([#<pr>](https://github.com/prisma/orm/pull/<pr>))

  Before:

  ```prisma
  <old shape>
  ```

  After:

  ```prisma
  <new shape>
  ```

## Security fixes

- <who is affected and what the fix changes>. See the [advisory](<advisory URL>), or say it will be linked here once published. ([#<pr>](https://github.com/prisma/orm/pull/<pr>))

## Features

- <new capability>. ([#<pr>](https://github.com/prisma/orm/pull/<pr>))

## Bug fixes

- <bug fix>. ([#<pr>](https://github.com/prisma/orm/pull/<pr>))
- **Now rejected:** <input an earlier release accepted, and what to write instead>. ([#<pr>](https://github.com/prisma/orm/pull/<pr>))

## Changes to undocumented detail

- <what changed, and what a reader who relied on it sees now>. ([#<pr>](https://github.com/prisma/orm/pull/<pr>))

## Dropped support

- <the version no longer supported, and what to upgrade to>. ([#<pr>](https://github.com/prisma/orm/pull/<pr>))

## Known problems

- <a defect this release ships with: what the reader sees, and what to do>.

## New contributors

- [@<handle>](https://github.com/<handle>) made their first contribution in [#<pr>](https://github.com/prisma/orm/pull/<pr>)
````

## See also

- [`CHANGELOG.md`](../../CHANGELOG.md) — the rolling, newest-first index; each release entry mirrors its per-release file here under a `## v<version>` header.
- [`docs/oss/releasing.md`](../oss/releasing.md) — the release procedure these notes are part of.
- [`docs/oss/versioning.md`](../oss/versioning.md) — what users are promised about versions.
