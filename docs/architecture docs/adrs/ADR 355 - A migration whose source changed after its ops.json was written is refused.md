# ADR 355 — A migration whose source changed after its ops.json was written is refused

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** Migration System
**Amends:** [ADR 192](ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md), whose check for an out-of-date `ops.json` imported `migration.ts`; [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md), with one file its rules for readers do not cover

## At a glance

`prisma migration plan` writes a folder with `migration.ts`, which people edit, and `ops.json`, which is what `prisma db migrate` runs. Running the file (`node <folder>/migration.ts`) writes `ops.json` again. Beside it, Prisma now writes the text of the `migration.ts` it came from:

```json
// migrations/app/20261224T0830_display_name/ops.source.json
{ "formatVersion": 1, "migrationHash": "093a…", "migrationTs": "#!/usr/bin/env -S node\nimport …" }
```

A developer adds a step to `migration.ts` that copies `name` into the new column `displayName`, and forgets to run the file. The two texts differ, so the deploy stops before any of the project's migrations runs:

```text
✘ [MIGRATION.OPS_OUT_OF_DATE] migration.ts has changed since ops.json was written from it
  why: db migrate runs migrations/app/20261224T0830_display_name/ops.json, so a change to the operations in migration.ts would not run.
→ If a deployed database already has this migration, stop: that database would never get the change, so it may belong in a new migration. The prisma-8 skill's section "ops.json is out of date" says how to decide
→ Otherwise write ops.json again: node migrations/app/20261224T0830_display_name/migration.ts
→ Commit the folder, then deploy again or run: prisma db migrate
```

## Decision

1. **Whoever writes `ops.json` writes `ops.source.json` after it.** `migration plan`, `migration new` and running `migration.ts` do. The file holds the text of `migration.ts` and the hash of the migration written with it. `migration.ts` reads its own text when its `MigrationCLI.run` is called, so an edit saved after that is noticed the next time. The text of another file, such as a compiled `migration.js`, can't be compared with `migration.ts`, so running one deletes `ops.source.json`.
2. **`db migrate` refuses a migration it would apply whose `migration.ts` no longer matches that text.** Its dry run and the control API's `migrate` do the same. A migration that the run would not apply is not looked at. One that the database applied before a rollback, and would apply again, is.
3. **`migration check` reports every such migration,** applied or not, as `MIGRATION.CHECK_OPS_OUT_OF_DATE`. It also reports a damaged `ops.source.json`, as `MIGRATION.CHECK_OPS_SOURCE_UNREADABLE`.
4. **The files are compared as text and syntax, and neither is run.**
5. **Prisma refuses only when it is certain that the program in `migration.ts` changed.** Whatever it cannot compare passes.

## Why

Without the check, the earlier `ops.json` runs and every command reports success. In the example, `displayName` stays empty. When a later migration drops `name`, with the consent of somebody who believes the values were copied, the names are gone, and nothing has said a word.

It is a refusal, not a warning, because the two mistakes do not cost the same. After a false alarm somebody runs one command and commits. A conversion that did not run cannot be repaired once the old column is dropped, and nobody reads a warning in the log of a deploy that succeeded.

**Why it refuses at once.** The [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#what-may-still-change) says that, where we can, one release warns before a later one refuses something that was accepted by mistake. Here a release that only warned would go on losing data for good. And no migration can be refused that only earlier releases have written: it has no `ops.source.json`. Only a migration that was planned or run with a release that has this check, and then edited, can be.

ADR 192 already asked for this check, by importing `migration.ts`, reading its operations and comparing them with `ops.json`. That runs project code when a database is migrated, which gives up the four properties the same record exists to protect: the same result everywhere, operations a reviewer can read, no project code against a production database, and no TypeScript toolchain at deploy time. It would also raise false alarms, for a migration whose operations hold a generated id or a timestamp, and whenever a newer release writes a step differently. So the check stays and its method is replaced.

## What counts as a change

If the two texts are equal, the migration passes and no parser is loaded. That is the normal deploy.

Otherwise both are parsed, by the same parser in the same process, and their syntax trees are compared. These differences do not count: white space, line ends, comments, the style of quotes, redundant parentheses and semicolons, how a number is spelled, and the order and grouping of imports. Everything else does. The text of strings and templates counts exactly, because the SQL is there; a CRLF inside a template counts as LF, as in JavaScript. Imports that bind no name (`import './a'`) keep their order, because it decides what runs first. A current `migration.ts` that does not parse was edited, so it is refused.

The parser is prettier's TypeScript parser. The migration tooling already formats each planned `migration.ts` with prettier, so it is a dependency already. The published package pins its exact version, because a newer one could report a tree field that differs between two spellings of the same program, and so cause false alarms without a release of ours.

**A refactoring has to be run once.** Prisma cannot tell an extracted helper from a changed operation without running the file. Running it writes the same operations and keeps the migration's hash ([ADR 199](ADR%20199%20-%20Storage-only%20migration%20identity.md)), so only `ops.source.json` changes. The source is not part of the hash.

## When it passes

A false alarm stops a healthy deploy. So a migration passes when:

- it has no `migration.ts`, as an extension's migrations in an application have none;
- it has no `ops.source.json`, as every migration written before this check;
- `ops.source.json` is damaged, has a higher format version, or holds a text that does not parse;
- the `migrationHash` in it is not the one in `migration.json`. Something else wrote `ops.json` since, such as an earlier release, and the text says nothing about it.

**`migration check` reports a damaged `ops.source.json`:** one that cannot be opened, is not JSON, such as after a merge conflict, or lacks a field that version 1 needs. No deploy stops there, and until somebody repairs the file an edit would go unnoticed. It stays silent in the other cases above. A missing file can be on purpose, and a text that does not parse can be syntax that this release does not know yet, about which the reader could do nothing. It is also silent inside an installed package, whose files the reader cannot change.

**Deleting `ops.source.json` is supported** for one case: the earlier `migration.ts` can't go back, for example because an upgrade removed something it imports, and running the current one would change the operations. A user who knows that `ops.json` holds the right operations then deletes `ops.source.json` and commits that. In any other case the edit would silently not run. The error does not mention it, because there it would become the habit that brings the silent loss back.

## An exception to the rules for stored files

ADR 331 says that a reader refuses a stored file with a higher `formatVersion` or a field the format does not define. For `ops.source.json` a reader treats a higher version as an absent file and ignores an unknown field, comparing the texts all the same, so that a field added later does not switch the check off for earlier releases.

ADR 331's rule protects against acting on an instruction that is only partly understood. Nothing acts on `ops.source.json`. ADR 331 also rejected letting each addition say whether an earlier reader may ignore it, because somebody would have to judge that every time. This exception does not rest on such a judgement but on a test: **a stored file is exempt only if a reader that ignores it runs exactly the same operations.** `ops.source.json` passes it. `migration.json`, a ref and a contract do not.

## Consequences

- Each migration folder holds a second copy of a small file, committed with the rest. It is a string inside JSON, so formatters, linters and the TypeScript compiler leave it alone.
- `db migrate` answers a safety question that nobody asked it by name, where the migration design keeps safety checks in commands of their own. That principle is aimed at commands that do several jobs. This check changes nothing and only refuses, as `db migrate` already does for a wrong hash and for unfilled placeholders.
- The exact version of prettier has a cost. A user gets a fix in prettier, a security fix included, only with a release of ours or an override, and a project that uses another version installs a second copy. A false alarm in a healthy deploy costs more.
- An upgrade script that rewrites `migration.ts` without changing its operations makes the same rewrite in `ops.source.json`, or every migration it touched is refused. `node <migration dir>/migration.ts --dry-run` prints the same operations before and after such a rewrite, apart from a generated id or a timestamp, which is new on every run. A script that changes the operations leaves `ops.source.json` alone, because rewriting both texts would hide the change, which then never runs.
- When a deployed database has passed the migration, writing `ops.json` again can give the migration a hash that no such database knows. So the error's first step is a condition, and the Prisma skill says how to decide.
- When the migration's folder is inside an installed package, nobody can fix it there. The advice is then to install a version of the package whose `ops.json` is up to date, or to report it to the package's author. A workspace package, which is only linked into `node_modules`, gets the normal advice.

### What it does not see

- An edit to a file that `migration.ts` imports, such as a helper of the project's own.
- An edit to a migration that has no `ops.source.json`, until its `migration.ts` is run once.
- An edit saved while Node is still loading `migration.ts` and its imports, before `MigrationCLI.run` is called. `ops.json` then comes from the earlier text and `ops.source.json` holds the later one. Node does not give a program the text it loaded, and a file's modification time does not prove which text that was.
- Two edits to imports that can change whether or when another module runs: another order of imports that bind a name, and `import { type T }` in place of `import type { T }`, for which Node runs the module. They do not count, because sorting or regrouping the imports would otherwise get the migration refused.
- An out-of-date migration in an extension author's own repository. Its folders are directly under `migrations/`, where `migration check` does not look. An application that installs the extension gets no `migration.ts`, so nothing is compared there either.

One false alarm is known: somebody edits the file without changing its operations, and runs it with an earlier release, which writes no `ops.source.json`. The hash stays, so the earlier text is compared. One run with the newer release clears it.

## Alternatives considered

**Import `migration.ts` and compare the operations.** ADR 192's method. It sees edits to helpers too, but runs project code at deploy time and raises the false alarms described under Why.

**Compare the two texts as they are, or with line ends normalised.** It needs no parser and no exact version of prettier. But a formatter in an editor or a commit hook can rewrite a freshly planned `migration.ts` that nobody has edited, so ordinary projects would be refused. A refactoring, which also has to be run once, is at least an edit somebody made.

**Store a hash of the source.** A hash would have to be computed the same way by every Prisma 8 release, so it would need a scanner of our own, frozen for good. A hash that leaves out formatting has to know the language: with simpler rules, ordinary formatter output changed the hash and some real edits did not. With the text stored, a false alarm found later is fixed by a release, also for the files that already exist.

**A field in `migration.json`.** A new field means a new format version, which earlier releases refuse. Every migration would need it, so after one person upgrades, every teammate, CI job and deploy on an earlier release would stop at the next migration.

**Compare modification times.** Git does not keep them.

**A warning.** See Why.

## References

- [ADR 192 — ops.json is the migration contract](ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)
- [ADR 196 — In-process emit for class-flow targets](ADR%20196%20-%20In-process%20emit%20for%20class-flow%20targets.md)
- [ADR 199 — Storage-only migration identity](ADR%20199%20-%20Storage-only%20migration%20identity.md)
- [ADR 331 — Stored files carry a format version, and a reader refuses one it does not know](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)
