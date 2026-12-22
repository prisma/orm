---
changes:
  - id: include-of-a-variant-names-its-base
    summary: |
      In the SQL ORM client's collection state, an include of a relation whose target is a variant model names the base model: `IncludeExpr.relatedModelName`, `relatedNamespaceId` and `relatedTableName` are the base's, and `nested.variantValue` is the variant's discriminator value. When the relation joins on a field of the variant's own table, the new `targetVariantValue` says that `targetColumns` are on that table.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\brelated(?:ModelName|NamespaceId|TableName)\b'
---

## `include-of-a-variant-names-its-base`

In every file matched by `detection`, find code that reads the `includes` of a collection's `state`.

An include of a relation to a variant used to name the variant model and its table. It now has the shape of an include refined with `variant(...)`: the base model's name, namespace and table, with the variant's discriminator value in `include.nested.variantValue`.

- Where the code needs the variant model, look it up in the contract: `variants[include.nested.variantValue]` of the base model.
- Where the code builds the join from `include.targetColumns`, read them from the table of the variant `include.targetVariantValue` in `include.nested.tables.variants` when that value is set, and from `include.nested.tables.root` when it is not.
