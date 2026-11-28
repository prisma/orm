---
changes:
  - id: config-imports-prisma-config
    summary: |
      `prisma.config.ts` imports `definePrismaConfig` from `prisma/config`, and the application no longer lists `@prisma/cli-engine`. The `prisma` package depends on the engine at the exact version it runs, so a line of the application's own can only drift from it.
    detection:
      glob: "**/prisma.config.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - "(['\"])@prisma/cli-engine\\1"
---

# The config imports `prisma/config`, and the application does not list the engine

## `config-imports-prisma-config`

`prisma orm init` used to write `import { definePrismaConfig } from '@prisma/cli-engine';` into `prisma.config.ts`, and to add `@prisma/cli-engine` to `devDependencies`. The `prisma` command runs on exactly one version of that engine, and depends on it at that exact version. A line for the engine in the application can name another version after an update, for example when the package manager saves it as a caret range. `prisma/config`, which the `prisma` package provides, exports the same `definePrismaConfig`, so `init` now writes that import and lists no engine.

Do this only in a project whose `package.json` lists the published `prisma` package, at a version or range from the registry. A project that runs the `prisma` command some other way, such as through a workspace link, keeps its import.

1. In each `prisma.config.ts` (or `.mts`, `.js`, `.mjs`) that imports from `@prisma/cli-engine`, change that module name to `prisma/config`. Only `definePrismaConfig` comes from there; if the file imports anything else from `@prisma/cli-engine`, leave the file and the dependency as they are.
2. Remove `@prisma/cli-engine` from `devDependencies` (or `dependencies`) in the `package.json` of each project you changed, then install.

```ts
// before
import { definePrismaConfig } from '@prisma/cli-engine';
// after
import { definePrismaConfig } from 'prisma/config';
```

Nothing else in the config changes, and `prisma contract emit` produces the same files.
