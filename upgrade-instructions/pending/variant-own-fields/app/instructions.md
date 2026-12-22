---
changes:
  - id: variant-keeps-select-and-include
    summary: |
      In the SQL ORM client, `variant(...)` after `select(...)` or `include(...)` keeps the selected fields and the included relations in the result type, as the rows already did. Code that reads a field the selection leaves out no longer compiles, and casts that worked around the old type can be removed.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
  - id: fragment-variant-field-nullability
    summary: |
      In the SQL ORM client, a `db.fragment` that declares a field of a variant matches a collection narrowed by `variant(...)` on the nullability the variant declares, not on its column's. A required field of a variant that shares its base table is declared without `.optional()`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.fragment\s*\(\s*\{'
---

## `variant-keeps-select-and-include`

In every file matched by `detection`, find chains of the SQL ORM client where `select(...)` or `include(...)` comes before `variant(...)`, such as `db.orm.public.Task.select('id', 'title').variant('bug')` or `db.orm.public.Task.include('comments').variant('bug')`.

The result type used to be the variant's full row, without the included relations, although the query returned only the selected fields and did return the relations. It is now what the query returns: after `select`, the selected fields, with the discriminator narrowed to the variant's value when it is selected; after `include`, the variant's row with the included relations.

- Where the code reads a field the `select` leaves out, the compiler now reports it. The value was `undefined` at run time. Add the field to the `select`, or stop reading it.
- Where the code cast the result to reach an included relation, such as `as unknown as Bug & { comments: Comment[] }`, remove the cast.

## `fragment-variant-field-nullability`

In every file matched by `detection`, find calls of the client's `fragment` that declare fields, such as `db.fragment({ severity: field.column(type.String()).optional() }, ...)`, and that are applied with `with` to a collection narrowed to a variant, such as `db.orm.public.Task.variant('bug')`.

A field of a variant that shares its base table is stored in a column that the other variants leave null, so its column may be null even when the variant declares the field required. Such a fragment used to match the column, and had to declare a required field `.optional()`. It now matches the field: declare a required variant field without `.optional()`, and an optional one with it. A declaration that does not match is a type error, and is refused with `ORM.FIELD_UNKNOWN` when the fragment is applied. A field of the base model is still matched on its column.
