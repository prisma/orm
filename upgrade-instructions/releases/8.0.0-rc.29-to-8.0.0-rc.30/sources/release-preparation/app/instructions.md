---
changes:
  - id: yarn-management-api-sdk-range
    summary: |
      With Yarn, a `package.json` that lists `@prisma/management-api-sdk` at an exact version, as Yarn apps made by create-prisma do, makes Yarn install `@prisma/orm-toolchain` twice, and every ORM command stops with `CLI.SECOND_PACKAGE_COPY`. Write the range the new `prisma` version lists.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/management-api-sdk"\s*:\s*"\d'
  - id: sqlite-unique-index-in-migrations
    summary: |
      On SQLite, `createIndex` in a migration now takes `unique: true`, and the planner writes it for `@@index(..., unique: true)`. Up to `8.0.0-rc.29` the planned migration created the index without `UNIQUE`, so applying it failed with `MIGRATION.SCHEMA_VERIFY_FAILED`. Such a migration needs `unique: true` added by hand.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@@index\([^\n]*\bunique\s*:\s*true'
        - '\bindex\s*\([\s\S]{0,300}?\bunique\s*:\s*true'
  - id: upsert-refuses-another-unique-index
    summary: |
      On MySQL and MariaDB, `upsert()` in the SQL ORM client is refused with `ORM.CAPABILITY_MISSING` when the `create` values can also collide on another unique index of the table, as it already was for another unique constraint or primary key. These databases apply the update to a row that collides on any unique key, so such a call could update a row `conflictOn` does not name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.upsert\s*(?:\?\.)?\('
  - id: index-type-without-column-order
    summary: |
      `prisma contract emit` refuses a `sort(...)` column on an index whose type has no column order, such as `gin`, `gist` or `hash`, with `CONTRACT.INDEX_INVALID`. PostgreSQL refused to create such an index before.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@index\([^\n]*\bsort\([^\n]*\btype\s*:\s*"(?!btree")'
        - '@@index\([^\n]*\btype\s*:\s*"(?!btree")[^\n]*\bsort\('
  - id: shared-table-variant-null-in-required-field
    summary: |
      A variant without its own `@@map` stores its fields in its base model's table, in columns that allow null, because the other variants leave them empty. So earlier releases could store a row of the variant with null in a field it declares required. Reads return null for the field, although its type says it cannot be null. On PostgreSQL, `required-variant-field-check` finds these rows, except in a table Prisma does not manage; on SQLite, MySQL and MariaDB nothing does, so check for them once.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
---

## `yarn-management-api-sdk-range`

This applies to Yarn. If your `package.json` lists `@prisma/management-api-sdk` at an exact version, such as `"1.119.0"`, change it to the range that the `prisma` version you are moving to lists in its `dependencies`, such as `"^1.126.0"`, and run `yarn install`. Take the range from that `prisma` version, not from this example. Otherwise Yarn installs `@prisma/orm-toolchain` twice, and every ORM command stops with `CLI.SECOND_PACKAGE_COPY`.

## `sqlite-unique-index-in-migrations`

This applies to a SQLite project whose contract declares an index with `unique: true` and that keeps migrations. Neither hash changes, so `prisma migration plan` does not correct it.

Find each existing `migration.ts` that creates such an index and does not say `unique: true`. Add it to the `createIndex` call, or to the index's entry in a `recreateTable` call, then run the file with `node` and commit the `ops.json` and `migration.json` it writes:

```ts
this.createIndex({ table: 'Account', index: 'acc_ab', columns: ['a', 'b'], unique: true }),
```

No database holds the index from such a migration, because applying it failed. If one got the index another way, `prisma db verify` tells whether it is right.

## `upsert-refuses-another-unique-index`

MySQL and MariaDB only. The error names the other key. Where a call is refused, find the row by its conflict fields and write it in a transaction, so that only that row can be updated:

```ts
await db.transaction(async (tx) => {
  const updated = await tx.orm.User.where({ email }).updateFirst(update);
  if (updated === null) await tx.orm.User.create({ ...create, email });
});
```

`updateFirst` returns `null` when no row matches. A `create` that collides on the other key now fails with a unique constraint error and changes nothing, as does one of two calls that create the same row at the same time: run that one again. A call whose `create` leaves out an auto-increment key is not refused for that key.

## `index-type-without-column-order`

Remove the `sort(...)` and write the plain field, or leave out `type:` if a B-tree index is meant, which keeps the order. The error names the index and the column. No database has the index as it was written, so nothing changes in a database that Prisma migrated.

## `shared-table-variant-null-in-required-field`

This affects a project only if a model has `@@base(...)`, no `@@map(...)`, and a required field of its own, such as `Bug.severity` here:

```prisma
model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("tasks")
}

model Bug {
  severity String
  @@base(Task, "bug")
}
```

On PostgreSQL, skip this entry if Prisma manages the base table: `required-variant-field-check` covers it. Do it on PostgreSQL for a base table that Prisma does not manage, such as one with `@@control(external)`, and always on SQLite, MySQL and MariaDB. There, the database accepts a bug with no severity.

Such a row can come from a create that left the field out, which compiled on earlier releases, from SQL or another application, or from adding a required field to a variant that already had rows: the migration adds an empty column and does not ask for a value. Reading the row gives `severity: null`, although its type is `string`, so code such as `bug.severity.toUpperCase()` fails.

For each required field of such a variant, list the rows. Use the table and column names of the schema's `@@map` and `@map`, and the value from `@@base(...)`:

```sql
select * from tasks where type = 'bug' and severity is null;
```

Keep the condition on `type`: other variants may leave the same column empty on purpose. If there are no rows, there is nothing to do. Otherwise show the user the list, and ask which applies:

- **The rows should have a value.** Ask for it. Set it row by row, here on SQLite, MySQL or MariaDB (on PostgreSQL, `db.orm.public.Task`):

  ```ts
  await db.orm.Task.variant('bug').where({ id: 1 }).updateFirst({ severity: 'low' });
  ```

  Or, if they all get the same one:

  ```sql
  update tasks set severity = 'low' where type = 'bug' and severity is null;
  ```

  Run the query again afterwards.
- **A bug may have no severity.** Make the field optional, `severity String?`, as "Decide now which fields of a variant are required" says. The type then includes null, and the compiler shows the code that has to handle it.

Do not fill in or delete any of these rows without the user's decision. The upgrade does not change them. Look again each time you add a required field to a variant that has rows.
