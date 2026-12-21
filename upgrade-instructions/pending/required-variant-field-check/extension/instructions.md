---
changes:
  - id: check-expression-input-required-in-variants
    summary: |
      `CheckExpressionInput`, the input of a target's `renderCheckExpressions` (exported from `@prisma/orm-family-sql/contract`), has a new key `requiredInVariants`, which is required and may be `undefined`. Code that builds one, such as a call to `postgresRenderCheckExpressions`, must pass it. A target's own renderer may read it to render the check that requires a column in the rows of the variants it lists; ignoring it renders no such check, as before. `CheckKind` also gains `variantRequired`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?:RenderCheckExpressions|CheckExpressionInput|CheckKind)\b'
---

## `check-expression-input-required-in-variants`

For every file matched by `detection`:

- Where an object is built as a `CheckExpressionInput` (it has `tableName`, `columnName`, `many`, `memberValues` and `valueObject`), add `requiredInVariants: undefined` to it, unless the code means to render the check for variants, in which case pass `{ discriminatorColumn, values }`.
- Where code switches over a `CheckKind`, such as the `kind` of a rendered check, add a branch for `'variantRequired'`, or let a default branch handle it.
