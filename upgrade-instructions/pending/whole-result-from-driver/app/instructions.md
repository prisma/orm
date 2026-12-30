---
changes:
  - id: postgres-driver-query-all
    summary: |
      On PostgreSQL and Supabase, a client without a `cursor` option reads rows through the driver's new method `queryAll()`, no longer through `query()`. Tests that count or replace the driver's `query()`, code that replaces `Client.prototype.query` of `pg` and reads the rows, and a hook of a tracing tool that reads them, such as `responseHook` of OpenTelemetry's instrumentation of `pg`, have to follow. The rows your queries return are the same.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "spyOn\\([^;]{0,200}?,\\s*['\"]query['\"]"
        - "[dD]river\\.query\\b"
        - "\\bresponseHook\\b"
        - "\\bClient\\.prototype\\.query\\s*=(?![=>])"
        - "\\bClient\\.prototype\\s*,\\s*(?:['\"]query['\"]|\\{[^}]*\\bquery\\b)"
---

## `postgres-driver-query-all`

This applies only to PostgreSQL and Supabase, and only to a client that you create without the `cursor` option. Application code that runs queries needs no change. Look for these two:

- **A test or a wrapper that watches or replaces `query()` on the Prisma driver.** It no longer sees the queries. A test that expects a query fails, but one that expects none, such as "the second read comes from the cache", now passes whatever happens. Watch `queryAll()` instead, and check once that the count rises when a query is sent:

```ts
const sent = vi.spyOn(driver, 'queryAll'); // was: vi.spyOn(driver, 'query')
await readUsers();
expect(sent).toHaveBeenCalledTimes(1);
await readUsers(); // from the cache
expect(sent).toHaveBeenCalledTimes(1);
```

A wrapper that changes statements in `query()` has to do the same in `queryAll()`. Or it declines there, and every query goes through `query()` as before: `queryAll: () => undefined`.

Like `query()` before, the driver's `queryAll()` isn't called for a query in a transaction, on a held connection or with a Supabase role.

A spy on `query()` of a single `pg` client that you give to Prisma still sees every statement. One on a `pg` pool sees none, because the driver takes a client from the pool. One on the Prisma runtime sees no ORM call and no query in a transaction. This was so before, too. To log or measure queries outside tests, use middleware, which is not affected.

- **Code that replaces `query` for all clients of `pg`** (`Client.prototype.query`) **and reads the values in the rows**, or a hook that you give to a tool that does this, such as `responseHook` of OpenTelemetry's `PgInstrumentation`. In the result of a query, `result.rows` now holds a list of values for each row, in the order of `result.fields`, and no longer an object. `result.rowCount`, `result.rows.length` and `result.fields` are as before. A hook that reads a column by its name gets `undefined`, without an error:

```ts
// Before
responseHook: (span, { data }) => span.setAttribute('user.id', data.rows[0].id),
// After
responseHook: (span, { data }) => {
  const row = data.rows[0];
  if (row === undefined) return;
  const index = data.fields.findLastIndex((field) => field.name === 'id');
  const id = Array.isArray(row) ? row[index] : row.id;
  if (id !== undefined) span.setAttribute('user.id', id);
},
```

A client with the `cursor` option, or with `pg`'s option `binary`, still gives objects there, and so do results of other code in the application that uses `pg`, so check which of the two a row is.

Code that sets `query` on a single client, a subclass of `Client` with a `query()` of its own, pg-mem and a stand-in for `pg` in a test get and give the rows as objects, as before.
