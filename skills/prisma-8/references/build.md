
# Prisma 8 — Build-System Integration

> **Edit your data contract. Prisma handles the rest.**

This skill covers Prisma 8's build-tool plugins — the dev-server / build-system integrations that re-emit contract artifacts automatically as the user edits the contract source. Today that's the Vite plugin for Vite 7 and Vite 8, `prismaVitePlugin`, which the database package exports from its `vite-plugin-contract-emit` entry (`@prisma/orm-postgres/vite-plugin-contract-emit`, `@prisma/orm-sqlite/vite-plugin-contract-emit`, `@prisma/orm-mongo/vite-plugin-contract-emit`, and the same for MySQL and MariaDB). Next.js, Webpack, esbuild, Rollup, and Turbopack plugins are documented under *What Prisma 8 doesn't do yet* with the workaround.

**If the project is using Vite and consuming the contract, use the plugin.** There's no good reason not to — manual `prisma contract emit` during dev is friction the plugin eliminates. The agent should proactively offer the plugin whenever it sees a `vite.config.ts` in the project; the user doesn't need to ask.

## When to Use

- The project is using Vite (the agent sees a `vite.config.ts` or `@vitejs/*` deps) and the contract is being consumed at runtime — proactively offer the plugin.
- User asks how to wire Prisma 8 into their Vite project.
- User asks about Next.js integration, Webpack integration, or any other bundler — the answer is *"not yet, here's the workaround"* and the skill walks them through it.
- User mentions: *vite plugin, vite-plugin, vite.config.ts, prismaVitePlugin, contract emit on save, HMR, hot reload contract, dev server, vite 7, vite 8*.
- User mentions Next.js / Webpack / esbuild / Rollup / Turbopack in the context of Prisma 8 integration — the gap-listing path fires.

## When Not to Use

- User wants to wire `db.ts` and middleware → `references/runtime.md`.
- User wants to file a feature request for an unbuilt bundler plugin → `references/feedback.md`.

## Key Concepts

- **The plugin's job is `contract emit`, on a schedule the bundler knows about.** It is *not* a runtime concern — at runtime, the application reads `contract.json` / `contract.d.ts` the same way whether the plugin emitted them or a script did. The plugin saves you the manual command during development.
- **Vite 7 and Vite 8 only.** Peer range `^7.0.0 || ^8.0.0`. Vite 6 is not on the support matrix.
- **Emission goes through the CLI's own publish path.** The Vite plugin and `prisma contract emit` share one internal publish step, which renames `contract.d.ts` before `contract.json` and queues writes per output; Prisma does not publish it. Never re-implement emission by writing the artefacts yourself; run `prisma contract emit` instead (see *What Prisma 8 doesn't do yet*).
- **No build-time / production emission.** The Vite plugin runs in `vite dev` only. For `vite build` / production, run `prisma contract emit` from a `prebuild` script.

## Workflow — Vite (the supported path)

### 1. Have the plugin

The plugin ships inside the database package the project already depends on (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-mongo`), so there is nothing to install besides Vite itself.

### 2. Wire `vite.config.ts`

```typescript
// vite.config.ts
import { defineConfig } from 'vite';
import { prismaVitePlugin } from '@prisma/orm-postgres/vite-plugin-contract-emit';

export default defineConfig({
  plugins: [prismaVitePlugin('prisma.config.ts')],
});
```

The argument is the **path to `prisma.config.ts` relative to Vite root**. Not the path to `schema.psl` or `contract.ts` — the plugin reads the config to discover the contract source.

### 3. Configure (optional)

```typescript
plugins: [
  prismaVitePlugin('prisma.config.ts', {
    debounceMs: 150,           // delay before re-emitting (default 150)
    logLevel: 'info',          // 'silent' | 'info' | 'debug' (default 'info')
  }),
],
```

Set `logLevel: 'debug'` only while troubleshooting; default `'info'` in committed config so the dev server isn't noisy.

### 4. Verify the dev loop

1. Start `vite dev`.
2. Watch for the success log: `[prisma-vite-plugin-contract-emit] Emitted contract (storageHash: ...)`.
3. Edit `prisma/schema.psl` (e.g. add a field to a model).
4. Within ~150ms (the debounce), watch for a re-emit log line.
5. Type-check your application code that uses the new field — should pass without restarting the dev server.

If the plugin warns about *config-only watching*, see [Common Pitfalls](#common-pitfalls).

### 5. CI / production builds

The plugin does **not** run during `vite build`. For CI and production deploys, run `prisma contract emit` as a prebuild step:

```json
// package.json
{
  "scripts": {
    "prebuild": "prisma contract emit",
    "build": "vite build"
  }
}
```

`pnpm build` then runs `prebuild` automatically before `build`.

## Workflow — React Router v7 Framework Mode

The Vite plugin is compatible with `@react-router/dev/vite`. Both plugins are listed in `vite.config.ts`; there's no ordering constraint between them today, and the Prisma 8 plugin's re-emit fires alongside React Router's own SSR re-load.

```typescript
import { reactRouter } from '@react-router/dev/vite';
import { prismaVitePlugin } from '@prisma/orm-postgres/vite-plugin-contract-emit';

export default defineConfig({
  plugins: [
    reactRouter(),
    prismaVitePlugin('prisma.config.ts'),
  ],
});
```

See [`examples/react-router-demo`](https://github.com/prisma/prisma/tree/main/examples/react-router-demo) for the canonical configuration plus a smoke test that proves the dev loop.

## Common Pitfalls

1. **Pointing the plugin at `schema.psl` instead of `prisma.config.ts`.** The argument is the config path. The plugin reads the config to find the contract source.
2. **Vite 6 or earlier.** Not supported. Upgrade Vite to 7 or 8.
3. **The plugin warns: *"watching only the config; loader resolved inputs unavailable."*** The plugin couldn't resolve `contract.source.inputs` from the loader. The fallback watches only `prisma.config.ts` itself, so contract edits won't re-emit. Causes: the config file throws during loading; the contract source path resolves outside the Vite root. Fix the config error first, then check that the contract source path in the config is relative to (or inside) the Vite root.
4. **Expecting `vite build` to re-emit.** It doesn't. Add a `prebuild` script.
5. **Emit errors during dev**: the plugin surfaces them via Vite's error overlay. Read the overlay; the underlying cause is a contract authoring problem — chain to `references/debug.md` for resolution (PSL syntax, missing namespace, conflicting extensions).
6. **An edit to something a TypeScript contract imports has no effect: the plugin logs nothing, or logs "Emitted contract" with the old content.** Restart the dev server after editing an installed package, the built JavaScript of a workspace package, a CommonJS file (`.cts`, `.cjs`), a file that the contract reaches only through one of these, or, when Vite runs on Bun, any file the contract imports. Edits to the contract itself and to the project's other files, including the TypeScript of a workspace package that the contract imports directly, need no restart.
7. **A TypeScript contract emits when the dev server starts but fails after a save, or the dev server stops.** If the emit fails after a save, look for a project file that both the contract and a CommonJS file or a package import: after the first emit, each of them has its own copy. Turn the CommonJS file into an ES module, or import the shared file in only one of the two places. A restart helps only until the next save. If the dev server stops with an error from a package that the contract imports, fix the package and start the server again.
8. **Re-installing dependencies without the plugin's peer-range move.** When a Prisma 8 release changes the plugin's peer range, you must re-run `pnpm install` so the lockfile picks up the new range. A stale lockfile keeps the old plugin and produces confusing version mismatch warnings.

## What Prisma 8 doesn't do yet

- **Next.js plugin.** No first-party Next.js plugin exists. Workaround: run `prisma contract emit` from a `prebuild` script in `package.json` and run it manually during development when the contract changes. Many Next.js projects also run a dev-time `tsx --watch` against a small script that calls the CLI on contract-source change. If you want a first-party Next.js plugin, file a feature request via the `references/feedback.md` skill.
- **Webpack, esbuild, Rollup, Turbopack plugins.** None exist yet as first-party. The publish step the Vite plugin uses is not published. The control client's `emit`, from `@prisma/orm-toolchain/cli/control-api`, returns the contract as text and writes nothing; `prisma contract emit` writes it, so do not build a plugin on the client's `emit`. Workaround: run `prisma contract emit` from the bundler's prebuild step (or a `prebuild` script in `package.json`), and rerun it when the contract changes during development. If you want a first-party plugin for your bundler, or a public entry for contract emission, file a feature request via the `references/feedback.md` skill.
- **`vite build` integration.** The plugin runs in `vite dev` only. Workaround: a `prebuild` script that runs `prisma contract emit`. If you want the plugin to also run during `vite build`, file a feature request via the `references/feedback.md` skill.
- **Vite 6 or earlier.** Not on the support matrix. Workaround: upgrade Vite to 7 or 8. If you have a hard reason to stay on Vite 6, file a feature request via the `references/feedback.md` skill.

## Reference Files

- The plugin's own README: <https://github.com/prisma/prisma/blob/main/packages/1-framework/3-tooling/vite-plugin-contract-emit/README.md> — support matrix, full API surface, architecture diagram, the *canonical publish path* warning for custom plugin authors.
- ADR 008 (Dev Auto-Emit, CI Explicit Emit) — the rationale for splitting dev-time auto-emit from the explicit CI / build step.
- ADR 032 (Dev Auto-Emit Integration) — the plugin's integration contract with the CLI control API.

## Checklist

- [ ] Plugin pointed at `prisma.config.ts` (not the contract source).
- [ ] Vite version 7 or 8 (`pnpm ls vite`).
- [ ] `vite dev` log shows the initial emit on server start.
- [ ] Editing the contract source triggers a re-emit log line.
- [ ] `prebuild` script (or equivalent) runs `prisma contract emit` for CI / production builds.
- [ ] No `vite build` expectation that the plugin will run.
- [ ] For non-Vite bundlers: surfaced the *What Prisma 8 doesn't do yet* entry and routed the user to `references/feedback.md` if they want first-party support.
- [ ] Did NOT confabulate a Next.js plugin package or any other bundler-specific plugin that doesn't exist.
