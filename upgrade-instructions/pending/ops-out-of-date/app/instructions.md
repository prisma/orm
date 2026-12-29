---
changes:
  - id: ops-source-json
    summary: |
      `migration plan`, `migration new` and running a `migration.ts` write one more file into the migration's folder, `ops.source.json`. Commit it. `db migrate` refuses a migration it would apply when its `migration.ts` was edited and not run again (`MIGRATION.OPS_OUT_OF_DATE`), and `migration check` reports it.
    detection:
      glob: "**/migrations/**/migration.ts"
---

## `ops-source-json`

The migrations you have carry no `ops.source.json`, so they are applied as before, and an edit to one that was never run is still not noticed. For each migration that no database has passed yet, run `node <migration dir>/migration.ts` and commit the folder. Leave the others as they are.

A migration that you plan or run from now on has the file, which holds the `migration.ts` that `ops.json` was written from. Commit it with the rest of the folder. If `.gitignore`, a pre-commit hook or a CI script lists the files of a migration folder by name, add it there. The line `migrations/**/ops.source.json linguist-generated` in `.gitattributes` keeps GitHub from showing the file's one long line in every pull request.

A script of your own that rewrites `migration.ts` files, such as a codemod, makes the same rewrite in the `migrationTs` text of the `ops.source.json` beside it, when there is one, but only when the rewrite leaves the operations as they are. Otherwise the new operations would silently not run. For a rewrite that changes them, leave `ops.source.json` alone, and follow *Workflow — `ops.json` is out of date* in `references/deployed-migrations.md` of the Prisma 8 skill for each migration: run its `migration.ts` if no deployed database has passed it, and decide first if one may have.
