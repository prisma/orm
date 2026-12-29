---
changes:
  - id: ops-source-json
    summary: |
      Running a `migration.ts` writes one more file into the migration's folder, `ops.source.json`, which holds the `migration.ts` that `ops.json` was written from. Commit it. A script that rewrites `migration.ts` files without changing their operations has to rewrite that text too.
    detection:
      glob: "**/migrations/**/migration.ts"
---

## `ops-source-json`

Nothing has to change in the migrations you have published, or in the descriptor that imports their `migration.json` and `ops.json`. An edit to an unpublished migration that was never run is still not noticed, so run `node <migration dir>/migration.ts` for each of those and commit the folder.

A migration that you plan or run from now on gets an `ops.source.json`. Commit it with the rest of the folder. If `.gitignore`, a pre-commit hook or a CI script lists the files of a migration folder by name, add it there. Applications that install the extension don't need it. The line `migrations/**/ops.source.json linguist-generated` in `.gitattributes` keeps GitHub from showing the file's one long line in every pull request.

A script that rewrites `migration.ts` files, such as a codemod you ship to applications, makes the same rewrite in the `migrationTs` text of the `ops.source.json` beside it, when there is one. Without that, the application's `prisma db migrate` and `prisma migration check` treat the migration as edited and not run (`MIGRATION.OPS_OUT_OF_DATE`, `MIGRATION.CHECK_OPS_OUT_OF_DATE`).

Rewrite that text only when the rewrite leaves the operations as they are. Otherwise the new operations would silently not run. For such a rewrite, leave `ops.source.json` alone, have the script name the migrations it rewrote, and tell the user to follow *Workflow — `ops.json` is out of date* in `references/deployed-migrations.md` of the Prisma 8 skill for each. Nothing reports a migration that has no `ops.source.json`.

`prisma migration check` doesn't look at migration folders directly under `migrations/`, where an extension keeps its own. So it doesn't tell you when you edited one of those and didn't run it. After every edit to a migration that you have not published, run `node <migration dir>/migration.ts` before you publish it. Don't change the operations of a published one: databases that have passed it never get the change, so put it in a new migration.
