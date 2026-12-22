---
changes:
  - id: required-capabilities-beside-schema-takes-the-path
    summary: |
      `requiredCapabilitiesBesideSchemaFor` from `@prisma/orm-family-sql/contract` takes the schema's contract path as its second argument, where it took the phrase naming where the list is. The argument is a string in both releases, so the compiler does not report it; the refusals would name the place twice.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\brequiredCapabilitiesBesideSchemaFor\s*\('
  - id: index-constraint-fields-hold-sorted-columns
    summary: |
      The `fields` of an `IndexConstraint` from `@prisma/orm-family-sql/contract-ts/contract-builder` can hold a column written with `sort(...)`, as `{ field, direction?, nulls? }`, beside a field name. Its first type parameter is the tuple of those fields, `readonly IndexField[]`, where it was a tuple of field names.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bIndexConstraint\b'
  - id: subjects-of-calls-takes-moved-variants
    summary: |
      `subjectsOfCalls` from `@prisma/orm-family-sql/family/control` requires `movedVariants` in its context: the variants that gain or lose a table of their own in the plan.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bsubjectsOfCalls\s*\('
---

## `required-capabilities-beside-schema-takes-the-path`

Replace the phrase with the path: `` `beside the contract path '${path}' in the config` `` becomes `path`. `besideTheContractPath(path)`, from the same entry, gives the phrase where other code needs it.

## `index-constraint-fields-hold-sorted-columns`

Where code reads an index constraint's `fields` as names, read each with `typeof field === 'string' ? field : field.field`. A type written with a tuple of names, such as `IndexConstraint<readonly ['a', 'b']>`, stays correct.

## `subjects-of-calls-takes-moved-variants`

Pass `movedVariants` beside `removedVariants`. A planner that never moves a variant between its base's table and a table of its own passes `[]`.
