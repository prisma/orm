---
changes:
  - id: engine-pin-moves-to-0-12-2
    summary: |
      The toolchain now peers `@prisma/cli-engine@0.12.2` (up from 0.10.4 in the last release, or 0.11.0, 0.12.0 or 0.12.1 in a development build). An extension package that uses `@prisma/cli-engine` together with the ORM toolchain, for its tests or tooling, must move to `0.12.2`; a pin no package uses with the toolchain can stay, as listed below. The detection matches every declaration of `@prisma/cli-engine` in a `pnpm-workspace.yaml`, and in a `package.json` that lists an `@prisma/orm-*` package or has an entry for the engine inside `overrides` or `resolutions`, unless its value is the plain version `0.12.2`, the version the toolchain peers. An exact pin in npm's object form, `{ ".": "0.12.2" }`, is matched too and needs no change. Override entries are detected at the top level of `overrides` or `resolutions` and one level down, under another package; an entry nested deeper is not detected, so check for one by hand.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '(?<![\s\S])(?:(?=\s*\{)(?=[\s\S]*(?:"@prisma/orm-[a-z-]+"\s*:|"(?:overrides|resolutions)"\s*:\s*\{(?:[^{}]|\{[^{}]*\})*?(?:\{[^{}]*?)?@prisma/cli-engine(?:@[^"\s]*)?"\s*:))|(?!\s*\{))[\s\S]*@prisma/cli-engine(?:@[^''"\s:]*)?[''"]?\s*:(?!\s*[''"]?0\.12\.2[''"]?\s*(?:[,}\r\n#]|$))'
---

## `engine-pin-moves-to-0-12-2`

Leave these as they are:

- A pin that is exactly `0.12.2`, including npm's object form `{ ".": "0.12.2" }`.
- npm's nested override under a package that is not an `@prisma/orm-*` package and does not depend on one, such as `"some-package": { "@prisma/cli-engine": "0.11.0" }`. It applies only below that package.
- pnpm's `"some-package>@prisma/cli-engine"` when `some-package` is not an `@prisma/orm-*` package, even if it depends on one. It applies only to that package's own dependency on the engine.
- A pin in a `package.json` that lists no `@prisma/orm-*` package, such as a workspace root, when no package of the workspace takes the engine from it together with the ORM toolchain.

Change every other `@prisma/cli-engine` version, such as `0.10.4`, `0.12.1`, `0.12.0`, `0.11.0`, `^0.11.0` or `^0.12.2`, to exactly `0.12.2`, then reinstall. The toolchain peers that exact version, so a range that allows any other version, newer ones included, can install an engine it refuses.

- **A dependency line** in a `package.json` that lists an `@prisma/orm-*` package.
- **A top-level `overrides` or `resolutions` entry,** such as npm's `"@prisma/cli-engine": "0.11.0"` or `"@prisma/cli-engine": { ".": "0.11.0" }`, or Yarn's `"**/@prisma/cli-engine"`. It pins the engine for every package of the workspace, so change it even in a root `package.json` that lists no `@prisma/orm-*` package. In npm's object form, change the value of `"."`. npm refuses an override of a package that the same `package.json` also depends on directly unless both are written the same, so write such a direct dependency the same as the override.
- **npm's nested override under an `@prisma/orm-*` package, or under a package that depends on one,** such as `"@prisma/orm-toolchain": { "@prisma/cli-engine": "0.11.0" }`. It applies to every copy of the engine below that package.
- **pnpm's `"<package>>@prisma/cli-engine"` when `<package>` is an `@prisma/orm-*` package,** such as `"@prisma/orm-toolchain>@prisma/cli-engine"`. It applies to that package's own dependency on the engine.
- **A `pnpm-workspace.yaml` pin,** when a package that takes the engine from it lists an `@prisma/orm-*` package. The detection matches every `pnpm-workspace.yaml` that declares the engine, whatever its packages are.
- **An override nested more than one level down,** such as npm's `"a": { "b": { "@prisma/cli-engine": "0.11.0" } }`, by the rule for the package it is scoped under. The detection does not find these, so look for one by hand.
- **A workspace-root pin that an ORM package uses.** For example, a root `package.json` lists `"devDependencies": { "@prisma/cli-engine": "0.11.0" }`, and `apps/web` lists `@prisma/orm-postgres` and takes the engine from the root: change the root pin to `0.12.2`. The detection does not match a root `package.json` that lists no `@prisma/orm-*` package and has no `overrides` or `resolutions` entry for the engine, so check the root by hand.

A test fake that implements the engine's `PackageOperations` interface itself needs the new `installDependencies` method; a fake package-manager runner passed to `createTestCli` needs nothing.
