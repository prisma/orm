---
changes:
  - id: variant-model-collection-is-its-base-narrowed
    summary: |
      In the SQL ORM client, the collection of a variant model (declared with `@@base`), such as `db.orm.public.Bug`, is now `db.orm.public.Task.variant('bug')`. It reads and writes only rows of the variant, with the base model's fields and its own, and it writes both tables of a variant with its own `@@map`. Before, `Bug` covered every row of the shared table, and a variant with its own table covered that table alone. Relations to a variant change the same way.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: fragment-declares-required-variant-field-required
    summary: |
      A `db.fragment({ ... }, body)` that declares a required field of a variant sharing its base's table with `.optional()` (or `nullable: true`) no longer applies to that variant's collection. Declare the field as the variant does, without `.optional()`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.fragment\s*\(\s*\{'
---

## `variant-model-collection-is-its-base-narrowed`

This applies to PostgreSQL, SQLite, MySQL and MariaDB projects. Skip it for a MongoDB contract.

1. In each schema file matched by `detection`, list the variant models: each `model` with `@@base(Base, "value")`. Note its base, its value, and whether it has `@@map`.
2. Find the code that uses each variant's collection, such as `db.orm.public.Bug` or `orm.Bug`, and every relation whose type is a variant, such as `features Feature[]` on `Person`.

For each use of a variant's collection:

- **Remove a filter on the discriminator** that the code added to get only this variant's rows, such as `.where({ type: 'bug' })`. The collection adds it. If that filter was the only `where` before `updateAll`, `updateAndCount`, `updateFirst`, `deleteAll`, `deleteAndCount` or `deleteFirst`, replace it with `.where(all())`, with `all` from the client's `orm-client` entry, such as `@prisma/orm-postgres/orm-client`.
- **Check every read and bulk write of a variant without its own `@@map`.** It used to cover every row of the shared table, and now covers only the variant's. If the code meant every row, use the base model's collection, such as `db.orm.public.Task`. If you can't tell which was meant, ask the user.
- **Check deletes on a variant with its own `@@map`.** They used to leave the row in the base table, and now delete it too. Remove code that deleted the base row afterwards.
- **Add the base model's required fields to `create` and `createAll`.** Their input is now the base model's fields and the variant's own. Leave the discriminator out: the client sets it. Code that created the base row and then the variant row becomes one `create` on the variant's collection.
- **Remove casts that added the base model's fields to the row.** The row has them, and its type is `Scalars<Models.public_Bug>`.
- **Remove `.variant(...)` on a variant's collection.** It is refused, because the variant is already selected.

For each relation to a variant:

- `include` returns the variant's full row, with the base model's fields. Remove a second query that loaded them.
- A nested `deleteAll` or `deleteFirst` also deletes the base row of a variant with its own `@@map`.
- A relation filter, a count and an include see only rows of the variant.

Code that compares the `message` or `meta.model` of an ORM error should expect the variant's name (`Bug`) for a call on `db.orm.public.Bug` or after `.variant('bug')`, where it was the base model's (`Task`).

Type-check the project, and run the tests that cover these calls.

## `fragment-declares-required-variant-field-required`

In every file matched by `detection`, look at the fields each `db.fragment({ ... }, body)` declares. For a field declared with `.optional()`, or with `nullable: true`, check whether the fragment is applied to the collection of a variant that has no `@@map` and declares that field as required, such as `severity String` on `Bug`. TypeScript reports the call to `with`, and at run time it throws `ORM.FIELD_UNKNOWN`.

Remove `.optional()`, or write `nullable: false`. When the same fragment is also applied to a model whose field is optional, define a second fragment for it.
