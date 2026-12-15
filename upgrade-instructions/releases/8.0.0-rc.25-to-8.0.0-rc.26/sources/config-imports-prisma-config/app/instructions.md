---
changes:
  - id: config-imports-prisma-config
    summary: |
      `prisma.config.ts` imports `definePrismaConfig` from `prisma/config`, and the application no longer lists `@prisma/cli-engine`, so the config is made by the engine the `prisma` command runs and no line of the application's own can name another version.
    detection:
      glob: "**/{prisma.config.ts,prisma.config.mts,prisma.config.cts,prisma.config.js,prisma.config.mjs,prisma.config.cjs,package.json}"
      matches:
        - "(['\"])@prisma/cli-engine\\1"
---

# The config imports `prisma/config`, and the application does not list the engine

## `config-imports-prisma-config`

`prisma orm init` used to write `import { definePrismaConfig } from '@prisma/cli-engine';` into `prisma.config.ts` and add `@prisma/cli-engine` to `devDependencies`. The `prisma` command runs on one exact version of that engine and depends on it at that version. The `prisma` package also exports `definePrismaConfig` from `prisma/config`, re-exported from that same engine. Importing it from there means the config is made by the engine the command runs. A line of the application's own for the engine stays where it was written while each release of `prisma` and the ORM toolchain names a new exact engine version. Once they move on, npm refuses to install the project (`ERESOLVE`), and pnpm installs it with the toolchain running on the old engine. So `init` now writes the `prisma/config` import and lists no engine.

Do this in each project whose `package.json` lists the `prisma` package, the one that provides the `prisma` command. `prisma` exports `prisma/config` from `8.0.0-rc.9` on; update `prisma` first if the project has an earlier version.

1. In each `prisma.config.*` file of that project that imports `definePrismaConfig` from `@prisma/cli-engine`, change that module name to `prisma/config`. If the file imports anything else from `@prisma/cli-engine`, leave the file as it is.
2. Decide about the `@prisma/cli-engine` line in that `package.json`. Do this step also in a project whose config already imports `prisma/config` but whose `package.json` still lists the engine.
   - Keep the line if the project's own source files, outside `node_modules`, import from `@prisma/cli-engine` or one of its subpaths, such as `import type { CliStructuredError } from '@prisma/cli-engine/protocol'`.
   - Keep the line in a Yarn project whose `.yarnrc.yml` sets `nmHoistingLimits: dependencies`. Yarn then keeps the engine inside `node_modules/prisma`, where the toolchain cannot find it.
   - Otherwise remove the line from `devDependencies` (or `dependencies`), then install.

   A line you keep names the exact version `@prisma/orm-toolchain` gives for `@prisma/cli-engine` in its `peerDependencies`. Any other version makes npm refuse to install (`ERESOLVE`). If you change the version, install afterwards.

```ts
// prisma.config.ts, before
import { definePrismaConfig } from '@prisma/cli-engine';
// after
import { definePrismaConfig } from 'prisma/config';
```

```diff
 // package.json, when no source file imports the engine and Yarn does not limit hoisting
   "devDependencies": {
-    "@prisma/cli-engine": "^0.10.4",
     "prisma": "^8.0.0-rc.36"
   }
```

Nothing else in the config changes, and `prisma contract emit` produces the same files.

Under Yarn, install now reports that the project does not provide `@prisma/cli-engine` to `@prisma/orm-toolchain`. That is expected: the toolchain uses the copy `prisma` brings. Under Yarn Plug'n'Play no `prisma.config.ts` loads today, with either import, so this step changes nothing there.
