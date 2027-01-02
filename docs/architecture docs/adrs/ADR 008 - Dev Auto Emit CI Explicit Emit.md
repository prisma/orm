---
type: ADR
title: "Dev Auto-Emit, CI Explicit Emit"
description: "In development, a plugin for the build tool emits `contract.json` and `contract.d.ts` whenever the contract's source changes, and never leaves two files from different sources. CI runs `prisma contract emit` over the committed files and fails if the working tree changed. Only the committed files that CI has checked can be relied on. The command has no mode to compare."
x-belongs-to: "/design/subjects/data-contract.md"
---

# ADR 008 — Dev Auto-Emit, CI Explicit Emit

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

## At a glance

| Where | Who emits `contract.json` and `contract.d.ts` | Which copy is trusted |
| --- | --- | --- |
| Development | A build-tool plugin, automatically, whenever the contract's source changes | None: what the plugin writes is a convenience for the inner loop |
| CI | An explicit `prisma contract emit` step, followed by a check that fails when the emitted files differ from the committed ones, such as `git diff --exit-code` | The committed files, once CI has checked them |

In CI:

```sh
prisma contract emit
git diff --exit-code
```

## Decision

- **Development:** the emitted files follow the contract's source without a manual step. A plugin for the developer's build tool emits them when the dev server starts and whenever the config file or a file the contract is built from changes, waiting briefly so that a burst of changes emits once, and shows an emit error in the dev server's error display.
- **CI:** emitting is an explicit step. CI does not trust the committed copies before checking them: it emits again from the contract source over them, then fails the build if the working tree changed. `prisma contract emit` has no compare mode of its own.
- **No mismatched pair:** a plugin never leaves a `contract.json` and a `contract.d.ts` from different sources on disk, because the application imports both.
- **Authority:** the committed files that CI has checked are the authority. What a plugin writes in development is never trusted on its own.

## Why

Prisma 7 made every developer run `prisma generate` by hand, and a forgotten run meant types that no longer matched the schema. Developers want the emitted files to follow their edits without a manual step. CI wants the opposite: a reproducible result that does not depend on what happened to be on a developer's machine. Splitting the two keeps the inner loop fast and the merged files trustworthy.

A plugin emits through the same operation as `prisma contract emit`, so development and CI produce the same files from the same source.

A TypeScript contract can also be passed straight to the client without emitting ([ADR 274](ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value%2C%20so%20every%20other%20option%20is%20inferred.md)). The emitted `contract.json` is still what tools outside the application read, such as the migration commands, so CI still emits and checks it.

## Consequences

- A developer whose build tool has a plugin never runs an emit by hand; on a build tool without one, they run `prisma contract emit` themselves or in a watch script.
- A pull request whose committed contract files are stale fails in CI, not in production.
- Each build tool needs its own plugin.
- [ADR 100](ADR%20100%20-%20CI%20contract%20emission%20trust%20model.md) records how the CI emit should treat the contract source as untrusted input.

## Alternatives considered

- **Always emit explicitly, also in development.** Consistent, but it brings back the forgotten manual step that Prisma 7 users suffered from.
- **Emit automatically in CI too, and use that output.** CI would build from what it emitted without comparing it to the committed files, so a stale committed file would never be caught.
- **A long-running emitter daemon instead of build-tool plugins.** One more process to start and keep alive, for no gain over a plugin that the dev server already runs.
