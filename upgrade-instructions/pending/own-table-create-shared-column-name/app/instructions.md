---
changes:
  - id: own-table-create-shared-column-name
    summary: |
      In the SQL ORM client, `create()` and `createAll()` after `variant(value)`, on a variant stored in its own table, write each field to its own table when a field of the variant and a field of its base model map to the same column name. They used to write the variant field's value to both tables. Rows written before the upgrade keep the wrong value in the base table and need checking.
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

`Task.variant('feature').create({ id: 1, title: 'Dark mode', label: 'ui' })` used to store `'ui'` in both columns, so `title` was lost. It now stores `'Dark mode'` in `tasks` and `'ui'` in `features`. No code has to change.

The upgrade does not repair rows written before it. For each such pair of columns, list the rows where the two are equal, joining the tables on the base table's primary key:

```sql
select t.id, t.title
from tasks t
join features f on f.id = t.id
where t.type = 'feature' and t.title = f.title;
```

A row in the result is only a candidate: the two fields may have been given the same value on purpose. A row that was damaged and later updated is not listed. The lost value is not in the database, so do not change these rows yourself. Show the user the list, and ask where the right values can come from, such as a backup, a log or another system.
