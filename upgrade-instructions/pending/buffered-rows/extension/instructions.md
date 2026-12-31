---
changes:
  - id: driver-returns-buffered-rows
    summary: Optional. The `query()` of a SQL driver that fetches every row at once can return `BufferedRows`, which the runtime reads with less work.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\b(?:SqlDriver|SqlQueryable|SqlConnection|SqlTransaction)\\b"
---

## `driver-returns-buffered-rows` (optional)

This concerns only a package that has a SQL driver of its own, and you can skip it: a `query()` that yields the rows one after another keeps working. If your driver fetches every row before it yields the first one, it can return a `BufferedRows`, from `@prisma/orm-family-sql/relational-core/ast`. The runtime then takes the whole result in one step. Code that loops over the rows still gets a record for each.

```ts
// Before
async *query<Row>(request: SqlExecuteRequest): AsyncIterable<Row> {
  const { rows } = await client.query(request.sql, request.params);
  yield* rows;
}

// After
query<Row>(request: SqlExecuteRequest): AsyncIterable<Row> {
  return new BufferedRows<Row>(async () => {
    const { fields, rows } = await client.query({ text: request.sql, values: request.params, rowMode: 'array' });
    return { columns: fields.map(({ name }) => name), rows };
  });
}
```

If your client can't give each row as a list of values, return its records as `rows`, and `columns: []`. Keep the generator where the driver reads through a cursor. Earlier releases have no `BufferedRows`, so a package that uses it no longer accepts them.
