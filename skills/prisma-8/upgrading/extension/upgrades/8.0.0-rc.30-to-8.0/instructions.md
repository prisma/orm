---
from: "8.0.0-rc.30"
to: "8.0"
changes:
  - id: peer-dependencies-become-ranges
    summary: |
      Prisma packages no longer share one exact version, and an extension no longer pins one. A package that is Generally Available (GA) is `8.0.1`, and one at Early Access is `8.0.1-ea.0`. Under `peerDependencies`, list a caret on each GA package, and a tilde on each one at Early Access and on a GA one whose `ea_`, `preview_` or `rc_` functions you use. Under `devDependencies`, list a tilde on each.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml,.yarnrc.yml}"
      matches:
        - '@prisma/orm-[a-z0-9-]+["'']?\s*:\s*["'']?[~^=]?8\.0\.0-rc\.\d+'
        - '(?:^|[\s{,"''])prisma["'']?\s*:\s*["'']?[~^=]?8\.0\.0-rc\.\d+'
  - id: exact-pin-check-removed
    summary: |
      A CI check that every `@prisma/orm-*` entry is one exact version, such as the one-line `node -e` check of the extension upgrade reference, fails on the new ranges. Remove it.
    detection:
      glob: "{**/{package.json,*.yml,*.yaml,*.sh},.github/workflows/*.{yml,yaml},.gitlab-ci.yml,.circleci/*.{yml,yaml},.buildkite/*.{yml,yaml}}"
      matches:
        - 'belongs in peerDependencies, or in devDependencies alone'
  - id: extension-version-follows-the-release
    summary: |
      Publish the extension built on release 8.0 with a version of its own that starts at `8.0`, if it follows the recommended numbering. In an application on release 8.0, a version that lists an exact release candidate does not fit: npm refuses the install, and pnpm, Yarn and Bun install it with a peer dependency warning.
---

# 8.0.0-rc.30 → 8.0 — Extension upgrade instructions

Release 8.0 is published as `8.0.1`. It is the code of `8.0.0-rc.30`, so nothing changes in the interfaces your extension uses. What changes is which versions it lists.

Coming from an earlier release candidate, do the steps up to `8.0.0-rc.30` first: their changes are the ones that affect code. `8.0.0-rc.30` may never have been npm's `latest`; install it by its exact version. You need not publish a version of your extension for it.

## `peer-dependencies-become-ranges`

These packages are at Early Access, so their version is `8.0.1-ea.0`: `@prisma/orm-mongo`, `@prisma/orm-family-mongo`, `@prisma/orm-target-mongo`, `@prisma/orm-mysql`, `@prisma/orm-target-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-target-mariadb`, `@prisma/orm-sqlite`, `@prisma/orm-target-sqlite` and `@prisma/orm-extension-supabase`. Every other `@prisma/orm-*` package released with the ORM is GA, at `8.0.1`.

A PostgreSQL extension, for example:

```jsonc
// before
"peerDependencies": {
  "@prisma/orm-framework":       "8.0.0-rc.30",
  "@prisma/orm-family-sql":      "8.0.0-rc.30",
  "@prisma/orm-target-postgres": "8.0.0-rc.30"
},
"devDependencies": {
  "@prisma/orm-framework":       "8.0.0-rc.30",
  "@prisma/orm-family-sql":      "8.0.0-rc.30",
  "@prisma/orm-target-postgres": "8.0.0-rc.30",
  "@prisma/orm-postgres":        "8.0.0-rc.30"
}

// after
"peerDependencies": {
  "@prisma/orm-framework":       "^8.0.1",
  "@prisma/orm-family-sql":      "^8.0.1",
  "@prisma/orm-target-postgres": "^8.0.1"
},
"devDependencies": {
  "@prisma/orm-framework":       "~8.0.1",
  "@prisma/orm-family-sql":      "~8.0.1",
  "@prisma/orm-target-postgres": "~8.0.1",
  "@prisma/orm-postgres":        "~8.0.1"
}
```

- Write `~8.0.1-ea.0` for a package at Early Access, under both keys. Your extension then needs a new version for each Prisma release, because that range accepts no later one.
- Write a tilde, `~8.0.1`, on a GA package too, under `peerDependencies`, if the extension uses anything of it whose name starts with `ea_`, `preview_` or `rc_` (for a type or class, `Ea_`, `Preview_` or `Rc_`): the next release may change it.
- Never write `8.0.0`: no Prisma package has that version, and `~8.0.0-ea.0` accepts old release candidates.
- If the extension lists `prisma` under `devDependencies`, write exactly the highest `prisma` version with no `-dev.` in it whose `@prisma/orm-toolchain` dependency is `8.0.1`. If there is none yet, the upgrade reference says what to do until there is.
- If this is not the last step of your upgrade, because you are going on to 8.1 or later, the peer ranges can stay as they are here: the later steps say when they must change.

## `exact-pin-check-removed`

Remove the check. Ranges replace the rule it enforced, and the package manager reports a mismatch at install.

## `extension-version-follows-the-release`

We recommend taking the major and minor of the first Prisma release the extension works with. So the first version for release 8.0 is `8.0.1`, or `8.0.1-ea.0` for an extension that is not finished. If you published `8.0.0-rc.N` versions of your own, do not publish a version such as `8.0.0-ea.0` or `8.0.0-preview.0`: it sorts below them. The section "From release 8.0: number your package and declare ranges" of the upgrade reference has the full convention.
