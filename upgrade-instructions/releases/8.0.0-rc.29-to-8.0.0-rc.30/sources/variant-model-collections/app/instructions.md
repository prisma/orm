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

- **Check every read and bulk write of a variant without its own `@@map` first.** Nothing reports these, and they change which rows are read, updated and deleted. The collection used to cover every row of the shared table, and now covers only the variant's. If the code meant every row, use the base model's collection, such as `db.orm.public.Task`. If you can't tell which was meant, ask the user.
- **Check deletes on a variant with its own `@@map`.** They used to leave the row in the base table, and now delete it too. Remove code that deleted the base row afterwards. The rows earlier deletes left behind are not in the variant's collection: follow `own-table-variant-missing-row` in this upgrade to find them.
- **Add the base model's required fields to `create`, `createAll`, `createAndCount` and `upsert`'s `create`.** Their input is now the base model's fields and the variant's own. Leave the discriminator out: the client sets it. Code that created the base row and then the variant row becomes one `create` on the variant's collection. On MySQL and MariaDB that `create` is not available for a variant with its own `@@map`: insert both rows as `create-needs-variant` in this upgrade describes. On every database, `createAndCount()` is refused on a variant with its own `@@map`: use `createAll()` and count the rows it returns.
- **Remove a raw SQL condition on the discriminator** that limited the collection to this variant's rows. The collection adds it. If that condition was the only filter before `updateAll`, `updateAndCount`, `deleteAll` or `deleteAndCount`, write `.where(all())` in its place, with `all` from the client's `orm-client` entry, such as `@prisma/orm-postgres/orm-client`. Before `updateFirst` or `deleteFirst`, `.where(all())` would pick any one row of the variant, so work out which row the code meant and filter to it; if you can't tell, ask the user.
- **Remove casts that added the base model's fields to the row.** The row has them, and its type is `Scalars<Models.public_Bug>`.

For each type that names a variant model, where the value is used with the variant's collection:

- `Collection<Contract, 'Bug'>` becomes `VariantCollection<Contract, 'Bug', 'public'>`, exported from the same `orm-client` entry. The third argument is the variant's namespace.
- `ShorthandWhereFilter<Contract, 'public', 'Bug'>` becomes `ShorthandWhereFilter<Contract, 'public', 'Task', 'bug'>`: the base model, and the variant's discriminator value as the fourth argument.
- `DefaultModelRow<Contract, 'Bug'>` has only the variant's own fields. Use `Scalars<Models.public_Bug>` for the row.
- `CreateInput<Contract, 'Bug'>` and `ModelAccessor<Contract, 'Bug'>` also have only the variant's own fields and relations, and there is no named type yet for the full ones. Write the object in the `create` call, and the callback in the `where` or `orderBy` call, where TypeScript infers them.

For each relation to a variant:

- `include` returns the variant's full row, with the base model's fields. Remove a second query that loaded them.
- A nested `create` takes the base model's required fields too, such as `features.create({ title, priority })`.
- A nested `deleteAll` or `deleteFirst` also deletes the base row of a variant with its own `@@map`.
- A relation filter, a count and an include see only rows of the variant.

Code that compares the `message` or `meta.model` of an ORM error should expect the variant's name (`Bug`) for a call after `.variant('bug')`, where it was the base model's (`Task`). A call on `db.orm.public.Bug` already gave `Bug`. `ORM.VARIANT_KEY_CONFLICT` still gives the base model in `meta.model`, with the variant in `meta.variant`, because its key belongs to the base model. `ORM.FIELD_REQUIRED` gives them the same way, and its message names both models.

Type-check the project, and run the tests that cover these calls.

## `fragment-declares-required-variant-field-required`

In every file matched by `detection`, look at the fields each `db.fragment({ ... }, body)` declares. For a field declared with `.optional()`, or with `nullable: true`, check whether the fragment is applied to the collection of a variant that has no `@@map` and declares that field as required, such as `severity String` on `Bug`. TypeScript reports the call to `with`, and at run time it throws `ORM.FIELD_UNKNOWN`.

Remove `.optional()`, or write `nullable: false`. When the same fragment is also applied to a model whose field is optional, define a second fragment for it.
