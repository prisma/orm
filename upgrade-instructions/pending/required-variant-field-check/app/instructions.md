---
changes:
  - id: required-variant-field-check
    summary: |
      On PostgreSQL, a required field of a variant that shares its base model's table (a model with `@@base(...)` and no `@@map`) is now enforced by a check on the base table, such as `"type" NOT IN ('bug') OR "severity" IS NOT NULL`. The contract's storage hash changes, so the next `prisma db update` or `prisma migration plan` adds the check. Earlier releases stored such a field in a nullable column with nothing enforcing it, so rows of the variant may hold NULL in it; the apply then stops, names the field and gives the `--backfill` route.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
---

## `required-variant-field-check`

Apply this only to a PostgreSQL project whose schema has a variant without `@@map` (it shares its base model's table) with a required field, such as:

```prisma
model Bug {
  severity String
  @@base(Task, "bug")
}
```

1. Run `prisma contract emit`. The contract gains a check per such column, named `<table>_<column>_required_<hash>`, and its storage hash changes.
2. Before applying it, find the rows the check would refuse. For each such field, with the base table, the discriminator column, the variant's value and the field's column filled in:

   ```sql
   SELECT * FROM "task" WHERE "type" = 'bug' AND "severity" IS NULL;
   ```

   Rows of other variants that map the same column as optional are not checked and may keep NULL.
3. Give each such row a value: set it with SQL, or plan the change with `prisma migration plan --backfill Bug.severity` and fill the backfill steps in the `migration.ts` it writes, limited to the variant's rows (`type = 'bug'`).
4. Apply as usual: `prisma db migrate` for a project with migrations, `prisma db update` for one without. When rows still lack a value, the command stops before changing anything, counts the rows of that variant and names `--backfill` with the field.
