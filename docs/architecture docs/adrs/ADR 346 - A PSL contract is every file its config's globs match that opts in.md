# ADR 346 — A PSL contract is every file its config's globs match that opts in

## Decision

A PSL contract can be split across files. The config names them with globs, and each file opts in with its first line:

```ts
// prisma.config.ts
export default defineConfig({
  contract: './prisma/**/*.prisma',
});
```

```prisma
// prisma/users.prisma
// use prisma-8

model User {
  id    Int    @id
  posts Post[]
}
```

```prisma
// prisma/posts.prisma
// use prisma-8

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id])
}
```

`contract emit` and the language server agree on which files make up the contract:

- **Membership.** A file is part of the contract when it matches one of the config's globs and carries `// use prisma-8`. A matching file without the line is not part of it, and nothing reports it; when no matching file has the line, `contract emit` fails with `PSL_NO_OPTED_IN_SCHEMA_FILES`.
- **The globs are a standing rule.** Every load expands them again and sorts the result. A new file that matches joins the contract on the next emit, or the language server's next refresh, without a change to the config.
- **One entry shape.** The source's `inputs` is an array of globs. A path with no wildcard is a glob that matches one file; `contract: '<string>'` is a one-element array. A directory is not expanded for you: write `./prisma/**/*.prisma`.
- **One interpretation.** The interpreter takes every member document at once (`documents`, not one `document`) and builds one symbol table. A relation can name a model in another file.
- **The default output** is beside the schema: the directory before the first wildcard, so `./prisma/**/*.prisma` writes `./prisma/contract.json`. A path with no wildcard keeps its old default.
- **`orm format`** formats every member.
- **The language server reads every member,** open or not. Open editor text wins; an unopened member is read from disk. The server reports diagnostics for closed members too: by push, or by pull with related documents for clients that support it. The [language server README](../../../packages/1-framework/3-tooling/language-server/README.md) has the protocol details and the caching rules.

## Why

PSL resolves names across the whole contract: a relation, an enum used as a type and a value object all name things that may live in another file. So a change in one file can make another file wrong, and both commands that read PSL must read the same set of files.

**Both surfaces apply the same membership test.** Before this decision only the language server checked the opt-in line, and `contract emit` read whatever the config named. With globs that difference becomes silent: emit would build a contract from a file the editor ignores. The line is how a file says it belongs to Prisma 8, so a file without it is "not mine", not an error. That follows the rule of preferring explicit opt-in over diagnostics for usage we do not support.

**Expanding the globs at every load** keeps the language server right as files are added and removed, and keeps config loading synchronous. Sorting makes emission the same on every machine, whatever order the filesystem lists files in.

**Reading unopened files** is necessary because of the cross-file names. An editor that shows errors only for open files, as tsserver and clangd do, would hide most of the errors a change causes in PSL. Servers for whole-project languages, such as gopls, report on closed files too. File watching by the client is the protocol's way to learn of changes on disk, but several editors do not provide it reliably, so a member not covered by a watcher is checked for a changed modification time and size before its cached text is used. Schemas are tens of files, so reading synchronously keeps each validation pass atomic without the snapshot machinery large language servers need.

**The two "context required" checks became assertions.** They were the only reason the interpreter took a single document, as the place to report them. A config cannot reach interpretation without a target, because the typed surface requires one, so the state is an internal fault, and asserting it removes any need to pick one "first" file.

## Consequences

- Every schema in this repository's examples and fixtures carries `// use prisma-8`. A schema that lacked it stopped being read by `contract emit` when this decision shipped; the release notes said so.
- A user who keeps a file beside the schema that is not PSL for Prisma 8 (for example a Prisma 7 schema during an upgrade) leaves the line out, and both surfaces ignore it.
- The Prisma 7 contract source keeps its own loader: it accepts a directory and expands it to `*.prisma`, as Prisma 7 did.

## Alternatives considered

- **Expand the globs once, when the config loads, into a fixed list.** A new file would need a config change, the language server could not use the globs as its watch pattern, and config loading would have to read the filesystem.
- **A directory as an entry, as Prisma 7 and the Prisma 7 contract source accept.** It adds a third entry shape that can be told apart only by probing the filesystem. Writing the glob states the recursion and the extension.
- **Membership by the config alone, without the opt-in line.** Simpler, and the language server already requires a config. Kept open for later; the line stays for now, as the explicit opt-in.
- **Report a file that matches but lacks the line.** That makes every file carry ceremony and turns "not mine" into an error.
- **Report project-wide problems against the first file in sorted order, or against the config file.** The first is deterministic but blames an innocent user file for an internal fault. The config file is where config-load failures already go, and would be the fallback if the state ever became reachable by users.
- **Diagnostics only for open files.** Wrong for a language whose errors are mostly across files.
- **A watcher inside the server, as rust-analyzer has.** Watcher lifecycles and platform quirks are not worth it while the client's watcher plus the modification-time check is correct.
- **Pull diagnostics as the only delivery.** Client support outside VS Code is uneven, so pull is served only to clients that declare related-document support, and push serves the rest.
- **Derive the default output from the first matching file.** The output path would then depend on which files exist.
