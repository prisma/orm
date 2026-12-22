---
changes:
  - id: variant-field-declared-nullability
    summary: |
      In the callbacks of the SQL ORM client, a required field of a variant that shares its base model's table is no longer typed as nullable. `b.severity` on `db.orm.public.Bug`, or after `.variant('bug')`, has the nullability the schema declares (`severity String`), where it had that of its column, which is nullable because other variants leave it empty. Code that treats such a field as nullable stops compiling.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.\s*n?eq\s*\(\s*null\s*\)'
        - '\bCodecField\s*<'
        - '\.\s*(?:updateAll|updateFirst|updateAndCount)\s*\('
---

## `variant-field-declared-nullability`

This applies only to a schema with a variant that shares its base model's table: a model with `@@base(...)` and no `@@map(...)`, with a required field of its own, such as `severity String` on `Bug`. Type-check the project. The queries Prisma sends do not change. These uses of such a field stop compiling:

- **A comparison with `null`**, such as `b.severity.eq(null)`, or `b.severity.eq(value)` where `value` may be `null`. The field is never null in a row of the variant, so remove the comparison with `null`, and check for `null` before the query where the value may be `null`. To find rows an earlier release stored without the value, use `b.severity.isNull()`, which still compiles.
- **A helper that takes a nullable field**, such as `(field: CodecField<Contract, 'pg/text@1', true>) => ...`, given `b.severity`. Write the third type argument as `false`, or leave it out. When the helper is also used with nullable fields, give it a type parameter: `<N extends boolean>(field: CodecField<Contract, 'pg/text@1', N>) => ...`.
- **An update that sets the field to an expression that can be null**, such as `updateAll((b) => ({ severity: b.steps.fullTextHeadline(query) }))` where `steps` is optional. The database refused such a row on PostgreSQL when the value was null. Give the expression a value for that case, or make the field optional in the schema.
