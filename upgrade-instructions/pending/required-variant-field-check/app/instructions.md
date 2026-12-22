---
changes:
  - id: required-variant-field-check
    summary: |
      On PostgreSQL, a required field of a variant that shares its base model's table (a model with `@@base(...)` and no `@@map`) is now enforced, when Prisma manages the base table (its control policy is `managed`, the default), by a check on the base table, such as `"type" NOT IN ('bug') OR "severity" IS NOT NULL`. The contract's storage hash changes, so the next `prisma db update` or `prisma migration plan` adds the check. Earlier releases stored such a field in a nullable column with nothing enforcing it, so rows of the variant may hold NULL in it; applying the check then stops before changing anything, names the field and gives the `--backfill` route.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: required-check-name-reserved
    summary: |
      A check name ending in `_required` that has the shape `<table>_<column>_required` is now reserved for the check above, on every SQL database. `prisma contract emit` refuses an `@@check` (or `check()`) whose `name:` has that shape with `CONTRACT.CHECK_NAME_RESERVED`. Rename it.
    detection:
      glob: "**/*.{prisma,ts,mts}"
      matches:
        - '(?:@@check|\bcheck)\s*\([\s\S]{0,400}?name:\s*["''][^"'']*_required["'']'
---

## `required-variant-field-check`

Apply this only to a PostgreSQL project whose schema has a variant without `@@map` (it shares its base model's table) with a required field, and whose base model's table Prisma manages (its control policy is `managed`: the default, unless `@@control(...)` or the project's default control policy sets another), such as:

```prisma
model Bug {
  severity String
  @@base(Task, "bug")
}
```

1. Run `prisma contract emit`. The contract gains a check per such column, named `<table>_<column>_required_<hash>`, and its storage hash changes.
2. Find the rows the check would refuse. For each such field, with the base table, the discriminator column, the variant's value and the field's column filled in:

   ```sql
   SELECT * FROM "task" WHERE "type" = 'bug' AND "severity" IS NULL;
   ```

   Rows of other variants that map the same column as optional are not checked and keep their NULLs.
3. If there are none, apply as usual (`prisma db migrate` with migrations, `prisma db update` without) and stop here.
4. Otherwise give those rows a value, one of two ways:
   - **With SQL**, limited to the variant's rows: `UPDATE "task" SET "severity" = 'low' WHERE "type" = 'bug' AND "severity" IS NULL;`. Updating without the `"type"` condition would also fill the rows of other variants. Then apply as usual.
   - **With a migration**: when the apply failed, follow its advice in full. For a failed `db migrate`, that means copying any code you wrote in the failed migration's `migration.ts`, deleting that migration's directory (it was not applied), running the `prisma migration plan` command the advice prints, and adding the copied code to the migration it writes. The printed command names the backfill (`--backfill Bug.severity`) and, for a project that uses `db update`, the `--from` the plan starts at. Without a failed apply, run `prisma migration plan --backfill Bug.severity` in a project whose migrations end at the contract the database is at. Its `migration.ts` has a `this.fillVariantColumn({ ..., variants: { discriminatorColumn: 'type', values: ['bug'] }, value: placeholder('Bug.severity:value') })` call, which already limits the fill to the variant's rows. Replace `placeholder('Bug.severity:value')` with the value, run the `node` command `migration plan` printed for it, from the directory you ran `migration plan` in (it keeps any `--config` you gave), to rewrite its `ops.json`, then apply it with `prisma db migrate`. A project that uses `db update` applies this migration with `db migrate` too.

## `required-check-name-reserved`

For every file matched by `detection`, find an `@@check` or `check()` whose `name:` is `<table>_<column>_required` for a column of that model's table. Give it another name that does not end in `_required`, such as `<table>_<column>_present`, and run `prisma contract emit`. The rename changes the check's name, so the next `db update` or `migration plan` renames or replaces it in the database.
