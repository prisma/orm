---
from: "8.0.0-rc.30"
to: "8.0"
changes:
  - id: entries-get-their-release-8-0-ranges
    summary: |
      Prisma packages no longer share one exact version. A package that is Generally Available (GA) is `8.0.1`, and one at Early Access is `8.0.1-ea.0`. Every Prisma entry in `package.json` changes: to a caret beside `@prisma/orm-postgres`, to a tilde beside a database package at Early Access, and to an exact version in an application that uses Prisma Composer. `prisma` moves with them. An ordinary update does not make this change.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml,.yarnrc.yml}"
      matches:
        - '@prisma/orm-[a-z0-9-]+["'']?\s*:\s*["'']?[~^=]?8\.0\.0-rc\.\d+'
        - '(?:^|[\s{,"''])prisma["'']?\s*:\s*["'']?[~^=]?8\.0\.0-rc\.\d+'
  - id: commands-name-release-8-0
    summary: |
      A command that names a release candidate, such as `npx prisma@8.0.0-rc.46 db migrate` in a CI workflow, a script or a Dockerfile, runs a toolchain other than the application's, and stops with `CLI.SECOND_PACKAGE_COPY`. Run the `prisma` installed in the project instead.
    detection:
      glob: "{**/{package.json,Dockerfile*,*.yml,*.yaml,*.sh,Makefile},.github/workflows/*.{yml,yaml},.gitlab-ci.yml,.circleci/*.{yml,yaml},.buildkite/*.{yml,yaml}}"
      matches:
        - '(?:^|[\s"''/])prisma@[~^]?8\.0\.0-rc\.\d+'
        - '@prisma/orm-[a-z0-9-]+@[~^]?8\.0\.0-rc\.\d+'
  - id: supabase-contract-names-release-8-0
    summary: |
      The Supabase extension writes its version into `contract.json` and `contract.d.ts`. The next `prisma contract emit` changes that version to `8.0.1`. No hash changes, so there is nothing to migrate or sign.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-extension-supabase"'
---

# 8.0.0-rc.30 → 8.0 — User upgrade instructions

Release 8.0 is published as `8.0.1`. It is the code of `8.0.0-rc.30`, so nothing changes in your code, your contract or your databases. What changes is which versions your project lists.

Coming from an earlier release candidate, do the steps up to `8.0.0-rc.30` first: their changes are the ones that affect code and databases. `8.0.0-rc.30` may never have been npm's `latest`; install it by its exact version, with the `prisma` version that carries it. Each step has its own install and commit, but deploy once, after this one, with release 8.0 installed. Do then, for each database, what "Deploy and sign every database" in the `8.0.0-rc.30` guide says; the commands depend on whether the project keeps migrations. One deploy still comes before both steps: that guide's "Before you upgrade" has every database deployed at `8.0.0-rc.29` first.

# Order of the steps

1. Write the entries (`entries-get-their-release-8-0-ranges`) and install.
2. Change commands that name a release candidate (`commands-name-release-8-0`).
3. With the Supabase extension, emit the contract and commit it (`supabase-contract-names-release-8-0`).
4. Type-check, test and deploy. This step adds nothing to the deploy, but the step to `8.0.0-rc.30` may: see "Deploy and sign every database" in its guide.

## `entries-get-their-release-8-0-ranges`

The bump step of the upgrade reference writes these entries. This section shows the result, so you can check it. If this is not the last step of your upgrade, because you are going on to 8.1 or later, follow the bump step instead: it writes a tilde where this section has a caret, and `prisma`, the toolchain and the framework exactly.

First find `prisma`: the highest version with no `-dev.` in it whose `@prisma/orm-toolchain` dependency is `8.0.1` (`pnpm view prisma versions --json`, then `pnpm view prisma@<version> dependencies`). If there is none yet, stop: `prisma` is published after the ORM. Stay on the version you have and come back later. The examples use `8.0.1`; write the version you found.

These packages are at Early Access, so their version is `8.0.1-ea.0`:

- MongoDB: `@prisma/orm-mongo`, `@prisma/orm-family-mongo`, `@prisma/orm-target-mongo`
- MySQL: `@prisma/orm-mysql`, `@prisma/orm-target-mysql`
- MariaDB: `@prisma/orm-mariadb`, `@prisma/orm-target-mariadb`, and the two MySQL packages
- SQLite: `@prisma/orm-sqlite`, `@prisma/orm-target-sqlite`
- `@prisma/orm-extension-supabase`

Every other `@prisma/orm-*` package released with the ORM is GA, at `8.0.1`. An extension published by someone else has versions of its own.

**With PostgreSQL,** a caret on every entry, except a tilde on an extension at Early Access:

```jsonc
// before
"@prisma/orm-postgres":           "8.0.0-rc.30",
"@prisma/orm-framework":          "8.0.0-rc.30",
"@prisma/orm-family-sql":         "8.0.0-rc.30",
"@prisma/orm-target-postgres":    "8.0.0-rc.30",
"@prisma/orm-toolchain":          "8.0.0-rc.30",
"@prisma/orm-extension-pgvector": "8.0.0-rc.30",
"@prisma/orm-extension-supabase": "8.0.0-rc.30",
"prisma":                         "8.0.0-rc.46"

// after
"@prisma/orm-postgres":           "^8.0.1",
"@prisma/orm-framework":          "^8.0.1",
"@prisma/orm-family-sql":         "^8.0.1",
"@prisma/orm-target-postgres":    "^8.0.1",
"@prisma/orm-toolchain":          "^8.0.1",
"@prisma/orm-extension-pgvector": "^8.0.1",
"@prisma/orm-extension-supabase": "~8.0.1-ea.0",
"prisma":                         "^8.0.1"
```

**With a database at Early Access,** a tilde on every entry, the GA ones too, so that no update moves part of the project to a release its database package cannot follow:

```jsonc
// SQLite, after
"@prisma/orm-sqlite":        "~8.0.1-ea.0",
"@prisma/orm-target-sqlite": "~8.0.1-ea.0",
"@prisma/orm-framework":     "~8.0.1",
"@prisma/orm-family-sql":    "~8.0.1",
"@prisma/orm-toolchain":     "~8.0.1",
"prisma":                    "~8.0.1"
```

A GA extension or `@prisma/orm-better-auth` in such a project gets a tilde too: `~8.0.1`.

**With Prisma Composer** (`package.json` lists `@prisma/composer` or a package whose name starts with `@prisma/composer-`), every Prisma entry exactly, whatever the database: `8.0.1`, `8.0.1-ea.0` for a package at Early Access, `prisma` at the version you found, and each Composer package at the version that `prisma` depends on. Composer has breaking changes of its own: read its [release notes](https://github.com/prisma/composer/releases) for every version crossed, and tell the user about them before the deploy.

**Then:**

- In a repository with several packages, change every `package.json` that lists a Prisma package. If one keeps the old versions, both sets are installed side by side, and ORM commands can stop with `CLI.SECOND_PACKAGE_COPY`.
- Change the same entries wherever else the project pins them: a pnpm or Yarn catalog, and `overrides` or `resolutions`. Remove an override that only held the packages on one release candidate.
- Never write `8.0.0`: no Prisma package has that version, and `~8.0.0-ea.0` accepts old release candidates.
- Install. pnpm rewrites the line of a package at Early Access to an exact version when it adds or updates the package; put the tilde back.
- Check that `pnpm why @prisma/orm-toolchain` and `pnpm why @prisma/orm-framework` each show one version, `8.0.1`.

[Versions and support](https://github.com/prisma/orm/blob/main/docs/oss/versioning.md#what-an-application-writes) explains the ranges, and what to do at each later release.

## `commands-name-release-8-0`

Replace `npx prisma@8.0.0-rc.46 <command>` with the project's own `prisma`: `npx prisma <command>` or `pnpm prisma <command>`, after the install step. A job that has no install step needs one, because a separate copy of `prisma` is refused in a project that has the ORM packages. An `npm create prisma` or `prisma orm init` command that starts a new project may keep a version, but not a release candidate.

## `supabase-contract-names-release-8-0`

Run `prisma contract emit` and commit the result. Check that only the extension's `version` changed.

**On a Supabase project, `prisma db sign` can end with an error although it did what the deploy needs.** This step needs no signing, but the deploy that covers the step to `8.0.0-rc.30` may. Supabase's extension for Prisma describes the tables Supabase owns, such as those in `storage`, as an older Supabase version made them, so on a current hosted project some differ. `8.0.0-rc.29` and `8.0.0-rc.30` do the same. The command then exits with code 2 and prints, with a number that can differ:

```text
✘ [MIGRATION.SIGN_SPACES_NOT_SIGNED] Database schema does not satisfy contract for space "supabase"; signed "app"
✘ [CONTRACT.SCHEMA_VERIFICATION_FAILED] Database schema does not satisfy contract (37 failures)
```

- **`signed "app"` means that the application's signature is up to date.** That is all the deploy needs. If the message does not say that `"app"` was signed, or names another space than `"supabase"`, it is a different error: fix that one.
- **Leave the listed differences alone.** They are in tables Supabase owns. Do not change those tables, and do not run the `prisma db update` the error suggests.
- **A deploy script that stops on an error** has to allow for this one, and only when the error names no space but `"supabase"` before `signed`, and names `"app"` after it.
- `prisma db verify` fails with `CONTRACT.SCHEMA_VERIFICATION_FAILED` for the same differences, before and after the upgrade.
