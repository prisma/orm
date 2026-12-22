---
changes:
  - id: own-table-create-shared-column-name
    summary: |
      In the SQL ORM client, `create()` and `createAll()` after `variant(value)`, on a variant stored in its own table, write each field to its own table when a field of the variant and a field of its base model map to the same column name. They used to write one of the two values, the one given last, to both tables, so either table can hold the wrong value. A nested `r.variant(value).create()` did the same. Rows written before the upgrade are not repaired and need checking.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
---

## `own-table-create-shared-column-name`

This affects a project only if its schema has a model with both `@@base(...)` and `@@map(...)`, stored in a table of its own, and one of that model's fields has the same column name as a field of its base model. A field's column name is the name in its `@map(...)`, or the field's name without one. In this schema, `Task.title` and `Feature.label` are both stored in a column named `title`, one in `tasks` and one in `features`:

```prisma
model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("tasks")
}

model Feature {
  label String @map("title")
  @@base(Task, "feature")
  @@map("features")
}
```

Creating a feature used to store one value in both columns: the one whose field came last in the data, or the only one given. This applied to `create()` and `createAll()` after `variant('feature')`, and to a nested `r.variant('feature').create(...)`. So the wrong value can be in either table:

| Data given, in this order | Stored in both columns | Wrong field |
| --- | --- | --- |
| `title: 'Dark mode', label: 'ui'` | `'ui'` | `title` |
| `label: 'ui', title: 'Dark mode'` | `'Dark mode'` | `label` |
| `title: 'Dark mode'` alone, which is possible when `label` is optional or has a default | `'Dark mode'` | `label`, which should be null or its default |

Each field is now stored in its own table. No code has to change.

The upgrade does not repair rows written before it. For each such pair of columns, list the rows where the two are equal, joining the tables on the base table's primary key:

```sql
select t.id, t.title as title, f.title as label
from tasks t
join features f on f.id = t.id
where t.type = 'feature' and t.title = f.title;
```

When both columns are nullable, compare them with `is not distinct from` instead of `=`, so that rows where both are null are listed too.

A row in the result is only a candidate: the two fields may have been given the same value on purpose. In a damaged row the value is right for one of the two fields and wrong for the other, and the database does not say which. A row that was damaged and later updated is not listed. The lost value is not in the database, so do not change these rows yourself. Show the user the list with both fields, and ask which field each value belongs to and where the other value can come from, such as a backup, a log or another system.
