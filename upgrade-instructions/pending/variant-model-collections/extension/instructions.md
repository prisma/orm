---
changes:
  - id: variant-model-collection-is-its-base-narrowed
    summary: |
      In the SQL ORM client, the collection of a variant model (declared with `@@base`), such as `db.orm.public.Bug`, is now `db.orm.public.Task.variant('bug')`. It reads and writes only rows of the variant, with the base model's fields and its own. Relations to a variant change the same way. This affects the tests and examples of an extension that use a polymorphic model.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: include-of-a-variant-names-its-base
    summary: |
      In the SQL ORM client's collection state, an include of a relation whose target is a variant model names the base model: `IncludeExpr.relatedModelName`, `relatedNamespaceId` and `relatedTableName` are the base's, and `nested.variantValue` is the variant's discriminator value. When the relation joins on a field of the variant's own table, the new `targetVariantValue` says that `targetColumns` are on that table.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\brelated(?:ModelName|NamespaceId|TableName)\b'
---

## `variant-model-collection-is-its-base-narrowed`

For each variant model in the schema of a test or an example, find the code that uses its collection, and every relation whose type is a variant.

- A variant without its own `@@map`: its collection used to cover every row of the shared table, and now covers only the variant's. Where the code means every row, use the base model's collection.
- A variant with its own `@@map`: its rows now have the base model's fields too, a create takes the base model's required fields and writes both tables, and a delete removes both rows.
- On MySQL and MariaDB, a create or an upsert of a variant with its own `@@map` throws `ORM.CAPABILITY_MISSING`, because Prisma does not get inserted rows back from an `INSERT` there (no `db.returning`). That includes a nested create. For a create, insert both rows with the SQL query builder in one `db.transaction(...)`; for an upsert, look for the row first, and update it when it is there. `create-needs-variant` in this upgrade describes both.
- An `include` of a relation to a variant returns the variant's full row, and a nested create on it takes the base model's required fields.
- After `.variant('bug')`, `ORM` errors name the variant (`Bug`) in the message and in `meta.model`, where they named the base model. A call on `db.orm.public.Bug` already gave `Bug`. `ORM.VARIANT_KEY_CONFLICT` and `ORM.FIELD_REQUIRED` still give the base model in `meta.model`, with the variant's discriminator value in `meta.variant`.
- `Collection<Contract, 'Bug'>` becomes `VariantCollection<Contract, 'Bug', 'public'>`.

## `include-of-a-variant-names-its-base`

In every file matched by `detection`, find code that reads the `includes` of a collection's `state`.

An include of a relation to a variant used to name the variant model and its table. It now has the shape of an include refined with `variant(...)`: the base model's name, namespace and table, with the variant's discriminator value in `include.nested.variantValue`.

- Where the code reads `selectedFields`, a column of a variant's own table is named with that table's alias and two underscores, such as `features__priority`. A column of the base table keeps its own name.
- Where the code needs the variant model, look it up in the contract: `variants[include.nested.variantValue]` of the base model.
- Where the code builds the join from `include.targetColumns`, read them from the table of the variant `include.targetVariantValue` in `include.nested.tables.variants` when that value is set, and from `include.nested.tables.root` when it is not.
