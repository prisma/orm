---
changes:
  - id: postgres-driver-query-all
    summary: |
      On PostgreSQL and Supabase, a client without a `cursor` option reads rows through the driver's new method `queryAll()`, no longer through `query()`. Tests that count or replace the driver's `query()`, and code that replaces `Client.prototype.query` of `pg` and reads the rows, have to follow. The rows your queries return are the same.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "spyOn\\([^)]*['\"]query['\"]"
        - "[dD]river\\.query\\b"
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

A spy on `query()` of the Prisma runtime, or of a `pg` client or pool, still sees every query. To log or measure queries outside tests, use middleware, which is not affected.

- **Code that replaces `query` for all clients of `pg`** (`Client.prototype.query`) **and reads the values in the rows**, such as a response hook of a tracing tool. In the result of a query, `result.rows` now holds a list of values for each row, in the order of `result.fields`, and no longer an object. `result.rowCount`, `result.rows.length` and `result.fields` are as before.

Code that sets `query` on a single client, a subclass of `Client`, pg-mem and a stand-in for `pg` in a test get and give the rows as objects, as before.
