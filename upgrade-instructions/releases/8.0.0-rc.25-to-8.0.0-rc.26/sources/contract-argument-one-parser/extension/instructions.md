---
changes:
  - id: control-api-ref-resolution-takes-migration-dir
    summary: |
      `resolveContractRef`, `resolveContractRefToSnapshot`, `resolveFromForPlan` and `resolveToForPlan`, from `@prisma/orm-toolchain/cli/control-api`, take one more required field in their options or context, `migrationDirResolution: { cwd, spaceMigrationsDir }`: the folder a path argument is resolved against, and the migrations folder of the space, such as `<project>/migrations/app`. A call without it no longer compiles.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:resolveContractRef|resolveContractRefToSnapshot|resolveFromForPlan|resolveToForPlan)\s*\('
---

# Resolving a contract argument through the control API

The CLI now reads every contract argument with one parser, which also accepts a path to a migration directory. Extension code that only runs the CLI sees the error-code changes the app guide describes under `contract-argument-one-parser`. Code that calls the control API's resolvers changes as below.

## `control-api-ref-resolution-takes-migration-dir`

A program that resolves contract arguments through the control API passes the folder a path argument is resolved against, and the space's migrations folder:

```ts
import { join } from 'node:path';
import { resolveContractRef } from '@prisma/orm-toolchain/cli/control-api';

// before
resolveContractRef(input, { ...context });
// after
resolveContractRef(input, {
  ...context,
  migrationDirResolution: { cwd: process.cwd(), spaceMigrationsDir: join(projectDir, 'migrations/app') },
});
```

The same field goes in the options of `resolveContractRefToSnapshot`, `resolveFromForPlan` and `resolveToForPlan`.
