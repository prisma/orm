---
changes:
  - id: duplicate-schema-attributes
    summary: 'Prisma 8 can report `PSL_DUPLICATE_ATTRIBUTE` for repeated `@relation`, `@default`, `@map`, `@unique`, `@@map`, `@@base` or `@@discriminator` declarations and for multiple native types on one field in a Prisma 6 or 7 schema.'
---

## Resolve duplicate schema attributes

If `prisma contract emit` reports `PSL_DUPLICATE_ATTRIBUTE` with “declared more than once”, compare all copies on the field, model, enum or enum member named in the message. If it names a type alias (a name for a type, such as `Count = Int` in a `types` block), check that declaration.

- If the copies match, keep one. For example, replace `@default(1) @default(1)` with `@default(1)`.
- If they differ, confirm the intended settings and put them in one declaration. For example, replace `@default(1) @default(2)` with `@default(2)` only if the intended default is 2.
- In a Prisma 6 MongoDB or Prisma 7 SQL schema, keep only one database type (`@db.*`) per field. For example, if a PostgreSQL column is `smallint`, replace `@db.SmallInt @db.Integer` with `@db.SmallInt`.

In both schema versions, check models marked `@@ignore` too. For example, remove the second `@@map` and keep `@@ignore` on `AuditLog`.

```diff
 model AuditLog {
   id String @id @map("_id")
   @@map("audit_log")
-  @@map("audit_log")
   @@ignore
 }
```

Check the delete rule before combining two `@relation` declarations. After you change a SQL foreign key from `onDelete: Restrict` to `onDelete: Cascade` in the database, deleting a parent row also deletes the child rows that reference it.

Keep separate `@@index` and `@@unique` declarations for different sets of fields. For example, keep both `@@index([status])` and `@@index([createdAt])` if the model needs both indexes.
