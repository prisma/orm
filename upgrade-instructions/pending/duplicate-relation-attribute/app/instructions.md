---
changes:
  - id: duplicate-relation-attribute
    summary: 'Prisma 8 reports `PSL_DUPLICATE_ATTRIBUTE` if a model field declares `@relation` more than once.'
---

## Keep one `@relation` per field

If `prisma contract emit` reports a duplicate `@relation`, compare the attributes on the field in the error message. If they are identical, remove the extra copies. If they differ, confirm the intended relation and keep its arguments in one attribute. For example, suppose you change a SQL foreign key from `onDelete: Restrict` to `onDelete: Cascade`. After you apply that change to the database, deleting a parent row also deletes the child rows that reference it.
