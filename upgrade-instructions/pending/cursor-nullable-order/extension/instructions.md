---
changes:
  - id: cursor-refuses-nullable-order-column
    summary: |
      In the SQL ORM client, a query with `cursor()` now throws `ORM.ARGUMENT_INVALID` when it orders by a field that may be null (`problem: 'nullable-order-column'`), unless a `where()` leaves the nulls out, and when a cursor value is `null` (`problem: 'null-cursor-value'`). The pages of such a query left out rows without an error.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.cursor\s*(?:\?\.)?\('
        - '\[[\x27"]cursor[\x27"]\]'
---

## `cursor-refuses-nullable-order-column`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `cursor()` of the SQL ORM client and look at the fields its `orderBy()` calls name. `detection` also matches database cursors and other libraries, which are unchanged. The query is refused when one of those fields is optional in the schema, such as `publishedAt TimestamptzTemporal?`, and no filter on the collection leaves its nulls out. The compiler does not report it; it fails when the query runs, also inside `include()`.

For each such query, decide which rows the pages should hold:

- **Only the rows that have a value.** Add the filter to every page, the first one too:

  ```ts
  // Before
  db.orm.public.Post.orderBy([(p) => p.publishedAt.desc(), (p) => p.id.desc()])
    .cursor({ publishedAt: last.publishedAt, id: last.id });

  // After
  db.orm.public.Post.where((p) => p.publishedAt.isNotNull())
    .orderBy([(p) => p.publishedAt.desc(), (p) => p.id.desc()])
    .cursor({ publishedAt: last.publishedAt, id: last.id });
  ```

  A query that already compares the field with `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like` or `in` in a `where()`, such as `where((p) => p.publishedAt.lte(now))`, needs no change. A comparison inside `or()` or `not()` does not count.
- **Every row.** Order by fields that are never null, or replace `cursor()` with `limit()` and `offset()`. If the field never holds a null, make it required in the schema and migrate.

Leave the MongoDB ORM as it is: it has no `cursor()`.
