---
changes:
  - id: polymorphic-shapes-refused-at-emit
    summary: |
      `prisma contract emit` now refuses polymorphic SQL schemas it used to accept and could not honour: a variant field that restates a base field differently (`PSL_VARIANT_FIELD_DIFFERS_FROM_BASE`), or that a variant with `@@map` restates exactly but uses in a constraint, index or relation (`PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD`), or that a variant sharing its base's table stores in the column of a base field, or a variant with `@@map` stores in the column of the base's key under another name (`PSL_DUPLICATE_STORED_NAME`); one column that two variants sharing the base's table give different types (`PSL_VARIANT_COLUMN_TYPE_CONFLICT`); a variant with its own table whose base has no primary key (`PSL_VARIANT_TABLE_NEEDS_BASE_KEY`); and `@default(autoincrement())` on a field of a variant that shares its base's table (`PSL_VARIANT_SHARED_AUTOINCREMENT`). A field restated exactly as the base declares it is accepted, and the contract now lists it once, on the base.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\('
  - id: sql-model-refuses-polymorphism-keys
    summary: |
      The SQL TypeScript contract builder's `model()` throws `CONTRACT.VALIDATION_FAILED` when it is given `discriminator`, `variants` or `base`. It never supported them: it ignored them and gave each variant a table of its own. Declare polymorphism in a PSL schema.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?=[\s\S]*\bmodel\s*\()[\s\S]*\b(?:discriminator|variants|base)\s*:'
---

## `polymorphic-shapes-refused-at-emit`

Run `prisma contract emit`. For each diagnostic it reports, change the schema as follows; the diagnostic points at the field or attribute.

- **`PSL_VARIANT_FIELD_DIFFERS_FROM_BASE`.** A variant model (one with `@@base`) declares a field its base model already has, with another type, optionality, list shape, `@map` or default, or a relation field its base has. Remove the field from the variant; it inherits the base's. If the variant needs a different value, give its field another name. For a variant with `@@map`, removing the field means its table no longer has a column for it; see below.
- **`PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD`.** A variant with `@@map` restates a field exactly, so it inherits it and its table has no column for it, but its `@id`, `@unique`, `@@unique`, `@@index` or a relation uses that field. Declare the constraint, index or relation on the base model, or use a field of the variant's own. Then remove the restated field, as below.
- **`PSL_DUPLICATE_STORED_NAME`.** A field of a variant without `@@map` is stored, through `@map`, in the column of a base field. Give the variant's field its own column with `@map`, or remove it and use the base field. Or a field of a variant with `@@map` is stored in the column of the base's key under another name, as in `key Int @id @map("id")` where the base has `id Int @id`. Remove the field, and in your code use the base's key field, which the variant inherits: `id` instead of `key`. The variant's table keeps the column. Its earlier contract had no foreign key to the base's table, and no primary key if the field had no `@id`, so the next `migration plan` or `db update` adds them. The database refuses that while the variant's table holds a row whose key is not in the base's table, or, for the primary key, is null or repeated; correct or delete those rows first.
- **`PSL_VARIANT_COLUMN_TYPE_CONFLICT`.** Two variants without `@@map` store fields of different types in one column. Give one of the fields its own column with `@map`, or give both the same type. A column the database already has keeps the type of one of them; check its values before you change which field reads them. When a field moves to a column of its own, the next plan on PostgreSQL asks before it clears the old column in that variant's rows, naming the field, such as `--delete Chore.note`; `variant-shared-column-field-cleared` in this guide says how to answer, or how to keep the values.
- **`PSL_VARIANT_TABLE_NEEDS_BASE_KEY`.** A variant with `@@map` has a base model without `@id` or `@@id`. Give the base model a primary key, or remove `@@map` from the variant so it shares the base's table. The table the variant had has no link to the base's rows, so write a migration for its data before you change this.
- **`PSL_VARIANT_SHARED_AUTOINCREMENT`.** A field of a variant without `@@map` uses `@default(autoincrement())`. Such a contract could not be applied to a database. Move the field to the base model, or give the variant its own table with `@@map`.

Emit again until no diagnostic is left, then plan the migration with `migration plan` or `db update` as usual. The migration snapshots your earlier migrations wrote may still record one of these shapes: they are history, and the migration tools read them as they are, so planning from them works. Only the application's own `contract.json` must pass these checks, when the application loads it.

A field a variant restated exactly as the base declares it needs no change in the schema: the contract and `contract.d.ts` now list it once, on the base. For a variant with `@@map`, though, an earlier release gave such a field a column of its own in the variant's table, and wrote the variant's values there. This release reads the field from the base's table, so the next `migration plan` or `db update` asks before it drops that column, naming the field, such as `--delete Feature.title`. The same happens when you remove a differing field from a variant with `@@map`. If your application relies on the values in the variant's column, copy them into the base's column in the same migration that drops it: run `migration plan --delete Feature.title`, then in the `migration.ts` it writes, add a `rawSql` step before the drop that updates the base's table from the variant's table, joining them on the base's key, and run the file to emit it again. A separate migration for the copy does not work: its end snapshot is the new contract, which has no column for the field, so no later plan would drop the column. `db update` cannot add the copy; use `migration plan` for this change.

## `sql-model-refuses-polymorphism-keys`

Find each `model()` call of the SQL TypeScript contract builder (imported from the `contract-builder` entry of `@prisma/orm-postgres` or another SQL database package) that passes `discriminator`, `variants` or `base`. Those keys never had an effect. Remove them, and if the models should be polymorphic, declare them in a PSL schema with `@@discriminator` and `@@base`.
