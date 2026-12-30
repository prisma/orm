---
type: ADR
title: "A PSL contract is every file its config's glob matches that opts in"
description: "A Prisma schema can be divided into several files. The config names them with a pattern such as `./prisma/**/*.prisma`, and a file belongs to the contract only if it also contains `// use prisma-8`. A file without this line is ignored without a message. `contract emit` and the editor use the same rule. A folder alone isn't accepted: write the pattern."
x-belongs-to: "/design/subjects/data-contract/prisma-schema-language.md"
---

# ADR 346 — A PSL contract is every file its config's glob matches that opts in

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Prisma Schema Language](../../design/subjects/data-contract/prisma-schema-language.md). <!-- recall -->

**Status:** Accepted

## Decision

A PSL contract can be split across files. The config names them with a glob, and each file opts in with its first line:

`prisma.config.ts`:

```ts
import { definePrismaConfig } from 'prisma/config';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './prisma/**/*.prisma',
  }),
});
```

`prisma/users.prisma`:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

model User {
  id    Int    @id
  posts Post[]
}
```

`prisma/posts.prisma`:

```prisma
// use prisma-8

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id])
}
```

`contract emit` and the language server agree on which files make up the contract:

- **Membership.** A file is part of the contract when it matches the config's glob and carries `// use prisma-8`. A matching file without the line is not part of it, and nothing reports it. When the glob matches no file, `contract emit` fails with `PSL_NO_SCHEMA_FILES_MATCHED`; when it matches files but none has the line, it fails with `PSL_NO_OPTED_IN_SCHEMA_FILES`, which names them.
- **The glob is a standing rule.** Every load expands it again and sorts the result. A new file that matches joins the contract on the next emit, or the language server's next refresh, without a change to the config.
- **One entry shape.** The `contract` option takes one path, which may be a glob; the contract source holds it as a one-element `inputs` array, and every entry goes through the same expansion. A path with no wildcard is a glob that matches one file. A directory is not expanded for you: write `./prisma/**/*.prisma`.
- **One interpretation.** The interpreter takes every member document at once (`documents`, not one `document`) and builds one symbol table. A relation can name a model in another file.
- **The default output** is beside the PSL files: the directory before the first wildcard, so `./prisma/**/*.prisma` writes `./prisma/contract.json`. A path with no wildcard writes beside that file.
- **`contract format`** formats every file the glob matches. It does not apply the membership test, so it formats a matching file without the line too.
- **The language server reads every member,** open or not. Open editor text wins; an unopened member is read from disk. The server reports diagnostics for closed members too: by push, or by pull with related documents for clients that support it. The [language server README](../../../packages/1-framework/3-tooling/language-server/README.md) has the protocol details and the caching rules.
- **The target context is a required input.** The interpreter's input type requires the target context, which the typed config always supplies, so there is no diagnostic to report against some file.

## Why

PSL resolves names across the whole contract: a relation, an enum used as a type and a value object all name things that may live in another file. So a change in one file can make another file wrong, and both commands that read PSL must read the same set of files.

**Both surfaces apply the same membership test.** With a glob, a surface that skipped the test would build a contract from a file the other ignores, and nothing would say so. The line is how a file says it belongs to Prisma 8, so a file without it is "not mine", not an error. That follows the rule of preferring explicit opt-in over diagnostics for usage we do not support.

**Expanding the glob at every load** keeps the language server right as files are added and removed, and keeps config loading synchronous. Sorting makes emission the same on every machine, whatever order the filesystem lists files in.

**Reading unopened files** is necessary because of the cross-file names. An editor that shows errors only for open files, as tsserver and clangd do, would hide most of the errors a change causes in PSL. Servers for whole-project languages, such as gopls, report on closed files too. File watching by the client is the protocol's way to learn of changes on disk, but several editors do not provide it reliably, so a member not covered by a watcher is checked for a changed modification time and size before its cached text is used. A contract source is tens of files, so reading synchronously keeps each validation pass atomic without the snapshot machinery large language servers need.

**Requiring the target context** removes the only reason the interpreter would need one "first" document to report against.

## Consequences

- Every Prisma 8 contract source in this repository's examples and fixtures carries `// use prisma-8`. A file without it is not read by `contract emit`.
- A user who keeps a file beside the contract source that is not PSL for Prisma 8 (for example a Prisma 7 schema file during an upgrade) leaves the line out, and `contract emit` and the language server ignore it. `contract format` still formats it, so such a file is kept outside the glob if it must not be reformatted.
- The Prisma 7 contract source keeps its own loader: it accepts a directory and expands it to `*.prisma`, as Prisma 7 did.
- A user error that belongs to no single file, such as a missing `capabilities` block, is reported at the start of the first member in sorted path order ([ADR 335](<./ADR 335 - A contract lists the capabilities it requires.md>)).

## Alternatives considered

- **Expand the glob once, when the config loads, into a fixed list.** A new file would need a config change, the language server could not use the glob as its watch pattern, and config loading would have to read the filesystem.
- **A directory as an entry, as Prisma 7 and the Prisma 7 contract source accept.** It adds a third entry shape that can be told apart only by probing the filesystem. Writing the glob states the recursion and the extension.
- **`contract emit` reading every file the config names, without the opt-in test.** Emit and the editor would disagree on the contract.
- **Membership by the config alone, without the opt-in line.** Simpler, since the language server already requires a config. The line is kept because it lets a Prisma 8 file and another `.prisma` file sit under one glob; a project layout where that never happens would be the reason to reopen it.
- **Report a file that matches but lacks the line.** That makes every file carry ceremony and turns "not mine" into an error.
- **Report a missing target context against the first file in sorted order, or against the config file.** The first blames an innocent user file for a fault the user cannot cause. The config file is where config-load failures already go, and would be the place if the fault ever became reachable by users.
- **Diagnostics only for open files.** Wrong for a language whose errors are mostly across files.
- **A watcher inside the server, as rust-analyzer has.** Watcher lifecycles and platform quirks are not worth it while the client's watcher plus the modification-time check is correct.
- **Pull diagnostics as the only delivery.** Client support outside VS Code is uneven, so pull is served only to clients that declare related-document support, and push serves the rest.
- **Derive the default output from the first matching file.** The output path would then depend on which files exist.
