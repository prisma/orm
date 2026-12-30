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
  - id: include-saved-over-column
    summary: |
      In the SQL ORM client, when an included relation had the name of a column of the model's own table, as `authorId Int @map("author")` beside `author User`, the field of that column held the related rows in place of its value. That is fixed. Code that read such a row and saved the field again may have stored the related rows in the column: in a JSON column on PostgreSQL, SQLite and MariaDB, and in a text or list column on PostgreSQL. The upgrade does not repair those rows.
    detection:
      glob: "**/*.prisma"
      matches:
        - '\bmodel\s+\w+\s*\{[^}]*?\n[ \t]*(\w+)[ \t][^\n}]*\n[^}]*(?<!@)@map\("\1"\)'
        - '\bmodel\s+\w+\s*\{[^}]*(?<!@)@map\("(\w+)"\)[^\n}]*\n(?:[^\n}]*\n)*?[ \t]*\1[ \t]'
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

On PostgreSQL, skip this entry if Prisma manages the base table: `required-variant-field-check` covers it. Do it on PostgreSQL for a base table whose control policy is not `managed`: `managed` is the default, unless `@@control(...)` or the project's default control policy sets another. On SQLite, MySQL and MariaDB, always do it. There, the database accepts a bug with no severity.

Such a row can come from a create that left the field out, which compiled on earlier releases, from SQL or another application, or from adding a required field to a variant that already had rows: the migration adds an empty column and does not ask for a value. Reading the row gives `severity: null`, although its type is `string`, so code such as `bug.severity.toUpperCase()` fails.

List the rows, once for each required field of each such variant. Use the names of the base table, the discriminator column and the field's column in the database, which `@@map` and `@map` give, and the variant's discriminator value from `@@base(...)`:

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

## `include-saved-over-column`

This affects a project only if a relation has the same name as a column of the model's own table, and code includes that relation:

```prisma
model User {
  id     Int    @id
  legacy Json   @map("posts")
  posts  Post[]
}
```

With `include('posts')`, on a read or on a write that returns the row, `legacy` held the related posts, or a count for `include('posts', (posts) => posts.count())`. There was no error, and the type was still the column's. The field is right now. Saving it again, as in `updateFirst({ legacy: user.legacy })`, stored the related rows in the column. The table shows what `8.0.0-rc.29` did:

| Database | Accepted the save | Refused it |
| --- | --- | --- |
| PostgreSQL | JSON, text, lists of JSON or text, and any empty list of related rows into a list column | integers, boolean, float, decimal, date, bytes, UUID |
| SQLite, MariaDB | JSON | text, integers, boolean, float, decimal, date, bytes |
| MySQL | Nothing: the read itself failed | |

So an integer foreign key such as `authorId Int @map("author")` was read wrongly, but not overwritten.

1. **Find the columns.** Save this as `find-clashes.cjs`, run it with `node find-clashes.cjs <path to contract.json>`, and delete it afterwards. It also covers a TypeScript contract, which `detection` does not find:

   ```js
   const contract = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
   for (const { models } of Object.values(contract.domain.namespaces))
     for (const [name, { relations = {}, storage }] of Object.entries(models)) {
       const { columns } = contract.storage.namespaces[storage.namespaceId].entries.table[storage.table];
       for (const relation of Object.keys(relations))
         if (Object.hasOwn(columns, relation))
           console.log(`${name}.${relation}: column ${storage.table}.${relation}, ${columns[relation].codecId}`);
     }
   ```

   If it prints nothing, or only columns of a type that refused the save, there is nothing more to do. The table lists every type that was tried.
2. **Look for code** that includes such a relation and writes the field it read. If there is none, and never was, stop here.
3. **List the suspicious rows,** with your own table, key and column:

   ```sql
   -- PostgreSQL, a JSON column
   select id, posts from users where jsonb_typeof(posts::jsonb) = 'array' or posts::jsonb ? 'value';
   -- PostgreSQL, a text column
   select id, posts from users where posts = '{}' or posts like '{"%';
   -- PostgreSQL, a list column
   select id, posts from users where posts = '{}' or posts[1]::text like '{"%';
   -- SQLite
   select id, posts from users where json_type(posts) = 'array' or json_type(posts, '$.value') is not null;
   -- MariaDB
   select id, posts from users where posts = '[]' or instr(posts, '__prisma_') > 0;
   ```

   A damaged value is an array of objects whose keys are column names of the related table, such as `[{"id": 11, "title": "Hello", "author_id": 1}]`, or the count, `{"value": "1"}`. On MariaDB each object also has a key that starts with `__prisma_`. With no related rows, it is an empty array, or `{}` in a text column. The queries also list good values of the same form, so compare each with what the column should hold.
4. **Show the user the rows.** The lost value is not in the row and cannot be worked out from it. Ask the user where it can come from, such as a backup, and change nothing without their decision.

MongoDB still has a fault of this kind: with such an `include`, the field that is stored under the relation's name is missing from the result. Until that is fixed, read that field in a query without the `include`.
