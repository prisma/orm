---
changes:
  - id: variant-storage-move-check
    summary: |
      On every SQL database, a plan that adds `@@map` to a variant that shares its base model's table, or removes it from a variant with a table of its own, now starts with a check that the base table holds no row of that variant. The plan does not move the variant's rows; earlier releases planned an empty table (or dropped the variant's table) and lost their values. `prisma migration plan` prints `MIGRATION.VARIANT_ROWS_NOT_MOVED` for it, and `prisma db migrate` or `prisma db update` stops at the check, before changing anything, while such rows exist. The plan no longer asks `--delete` about the columns or table only that variant used.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: variant-shared-column-field-cleared
    summary: |
      On PostgreSQL, when a variant's field is renamed or removed while another variant's field keeps the same column of the base table (`Bug.note` and `Chore.note` both stored in `note`), the plan now clears the column in that variant's rows and asks first, with `--delete Bug.note`. Earlier releases asked nothing and left the old values where nothing read them.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
---

## `variant-storage-move-check`

This changes only what the next plan does when a variant gains or loses a table of its own. Nothing in the code or the schema needs to change. When the schema adds `@@map` to a variant that shares its base model's table, or removes it from a variant that has one, and the database holds rows of that variant:

1. Plan the change with `prisma migration plan` (a project that uses `prisma db update` plans it the same way; its `db` ref is where the plan starts). The plan starts with an operation the planner writes, `requireNoVariantRows.<table>.<value>`, whose check is described as `Variant "<Variant>" moves ...`.
2. In the planned `migration.ts`, copy the variant's values into their new storage by the base table's key. The copy is a data change, so it goes in a data transform, as the Prisma 8 migrations guide says under "Data changes go in a data transform". On SQLite, write it as `dataTransform` with the copy as its SQL string. MySQL has no data transform yet, so there the copy is a `rawSql` step, with the user's choice of raw SQL recorded beside it. On PostgreSQL the SQL query builder cannot express the copy yet ([prisma/orm#30488](https://github.com/prisma/orm/issues/30488), [prisma/orm#30489](https://github.com/prisma/orm/issues/30489)), so stop and ask the user how to proceed; if they knowingly choose raw SQL, keep it in a `this.dataTransform` whose `check` finds the variant's rows not yet copied, and record that choice beside it. When the variant gains a table of its own and another variant still stores one of its columns in the base table, the copy on SQLite and MySQL also sets that column to NULL in the variant's rows; on PostgreSQL the planned migration already clears it, in a `clearVariantColumn` step that the copy must run before. Order the copy after the steps that create the new storage, and move the steps that drop the old columns or table, and any check added over the new columns, after it.
3. Delete the operation that holds the check (`requireNoVariantRows.<table>.<value>`), run `node` on `migration.ts` to write `ops.json` again, and apply it with `prisma db migrate`.

A database with no rows of the variant applies the plan as it is.

## `variant-shared-column-field-cleared`

When `prisma migration plan` or `prisma db update` asks about such a field (`CLI.CONSENT_REQUIRED` naming `Bug.note`), answer it:

- `--delete Bug.note` clears the old values from the bug rows, and leaves the other variant's values in the column.
- To keep the values under the new field, write the change as a hand-written migration instead, as the question's advice says: copy the bug rows' values from the shared column into the new field's column in that migration.
