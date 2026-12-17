---
changes:
  - id: contract-infer-asks-before-overwriting
    summary: |
      `prisma contract infer` now asks before it replaces a file at its output path, unless the file is the untouched starter contract `prisma orm init` wrote. A script or CI job that runs it over a contract that already exists must pass `--confirm <path>`, or it fails with `CLI.CONSENT_REQUIRED`.
    detection:
      glob: "**/{package.json,*.sh,*.yml,*.yaml,Makefile}"
      matches:
        - 'contract infer(?![^\n]*--confirm)'
  - id: contract-format-writes-lf
    summary: |
      `prisma contract format` writes LF line endings when the config names none, as the editor extension does. It used the operating system's line ending, CRLF on Windows. To keep CRLF, set `formatter: { newline: 'CRLF' }` in the config.
  - id: prisma6-side-by-side-postinstall
    summary: |
      A project that runs Prisma 6 beside Prisma 8 as the `prisma6` npm alias needs a `postinstall` script that generates the Prisma 6 client. Without it, a fresh install leaves the client ungenerated and the app fails with "@prisma/client did not initialize yet". `prisma orm init` now prints this step.
    detection:
      glob: "**/package.json"
      matches:
        - '(?<![\s\S])(?![\s\S]*"postinstall"\s*:[^\n]*prisma6)[\s\S]*node_modules/prisma6/build/index\.js'
  - id: init-new-app-is-an-es-module
    summary: |
      `prisma orm init` now sets `"type": "module"` in the `package.json` of a new app, one that listed no `dependencies` before init ran and declares no `type`. An existing app's `type`, and a `type` the new app already declares, are left as they are.
  - id: typescript-contract-loads-in-a-commonjs-package
    summary: |
      A `contract.ts` in a package whose `package.json` says `"type": "commonjs"` now loads; `contract emit` used to fail with `CONTRACT.SOURCE_LOAD_FAILED`.
---

## `contract-infer-asks-before-overwriting`

Find each place that runs `prisma contract infer` without a person at the terminal, such as a `package.json` script, a shell script or a CI job. If the file at its output path can already exist there, and is not the starter contract `prisma orm init` wrote, add `--confirm <path>`, where `<path>` is the output path relative to the directory the command runs in, for example `--confirm src/prisma/contract.prisma`. `--yes` does not consent to the replacement. Interactive runs ask you to type the path instead, and need no change.

## `contract-format-writes-lf`

If the project keeps its `.prisma` files with CRLF line endings, add `formatter: { newline: 'CRLF' }` to the `defineConfig` call in `prisma.config.ts`. Otherwise change nothing: the next `prisma contract format` writes LF.

## `prisma6-side-by-side-postinstall`

In each `package.json` with a `prisma6` script, add this `postinstall` script, with the command your package manager uses to run the `prisma6` script (`npm run prisma6 -- generate`, `pnpm prisma6 generate`, `yarn prisma6 generate` or `bun run prisma6 generate`):

```json
"postinstall": "node -e \"if (require('fs').existsSync('node_modules/prisma6')) require('child_process').execSync('npm run prisma6 -- generate', { stdio: 'inherit' })\""
```

If the `package.json` already has a `postinstall`, add this command to it with `&&` instead of replacing it. The script skips generation when `prisma6` is not installed, as in an install without dev dependencies; such an install has no Prisma 6 client either, so generate it in the build step that has dev dependencies.

## `init-new-app-is-an-es-module`

Change nothing in an existing project.

## `typescript-contract-loads-in-a-commonjs-package`

If you renamed `contract.ts` or changed the package's `type` only so that `contract emit` could load the contract, you can undo it.
