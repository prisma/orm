---
changes:
  - id: duplicate-schema-attributes
    summary: 'Prisma 8 can report `PSL_DUPLICATE_ATTRIBUTE` for repeated `@relation`, `@default`, `@map`, `@unique` or `@@map` declarations.'
---

## Resolve duplicate schema attributes

If `prisma contract emit` reports `PSL_DUPLICATE_ATTRIBUTE` with the message “declared more than once”, compare all declarations of that attribute on the same field, model, type alias, enum or enum member.

- If the arguments match, remove the extra copies.
- If they differ, confirm the intended settings and put them in one declaration. For example, replace `@default(1) @default(2)` with `@default(2)` only if the intended default is 2.

Check the delete rule before combining two `@relation` declarations. After you change a SQL foreign key from `onDelete: Restrict` to `onDelete: Cascade` in the database, deleting a parent row also deletes the child rows that reference it.

Keep separate `@@index` and `@@unique` declarations for different sets of fields.
