---
type: Reference
title: "TypeScript module settings for Prisma 8 projects"
description: "Which `tsconfig.json` settings a project with Prisma 8 needs, which ones fit a bundler, plain Node or an existing CommonJS project, and what `prisma orm init` writes or leaves alone in `tsconfig.json`, `package.json` and `db.ts`."
x-belongs-to: "/design/subjects/supported-platforms.md"
---

# TypeScript module settings for Prisma 8 projects

> **This page isn't binding.** It belongs to [Supported platforms](../design/subjects/supported-platforms.md), where you find what has been decided. <!-- recall -->

Which `tsconfig.json` settings a Prisma 8 project needs, which ones work for which kind of project, and what `prisma orm init` writes. Guides that show a tsconfig for a Prisma 8 project, including the Prisma ORM 7 to 8 upgrade guides, should follow this page.

## What Prisma 8 requires

- **An ESM-capable `module` setting.** The `@prisma/orm-*` packages ship ES modules only; every export is an `.mjs` file.
- **`resolveJsonModule: true`.** The scaffolded `db.ts` imports the emitted `contract.json`.
- **The import attribute, where the file is an ES module.** `db.ts` imports the contract with `with { type: 'json' }`. TypeScript accepts that attribute only when `module` is `esnext`, `node18`, `node20`, `nodenext`, or `preserve`, and only from TypeScript 5.3.
- **The emitted declarations in `include`,** so `contract.d.ts` is part of the program.

Prisma 8 does not require `NodeNext`. Under `"module": "NodeNext"` with `"type": "module"` in `package.json`, TypeScript requires a `.js` extension on every relative import, because Node's ESM loader requires one at runtime. That is Node's rule, and it only matters to projects that compile with `tsc` and run the output with plain `node`.

## Which settings to use

| Project | Settings | Notes |
| --- | --- | --- |
| Already on an ESM-capable `module` | Keep it; add `resolveJsonModule` and the `include` entry | Nothing else changes. |
| CommonJS, staying CommonJS | `"module": "nodenext"` and `resolveJsonModule`; `db.ts` imports the JSON without the `with { type: "json" }` attribute | No `"type": "module"`, no `.js` extensions, no import attribute. The attribute-free import works only because `nodenext` emits `db.ts` as CommonJS here; a file emitted as an ES module needs the attribute. |
| Running through `tsx`, `vite`, `next`, `esbuild`, or another bundler | `"module": "preserve"`, `"moduleResolution": "bundler"`, `resolveJsonModule` | Accepts extensionless imports and the import attribute. Needs TypeScript 5.4 or later, the release that added `preserve`. This is what `prisma orm init` writes. |
| Compiled with `tsc` and run with plain `node` as ES modules | `"module": "NodeNext"` | Every relative import needs its `.js` extension. |

## What `prisma orm init` writes

- It merges `resolveJsonModule: true` into an existing `tsconfig.json`, and adds `node` to `compilerOptions.types` while keeping the entries already there, so `process.env` typechecks in a project with an explicit `types` list (`packages/1-framework/3-tooling/cli/src/commands/init/templates/tsconfig.ts`). It keeps the project's `module` / `moduleResolution` when they are `preserve` or `esnext` with `bundler`, or, in a package with `"type": "module"`, `nodenext` / `node18` / `node20` with `nodenext` or `node16`. Any other pair, or half of one, it replaces with `module: 'preserve'` and `moduleResolution: 'bundler'`. It reports only that it updated the file.
- It scaffolds `db.ts` with the `with { type: 'json' }` import, and imports its type as `./contract.d.js`, which resolves to the emitted `contract.d.ts` under `bundler`, `node16` and `nodenext` alike, even when a TypeScript contract source `contract.ts` sits beside it (the `databaseFile` template in each target package's `src/init/templates.ts`).
- It sets `"type": "module"` in a `package.json` it creates, or in one that declares no `dependencies` yet (a TypeScript project with only `devDependencies` counts as new). An existing project that declares `dependencies` keeps its module type, because setting it would change how the project's own `.js` files load. When it has no `"type"`, init warns what that means for `db.ts`: Node 24 and later still load it, and CommonJS code can `require` it, but Node prints `MODULE_TYPELESS_PACKAGE_JSON` and reparses the file as an ES module; `tsx` loads it without the warning. Setting `"type": "module"` removes the warning.
- When `package.json` declares a `"type"` other than `"module"`, it keeps the user's value and warns that `db.ts` will not load under it (`commands/init/hygiene-package-scripts.ts`). For a CommonJS project, the attribute-free import from the table above would load, because the file runs as CommonJS; Node requires the attribute when the file runs as an ES module.

## How the CommonJS option was verified

Tested on Node 24.13 with TypeScript 5.9.3 against the workspace build:

- At runtime, a plain `.cjs` file can `require("./contract.json")`, `require("@prisma/orm-postgres/runtime")` and `require("@prisma/orm-postgres/static")`, and `postgres({ contract: contractFromJson(contractJson), url })` constructs the client. This was checked again on Node 24.16 after the clients started taking a contract value. Node's `require(esm)` loads the ESM-only package because it has no top-level `await`.
- For types, a `.cts` file, or a `.ts` file in a package without `"type": "module"`, that imports `@prisma/orm-postgres/runtime` and `./contract.json` typechecks under `"module": "nodenext"` with no import attribute and no `.js` extensions.
- `"module": "node16"` rejects the same file with TS1479, and `"moduleResolution": "node10"` cannot resolve the package at all.
