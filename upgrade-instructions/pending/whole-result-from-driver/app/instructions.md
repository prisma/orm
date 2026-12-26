---
changes:
  - id: postgres-driver-query-all
    summary: |
      On PostgreSQL and Supabase, a client without a `cursor` option reads rows through the driver's new method `queryAll()`, no longer through `query()`. Tests that count or replace the driver's `query()`, hooks that read rows from pg's result, and tests on pg-mem have to follow. The rows your queries return are the same.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "spyOn\\([^)]*['\"]query['\"]"
        - "[dD]river\\.query\\b"
        - "\\bpg-mem\\b"
        - "(?:Client|Pool)\\.prototype\\.query\\b"
---

## `postgres-driver-query-all`

This applies only to PostgreSQL and Supabase, and only to a client that you create without the `cursor` option. Application code that runs queries needs no change. Look for these three:

- **A test or a wrapper that watches or replaces `query()` on the Prisma driver.** It no longer sees the queries. A test that expects a query fails, but one that expects none, such as "the second read comes from the cache", now passes whatever happens. Watch `queryAll()` instead, and check once that the count rises when a query is sent:

```ts
const sent = vi.spyOn(driver, 'queryAll'); // was: vi.spyOn(driver, 'query')
await readUsers();
expect(sent).toHaveBeenCalledTimes(1);
await readUsers(); // from the cache
expect(sent).toHaveBeenCalledTimes(1);
```

A spy on `query()` of the Prisma runtime, or of a `pg` client or pool, still sees every query. To log or measure queries outside tests, use middleware, which is not affected.

- **A hook on `pg` that reads the rows of a result**, such as a response hook of a tracing tool. In the result of a query, `result.rows` now holds a list of values for each row, in the order of `result.fields`, and no longer an object. `result.rowCount` and `result.fields` are as before.

- **Tests that run on pg-mem.** It can't give rows as lists, so a query that worked there now fails with "Not supported: pg rowMode". Create the client under test with `cursor: {}`, and such queries work as before:

```ts
const db = postgres({ contract, pg: pool, cursor: {} });
```

Use the option for pg-mem only. On a real server, it makes the client fetch rows in batches through a cursor.

A mock of `pg` that you wrote yourself may go on answering with objects. All rows of one answer then need the same columns; a result in which they differ is refused.
