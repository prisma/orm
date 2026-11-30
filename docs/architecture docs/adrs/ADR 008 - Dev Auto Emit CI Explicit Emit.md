# ADR 008 — Dev Auto-Emit, CI Explicit Emit

## At a glance

In development, a build-tool plugin emits the contract for you:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { prismaVitePlugin } from '@prisma/orm-postgres/vite-plugin-contract-emit';

export default defineConfig({
  plugins: [prismaVitePlugin()],
});
```

In CI, a step runs the emit explicitly and fails if the committed files differ from what it produces:

```sh
prisma contract emit
git diff --exit-code
```

## Decision

- **Development:** the contract's emitted files, `contract.json` and `contract.d.ts`, are written automatically by a build-tool plugin when the dev server starts and whenever a file the contract is built from changes. The developer runs no emit step.
- **CI:** emitting is an explicit step. CI does not trust the committed copies: it emits again from the contract source and fails the build on any difference.
- The files CI checks are the authority. What the plugin writes in development is a convenience and is never trusted on its own.

## Why

Prisma 7 made every developer run `prisma generate` by hand, and a forgotten run meant types that no longer matched the schema. Developers want the emitted files to follow their edits without a manual step. CI wants the opposite: a reproducible result that does not depend on what happened to be on a developer's machine. Splitting the two keeps the inner loop fast and the merged files trustworthy.

## How it works

### In development: the Vite plugin

Vite is the one build tool with a plugin today. Each database package publishes it as `./vite-plugin-contract-emit`, for example `@prisma/orm-postgres/vite-plugin-contract-emit`. The plugin:

- loads `prisma.config.ts` with the CLI's config loader and emits once when the dev server starts;
- watches the config module, every input the contract is built from (the PSL files, or the TypeScript modules of a TypeScript contract), and the modules those import, and emits again when one changes. It waits 150 ms by default (`debounceMs`), so a burst of edits causes one emit;
- writes both files through the same emit operation as `prisma contract emit`, which stages them, renames `contract.d.ts` before `contract.json`, and restores the previous pair if a rename fails, so the dev server never reads a mismatched pair; the plugin then reloads the page;
- shows an emit error in Vite's error overlay and in the terminal.

Projects on other build tools run `prisma contract emit` themselves, or in a watch script of their own.

### In CI: an explicit emit and a diff

The emitted files are committed. CI runs `prisma contract emit` from the contract source and fails when the result differs from the committed files. [ADR 100](ADR%20100%20-%20CI%20contract%20emission%20trust%20model.md) proposes running that emit in a sandbox; `prisma contract emit` does not do that today.

### A contract used without emitting

A TypeScript contract can also be passed straight to the client without emitting at all ([ADR 274](ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value%2C%20so%20every%20other%20option%20is%20inferred.md)). The emitted `contract.json` is still what tools outside the application read, such as the migration commands, so CI still emits and checks it.

## Consequences

- Developers on Vite never run an emit by hand.
- A pull request whose committed contract files are stale fails in CI, not in production.
- Each further build tool needs its own plugin. Until one exists, its users emit by hand or in a script.

## Alternatives considered

- **Always emit explicitly, also in development.** Consistent, but it brings back the forgotten manual step that Prisma 7 users suffered from.
- **Emit automatically in CI too.** CI would then check its own output against itself, and a stale committed file would never be caught.
- **A long-running emitter daemon instead of build-tool plugins.** One more process to start and keep alive, for no gain over a plugin that the dev server already runs.
