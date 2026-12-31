---
changes:
  - id: model-type-alias
    summary: On SQLite, MySQL and MariaDB, `prisma contract emit` rejects model names that TypeScript cannot use as exported type aliases.
---

## `model-type-alias`

If `prisma contract emit` reports `CONTRACT.MODEL_TYPE_NAME_INVALID` for a reserved name, rename the model. Update all references, including relation fields, `@@base` attributes and application code. Keep the existing table name. For example, if `model string` has its own table named `string`, write the following in your Prisma schema.

```prisma
model stringModel {
  id Int @id

  @@map("string")
}
```

Keep any existing `@@map` and all other fields and attributes. If a variant shares its base model’s table through `@@base`, leave `@@map` absent. Run `prisma contract emit` again and type-check the application.
