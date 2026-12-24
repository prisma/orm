---
changes:
  - id: ops-source-json
    summary: |
      `migration plan`, `migration new` and running a `migration.ts` write one more file into the migration's folder, `ops.source.json`. Commit it. `db migrate` refuses a migration it would apply when its `migration.ts` was edited and not run again (`MIGRATION.OPS_OUT_OF_DATE`), and `migration check` reports it.
    detection:
      glob: "**/migrations/**/migration.ts"
---

## `ops-source-json`

Nothing has to change in the migrations you have. They have no `ops.source.json`, so they are applied as before.

A migration that you plan or run from now on has the file, which holds the `migration.ts` that `ops.json` was written from. Commit it with the rest of the folder. If `.gitignore`, a pre-commit hook or a CI script lists the files of a migration folder by name, add it there.

A script of your own that rewrites `migration.ts` files, such as a codemod, makes the same rewrite in the `migrationTs` text of the `ops.source.json` beside it, or runs the `migration.ts` afterwards.
