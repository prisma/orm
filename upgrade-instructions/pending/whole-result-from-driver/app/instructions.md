---
changes:
  - id: postgres-driver-query-all
    summary: |
      On PostgreSQL and Supabase, a client without a `cursor` option reads rows through the driver's new method `queryAll()`, no longer through `query()`. Tests that count or replace the driver's `query()` have to follow. The rows your queries return are the same.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "spyOn\\([^;]{0,200}?,\\s*['\"]query['\"]"
        - "[dD]river\\.query\\b"
---

## `postgres-driver-query-all`

This applies only to PostgreSQL and Supabase, and only to a client that you create without the `cursor` option. Application code that runs queries needs no change. Look for a test or a wrapper that watches or replaces `query()` on the Prisma driver. It no longer sees the queries. A test that expects a query fails, but one that expects none, such as "the second read comes from the cache", now passes whatever happens. Watch `queryAll()` instead, and check once that the count rises when a query is sent:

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
