---
changes:
  - id: own-table-variant-missing-row
    summary: |
      Earlier releases could leave a row in a base model's table whose discriminator names a variant stored in its own table, with no row in the variant's table. Deleting through the variant's collection (`db.orm.public.Feature.deleteAll()`) or through a relation to it deleted only the variant's row, and creating on the base model without `variant(value)` wrote only the base row. The variant's collection does not show such rows, so check for them once after upgrading.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
---

## `own-table-variant-missing-row`

This affects a project only if its schema has a model with both `@@base(...)` and `@@map(...)`, which stores its fields in a table of its own. In this schema, a feature is one row in `tasks` and one in `features`:

```prisma
model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("tasks")
}

model Feature {
  priority Int
  @@base(Task, "feature")
  @@map("features")
}
```

Earlier releases could leave the `tasks` row without its `features` row. The base collection still returns that row, but `Feature`'s collection and `variant('feature')` do not. No code has to change, and the upgrade does not repair these rows.

For each such model, list them. Join on the base table's primary key, and take the discriminator value from `@@base(...)`:

```sql
select t.*
from tasks t
left join features f on f.id = t.id
where t.type = 'feature' and f.id is null;
```

If the query returns no rows, there is nothing to do. Otherwise the database does not say which of two things happened to a row, so show the user the list and ask, for each row:

- **It was deleted, and the base row was left behind.** Delete the base row: `await db.orm.public.Task.where({ id }).deleteAll()`. First check which other tables reference it, because a foreign key with a cascading delete removes those rows too.
- **It was created without its variant's values.** Ask the user for those values, then add the missing row. An `upsert` keeps the base row as it is and creates only the variant's row:

  ```ts
  await db.orm.public.Task.variant('feature').upsert({
    create: { id, title, priority },
    update: {},
  });
  ```

  Take `id` and `title` from the row the query returned, and `priority` from the user.

Do not delete or complete any of these rows without the user's decision.
