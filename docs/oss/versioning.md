---
type: Policy
title: "Versions and support"
description: "What a version number and a maturity level say, what stays compatible, how long a version is supported, and which version ranges applications and extensions use. For example, an application built on what is Generally Available upgrades to any later 8.x release without changes, with five exceptions. It also says how to tell which uses a change has to keep working. How a version is published belongs to \"Releases\". Which versions of databases and runtimes are supported today belongs to \"Supported platforms\"."
x-belongs-to: "/README.md"
---

# Versions and support

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

This page is for people who work on Prisma ORM's repository. It says which versions are supported, what a version number tells you, what will not break when you upgrade, and how an application and an extension list Prisma's packages. Maintainers will find the release procedures in [Releasing](./releasing.md).

Users read the Prisma [versioning and support policy](https://www.prisma.io/docs/versioning-and-support) on prisma.io. This page summarises it and adds what the repository's own work relies on, such as the `v7` branch and the decision records. Where the two disagree on what users are promised, the published policy is right, and this page is corrected to match. [What has to keep working](#what-has-to-keep-working) deliberately asks more of our own changes than the policy promises.

## Supported versions

| Version | What it receives | For how long |
| --- | --- | --- |
| Prisma 8 | New features and all fixes, in the newest release only | While it is the newest major version |
| Prisma 7 | Fixes for bugs and security issues, and no new features from the maintainers | Until 18 months after release 8.0 was published |

- **Prisma 8** is where development happens. Its first stable release is release 8.0.
- **Prisma 7** is in maintenance. Its source is on the [`v7` branch](https://github.com/prisma/orm/tree/v7), and pull requests for it target that branch. The maintainers build no new features for it. A feature contributed by the community can still be accepted if it fits Prisma 7's design, and so can work on the tooling that builds, tests and releases it. A maintainer decides. [ADR 295](../architecture%20docs/adrs/ADR%20295%20-%20New%20features%20do%20not%20land%20on%20Prisma%207.md) has the details.

From Prisma 8 on, these rules apply to every major version:

- **Fixes go into the newest release.** To get a fix, upgrade to it. For what is Generally Available, an upgrade within a major needs no changes, apart from the five exceptions listed under [What stays compatible](#what-stays-compatible).
- **When a new major is published, the previous one receives critical fixes and security fixes for 12 more months.** Prisma 7 is the one exception, with 18 months.
- **We aim for one new major a year.** That is an aim, not a promise.

[`SECURITY.md`](../../SECURITY.md#supported-versions) says how to report a vulnerability and which versions receive security fixes. The supported versions of Node.js, TypeScript and each database are on [their own page](../design/subjects/supported-platforms.md). Release notes are published as [GitHub Releases](https://github.com/prisma/orm/releases) and kept in [`docs/releases/`](../releases/README.md).

## Version numbers

A version has three parts: major, minor and patch. In `8.3.1` they are `8`, `3` and `1`.

- **The major and minor are the release.** "Release 8.3" means every package at `8.3`. Two Prisma packages belong together when their first two numbers match.
- **The patch belongs to each package.** A package that is Generally Available has a plain version, such as `8.3.0`. A fix published to that package alone would be `8.3.1`.
- **A package that is not finished has its level and a counter after the version:** `8.3.0-ea.0`. A fix published to it alone would be `8.3.0-ea.1`.
- **Today no fix is published to one package alone.** A fix ships in the next release, as [Supported versions](#supported-versions) says, so within a release you will normally see only its first version. The next section says what the levels are.
- **Release 8.0 starts at `8.0.1`.** Its first versions are `8.0.1`, and for example `8.0.1-ea.0`. No package is published as `8.0.0`. Before release 8.0, every package was published as `8.0.0-rc.1`, `8.0.0-rc.2` and so on, whatever state it was in, so those versions say nothing about a package's level. They stay on npm for good but are no longer maintained. A version such as `8.0.0-ea.0` would sort below them, so package managers would install an old release candidate in its place. From `8.1` on, every release starts at patch 0.

[ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md) explains each of these rules in full.

## Maturity levels

Every package published from this repository has one of four maturity levels: Generally Available (GA, a plain version such as `8.3.0`), Release Candidate (`8.3.0-rc.0`), Preview (`8.3.0-preview.0`) and Early Access (`8.3.0-ea.0`). The [policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels) says what each level promises. "Below GA" means any of the last three. Only what is GA is covered by [What stays compatible](#what-stays-compatible).

### Which packages are at which level

Each database has one package that your code imports from, such as `@prisma/orm-postgres`. That package is built from a few others, called the platform packages: `@prisma/orm-framework` (the core every database shares), `@prisma/orm-toolchain` (the `prisma orm` commands), a family package such as `@prisma/orm-family-sql` (what all SQL databases share), and a target package such as `@prisma/orm-target-postgres` (what is specific to one database).

At release 8.0:

| What | Level at release 8.0 | Packages |
| --- | --- | --- |
| PostgreSQL | Generally Available | `@prisma/orm-postgres`, `@prisma/orm-target-postgres` |
| The platform packages every database uses, and the family package for SQL databases | Generally Available | `@prisma/orm-framework`, `@prisma/orm-toolchain`, `@prisma/orm-family-sql` |
| PostgreSQL extensions | Generally Available | `@prisma/orm-extension-pgvector`, `@prisma/orm-extension-postgis`, `@prisma/orm-extension-arktype-json`, `@prisma/orm-postgres-contrib` |
| Query cache | Generally Available | `@prisma/orm-extension-middleware-cache` |
| Better Auth integration | Generally Available | `@prisma/orm-better-auth` |
| MongoDB | Early Access | `@prisma/orm-mongo`, `@prisma/orm-family-mongo`, `@prisma/orm-target-mongo` |
| MySQL | Early Access | `@prisma/orm-mysql`, `@prisma/orm-target-mysql` |
| MariaDB | Early Access | `@prisma/orm-mariadb`, `@prisma/orm-target-mariadb` |
| SQLite | Early Access | `@prisma/orm-sqlite`, `@prisma/orm-target-sqlite` |
| Supabase extension | Early Access | `@prisma/orm-extension-supabase` |

No package is at Preview or Release Candidate yet. Each package's README states its level.

### A function can be below its package's level

A GA package can contain a function that is not finished. Its name starts with its level, so you can see it where you call it:

```ts
db.orm.users.where({ email }).first()   // GA
db.orm.users.preview_search('ada')      // Preview: may still change
```

The level words are `ea_`, `preview_` and `rc_`, capitalised for a type or a class (`Preview_Search`). When such a function moves up a level, it gets a new name and the old name keeps working, deprecated, until the next major version, unless the promotion also changes its parameters or what it returns: then the same release removes the old name. The policy's section on [maturity levels](https://www.prisma.io/docs/versioning-and-support#maturity-levels) has the rules.

## What stays compatible

**An application built on what is GA upgrades to any later 8.x release with no changes:** none to its code, none to the files Prisma generated for it, and none to its database. The same holds for an extension built on the GA platform packages. There are five exceptions, listed below and defined in the policy.

Some terms first. Your **contract** is the description of your data model. You write it in PSL, Prisma's contract language, or in TypeScript, and Prisma generates `contract.json` and a file of TypeScript types from it. The **reference documentation** is the precise description of each API, command, file format and error code.

Within a major version, the promise covers:

| What | The promise |
| --- | --- |
| The TypeScript API: types and import paths | Code that compiles against one release compiles against every later one. |
| Behaviour, error codes and the structure of errors | Behaviour that the reference documentation describes does not change. The structure of errors stays the same: a release may add to their codes, their fields, the payload the [error reference](../reference/error-reference.md) lists for a code, and the JSON envelope that `--json` prints, but it never removes or renames one, or changes a field's type. The exit codes of commands stay the same too. |
| The contract you write | A contract that one release accepts, every later release accepts. |
| Commands, the config file, and command output meant for programs, such as `--json` | What works on one release works on every later one. |
| `contract.json` and the generated types | Every later release reads them. You do not have to generate them again. |
| Migration files in your repository | Every later release reads and applies them. |
| The tables Prisma keeps in your database, which record which contract the database matches and which migrations ran | Every later release reads them. |

Nothing that is GA is removed within a major. When something is replaced, the replacement arrives beside it, and the old form is marked deprecated and keeps working until the next major.

A later release may still change five kinds of thing: a bug, an error or warning (its message, the next steps it suggests and how Prisma handles the failure, even when documented, but not the structure of errors), detail the reference documentation does not describe (such as the text of the SQL Prisma sends or the order of rows when you gave no `orderBy`), a security fix, even when it changes described behaviour, and support for a version of something Prisma runs on whose maker no longer supports it. The policy's section [What may still change](https://www.prisma.io/docs/versioning-and-support#what-may-still-change) describes each one. No setting keeps the old behaviour after a fix, so a fix that changes the SQL Prisma sends reaches every application that upgrades. Every release's notes list each change to behaviour, under its kind, as [Release notes](../releases/README.md#kinds-of-change) describes.

### What has to keep working

This is for whoever writes or reviews a change. Take each use of something GA that the change breaks, or that it takes trouble to preserve, and ask in this order:

1. **What were users promised?** Read what the documentation and the types said about this use in the first release of this major version that had it, for example with `git show v8.0.1:<file>`. If they plainly ruled it out, and no later release has documented it as supported, don't preserve it, even if it worked: that would bind us to it for the whole major version. If they were silent, assume that somebody relies on it. That includes wrapping, mocking or extending what we publish or the database driver that we call. A warning that we added later withdraws no promise, and a deprecated form stays promised until the next major version.
2. **Does the use depend on the very thing that one of the five exceptions lets us change?** Then it may break. Three of them have limits:
   - **A bug** is what went against the documentation or what was plainly intended. Fixing it may break only what relied on the wrong behaviour: a fix for wrong totals may break code that corrected them by hand, but not a middleware hook that worked beside the bug. The policy also calls it a bug if we accepted input that the documentation doesn't mention. By itself, that is no reason to refuse the input now.
   - **A security fix** may break only what it can't avoid breaking.
   - **Of undocumented detail,** only what the exception names is free: the text of the SQL, the order of rows without `orderBy`, and the like, such as timing or output meant for people.

   None of the five changes the structure of errors, or what a decision record keeps unchanged for the whole major version, such as how [hashes](../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md) are computed.
3. **Otherwise it keeps working until the next major version.** Neither an upgrade instruction, nor few affected users, nor what it costs us makes the break acceptable. If you see no way to fix a bug without breaking such a use, the fix ships as a new API beside the old behaviour or waits for the next major version. Ask a maintainer which.

For example, an application wraps `query()` of its `pg` client to mask e-mail addresses. If a faster way to read rows hands the wrapper rows without column names, it masks nothing, and the real addresses come back without an error. The documentation of 8.0.1 was silent about such wrappers, so this has to keep working. Another application reads rows with `cursor` in a loop that it doesn't await, and calls `commit()`. In 8.0.1, `commit()` waited until the loop had read everything. But the [error reference](../reference/error-reference.md#runtimetransaction_closed) already said to await every statement before `commit()`, so we don't preserve this.

## What an application writes

`prisma orm init` writes the Prisma lines in your `package.json`. You do not have to work them out. It writes one line for the package you import from, one for each platform package that one is built from, and one for the `prisma` command-line tool. The platform packages are listed so that your application has exactly one copy of each; with two copies, Prisma fails with an error that is hard to trace ([ADR 329](../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)). You never import them.

The number in each line is a range. `^8.3.0`, with a caret, accepts `8.3.0` and any later 8.x version. `~8.3.0`, with a tilde, accepts `8.3.0` and later fixes within 8.3, and nothing from 8.4.

What you do at a new release depends on the level of your database's package.

### A GA database: update as usual

```jsonc
// a PostgreSQL application on release 8.3
"@prisma/orm-postgres":        "^8.3.0",
"@prisma/orm-framework":       "^8.3.0",
"@prisma/orm-family-sql":      "^8.3.0",
"@prisma/orm-target-postgres": "^8.3.0",
"@prisma/orm-toolchain":       "^8.3.0",
"prisma":                      "^8.3.2"   // in devDependencies
```

Every line has a caret. When release 8.4 is published, run your package manager's update command. Every line moves to 8.4 together, `prisma` with them, and you change nothing.

### A new minor below GA

```jsonc
// a SQLite application on release 8.3; SQLite is at Early Access
"@prisma/orm-sqlite":        "~8.3.0-ea.0",
"@prisma/orm-target-sqlite": "~8.3.0-ea.0",
"@prisma/orm-framework":     "~8.3.0",
"@prisma/orm-family-sql":    "~8.3.0",
"@prisma/orm-toolchain":     "~8.3.0",
"prisma":                    "~8.3.2"   // in devDependencies
```

Every line has a tilde, so the whole application stays on 8.3 until you move it.

To move to release 8.4, edit every line to the new release, `prisma`'s too, then install:

```jsonc
"@prisma/orm-sqlite":        "~8.4.0-ea.0",
"@prisma/orm-target-sqlite": "~8.4.0-ea.0",
"@prisma/orm-framework":     "~8.4.0",
"@prisma/orm-family-sql":    "~8.4.0",
"@prisma/orm-toolchain":     "~8.4.0",
"prisma":                    "~8.4.0"   // in devDependencies
```

Then read the release notes, because a package below GA may have changed.

**Why every line has a tilde, even the GA packages.** A range never accepts a version with a level suffix from another release: `~8.3.0-ea.0` accepts `8.3.0-ea.1`, but not `8.4.0-ea.0`, and a caret would not either. So no update can move `@prisma/orm-sqlite` from 8.3 to 8.4. If the other lines had a caret, an update would move them to 8.4 and leave SQLite on 8.3. `@prisma/orm-sqlite` at 8.3 works only with the platform packages at 8.3, so the application would be left with a mix that was never tested. With a tilde on every line, that cannot happen. [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md#what-goes-in-an-applications-packagejson) walks through this step by step.

**Package managers rewrite these lines, so check them after an update.**

- **pnpm** writes an exact version for a package below GA, such as `8.3.0-ea.0` with no tilde, both when it adds the package and when it updates. An exact line never moves. To take a fix such as `8.3.0-ea.1`, change the line yourself.
- **Yarn**'s command that updates to the latest version writes a caret. Change it back to a tilde.

### An extension below GA in a GA application

A PostgreSQL application can use an extension that is still below GA, such as `@prisma/orm-extension-supabase`. After adding it, make sure its line has a tilde on its own version (a plain add writes a caret, or under pnpm an exact version):

```jsonc
"@prisma/orm-extension-supabase": "~8.3.0-ea.0"
```

Your other lines keep their carets, and you update as usual. This works where the SQLite case above does not, because an extension accepts every later release of the GA packages it is built on. After an update to 8.4 you still have the extension's 8.3 version, and it still works: everything our own extensions use of the GA packages keeps working for the whole major version, even a function whose name says it is below GA. To get its 8.4 version, edit that one line.

### The `prisma` command-line tool

The tool depends on the ORM's packages at one exact version, and runs the ORM's commands from them. When you run an ORM command, your application's ORM packages must be that version. Since `prisma` 8.0.0-rc.37, the tool stops before an ORM command when your application has its own, separate copy of the ORM packages, with the error `CLI.SECOND_PACKAGE_COPY`. It names both versions and where each is installed, and says what to do. It stops even when the two are the same version installed twice, for example a `prisma` installed globally. Earlier releases of the tool fail later instead, with an error that does not name the versions.

So list `prisma` with the same kind of range as your database package and its platform packages, and in particular as `@prisma/orm-toolchain` and `@prisma/orm-framework`, the two that `prisma` depends on: a caret when they have carets, as for a GA database package, a tilde when they have tildes, as for one below GA, and an exact version when they are exact, as on development builds and in an application that uses Composer. An extension's line does not count: an extension below GA keeps its tilde in a GA application, and `prisma` still gets a caret. `init` writes it that way. Then, once a `prisma` that carries a release is published, the update that moves your ORM lines to that release also moves `prisma` to it. A release's `prisma` can be published some time after its ORM packages; until it is, check which ORM version a `prisma` version carries, as the next paragraph shows. With any other line, an update can leave `prisma` on the old release, and every ORM command stops with `CLI.SECOND_PACKAGE_COPY`. When you move a database below GA to a new release by hand, edit the `prisma` line with the others.

This works because `prisma`'s major and minor are the ORM's. `prisma` 8.4.0 is the first version to carry release 8.4, and a release of `prisma` alone, or one that carries a new Composer, is 8.4.1. So the same kind of range on both reaches matching releases, below GA too: `~8.3.2` on `prisma` stays on the versions that carry 8.3. The first `prisma` of release 8.0 is 8.0.1, as for the ORM. Before release 8.0, `prisma`'s release candidates were numbered on their own: `prisma` 8.0.0-rc.43 carries the ORM's 8.0.0-rc.28. `npm view prisma@<version> dependencies` shows the `@prisma/orm-toolchain` version a `prisma` version carries.

**An application that uses Prisma Composer** lists every Prisma line at an exact version: Composer, `prisma`, the database package, every platform package and every extension, such as `@prisma/orm-extension-pgvector`. Composer is at `0.x` until it is GA, and each `prisma` carries one Composer version and one ORM release. Move them together, to a `prisma` that carries both your Composer version and your ORM release. `init` writes every Prisma line exactly when your `package.json` lists `@prisma/composer` or another package whose name starts with `@prisma/composer-`, and warns when the `prisma` it installed carries another Composer version than the one you list.

```jsonc
// a PostgreSQL application that uses Composer, on release 8.3
"@prisma/orm-postgres":          "8.3.0",
"@prisma/orm-framework":         "8.3.0",
"@prisma/orm-family-sql":        "8.3.0",
"@prisma/orm-target-postgres":   "8.3.0",
"@prisma/orm-toolchain":         "8.3.0",
"@prisma/composer":              "0.43.0",
"@prisma/composer-prisma-cloud": "0.43.0",
"prisma":                        "8.3.1"   // in devDependencies: carries ORM 8.3.0 and Composer 0.43.0
```

If the error says the two copies are the same version, run the `prisma` installed in your application, not a global one. If the versions differ, either move your application's Prisma lines to the version the tool carries, or install a `prisma` version that carries your application's version.

## Installing a version that is not the newest stable one

Running `npm install @prisma/orm-postgres` with no version gives you the version under the npm tag `latest`.

| Tag | What it gives you |
| --- | --- |
| `latest` | The newest release moved to `latest`: the newest GA version of a package, or, for a package that has never been GA, the newest version, whatever its level. A release reaches `latest` only once the Prisma ORM, Composer and `prisma` versions that work together are all out, which can be some hours after it is published. |
| `next` | The newest published release of every package that `latest` will move to, from the moment it is published. Until `latest` is moved to the release, `next` is ahead of `latest`; after that they point at the same version. After a rollback, which moves `latest` back to an earlier release, `latest` stays behind `next` until `latest` is next moved forward. A package below GA that has had a GA version is published under its level's tag instead, never under `next`. |
| `ea`, `preview`, `rc` | The newest version at that level, for a package that has already had a GA version. A plain install of such a package keeps giving you the last GA version. |
| `dev` | A build of the newest commit on `main`, published on every push, such as `8.1.0-dev.4`. Use it to check whether a fix that is not released yet solves your problem. Install every one of our packages with this tag. After a publish that failed part-way, packages can come from different builds, even at the same version, so use it to try a change, not as a fixed set. It may be removed at any time. |

To try the change in one pull request, install its preview from [pkg.pr.new](https://pkg.pr.new). Install the preview of every Prisma package in your `package.json` together. A preview of one package installed alone runs on the released versions of the others, so it does not test the pull request.

## For extension authors

Build your extension on the platform packages: `@prisma/orm-framework`, `@prisma/orm-toolchain`, `@prisma/orm-family-*` and `@prisma/orm-target-*`. List each one your code uses as a peer dependency, and again as a development dependency for your own build. Never depend on an `@internal/*` package; those are not published.

Which range to write on each:

| Situation | Range | Example |
| --- | --- | --- |
| A GA package, and you use only its GA functions | A caret on the first release your extension works with | `^8.1.0` |
| A GA package, and you use a function below GA, such as `preview_search` | A tilde: that function may change in the next release | `~8.1.0` |
| A package below GA | A tilde on its first version in that release | `~8.1.0-ea.0` |

With a caret, your extension keeps working when an application moves to a later release, and you publish nothing. With a tilde, you publish a new version of your extension for each Prisma release.

For release 8.0, write `^8.0.1` and `~8.0.1-ea.0`, never `8.0.0`. No package is published at `8.0.0`, and `~8.0.0-ea.0` would accept the old release candidates, because `rc` sorts after `ea`.

Version your own package as you see fit. We recommend taking the major and minor of the first Prisma release it works with, and using the same level suffixes. [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md#packages-maintained-outside-this-repository) has the full convention, and the [extension-upgrade reference](../../skills/prisma-8/references/upgrade-extension.md) has the steps.

## Reporting a regression

If an upgrade within Prisma 8 breaks something that is GA, and it is not one of the five exceptions above, that is a bug. [Open an issue](https://github.com/prisma/orm/issues/new/choose) with the two versions and the smallest example that shows it. The fix is published in the newest release.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 222: Version support policy](../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md): The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare.
- [ADR 295: New features do not land on Prisma 7](../architecture%20docs/adrs/ADR%20295%20-%20New%20features%20do%20not%20land%20on%20Prisma%207.md): The maintainers build no new features for Prisma 7. Until 18 months after release 8.0, it gets fixes for bugs and security issues, and work on the tooling that builds, tests and releases it. A feature from the community may be accepted if it fits Prisma 7's design and meets the quality standards, and a maintainer decides. Propose other features for Prisma 8, on `main`.
- [ADR 330: A maturity level is written in a package's version and an API's name](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md): Early Access, Preview and Release Candidate show in a package's version (`8.3.0-ea.0`) or at the start of an API's name (`preview_search`). There are no feature flags, and no other word such as "experimental". A GA package depends only on GA packages, and never goes below GA within a major version. The record also sets the version ranges between our packages and in applications, and the npm tags.
- [ADR 331: Stored files carry a format version, and a reader refuses one it does not know](../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md): Contracts, snapshots, migrations and refs carry a `formatVersion`. Every Prisma 8 release from `8.0.0` on reads what earlier ones wrote. A release refuses a newer version and unknown fields, except in named open places, so even a new optional field needs a new version, except in what only a family or target below GA writes. It writes the oldest version that holds the data. Operations that pre-releases wrote stay readable in all of Prisma 8.
- [ADR 336: CI finds breaking and accidental API changes against the last release](../architecture%20docs/adrs/ADR%20336%20-%20CI%20finds%20breaking%20and%20accidental%20API%20changes%20against%20the%20last%20release.md): CI compares each pull request with the last release: it compiles type tests and that release's example apps against the build. A break fails unless it is recorded with a reason. The record permits nothing: the reason names what does, and reviewers check it. A break in an export whose own name begins with `ea_`, `preview_` or `rc_` passes without a record, with two exceptions. Each package commits a list of its API, `api.txt`. A pull request has to name and justify each change to it.
- [ADR 341: A set of values that may grow is open, and its type says so](../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md): If users receive one of several values from us, such as an error code, the type says from its first release whether we may add more. If we may, it has a catch-all member (`NonExhaustive`), so users need a default branch, and a new value breaks no build. Other sets grow only in a major version. Values that users only pass in stay a plain union. CI refuses a set that isn't declared.
- [ADR 342: A name we add never hides or breaks a name a user or an extension chose](../architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md): `db` holds only our names, and `db.orm`, `db.sql` and `db.enums` only those of the contract. Where names are shared, the one already written wins over one we add after 8.0. Two packages may use one operation name for different codecs, but not for the same one. Extensions can't take the names that 8.0 has. If a target later adds an extension's name on the same codec, the client refuses to start.

**Pages of other subjects that concern this one**

- [ADR 219: Database driver coupling: framework owns user-facing types; driver is a single-major peer dependency](../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md) (Databases): The application installs the database driver, such as `pg` or `mongodb`, as a peer dependency, and we support one major version at a time. A new major is a breaking release of ours. We re-export driver classes that users exchange with us, such as `ObjectId`, without wrapping them, and build no published type from the driver's option types.
- [ADR 332: A hash covers what a contract means, by rules that do not change within a major](../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md) (Data contract): Each hash covers one section of the contract: the storage hash `storage`, the profile hash `requiredCapabilities`, the execution hash `execution`. Target, family and format version are in none. The rules for computing them don't change within a major version, also for families and targets built elsewhere. A mistake in them waits for the next major version.
- [ADR 345: A package publishes what someone outside it uses, and only a facade passes on another package's names](../architecture%20docs/adrs/ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package%27s%20names.md) (Packages and layering): A package at General Availability publishes a path or name only if generated files, applications, our documentation or another package or product of ours use it, or a published signature names it. Only a facade re-exports names of our other packages. Exceptions need a listed reason, and `pnpm lint:deps` checks this. No published name contains "internal".

**Pages that aren't binding**

- [Public API compatibility checks](../Public%20API%20Compatibility.md): What to do when CI reports a change to the public API: which check failed, how to update `api.txt`, name a change in the description, record a deliberate break, promote an API to a higher maturity level, declare a set of values as open or closed, and record a removed error code. It also says what the checks don't see.

<!-- recall:end -->
