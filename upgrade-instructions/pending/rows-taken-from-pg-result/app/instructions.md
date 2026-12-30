---
changes:
  - id: rows-taken-from-pg-result
    summary: |
      On PostgreSQL and Supabase, Prisma takes the rows out of a result of `pg` once it has read them. Code of yours that replaces `Client.prototype.query` of `pg`, and reads the rows of a result after it has returned it or returns a result twice, now gets the error `DRIVER.RESULT_ROWS_TAKEN`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "\\bClient\\.prototype\\.query\\s*=(?![=>])"
        - "\\bClient\\.prototype\\s*,\\s*(?:['\"]query['\"]|\\{[^}]*\\bquery\\b)"
---

## `rows-taken-from-pg-result`

This applies only to code that replaces the `query` method of `pg`'s `Client` class for all clients, `Client.prototype.query`. Nothing changes for code that sets `query` on a client (`client.query = …`), for a subclass of `Client` with a `query` method of its own, or for tests with a stand-in for a client. Tracing tools replace the method too, but they read a result when the query ends, which works as before.

Prisma now takes the rows out of a result when it has read them, so that they don't stay in memory. The array that held the rows is not changed. Reading `result.rows` afterwards throws an error with the code `DRIVER.RESULT_ROWS_TAKEN`. Change code that does one of these:

- **It reads the rows of a result after it has returned it,** such as in a timer, or from the results that a spy recorded in a test. If nothing catches the error, as in a timer or in a promise that nobody awaits, it ends the process. Keep the array instead:

```ts
// Before
results.push(result);
// After
results.push({ rowCount: result.rowCount, rows: result.rows });
```

- **It returns a result that it has returned before,** such as from a cache. Store a copy, and make it before you return the result. Prisma leaves the copy as it is, so you can return it as often as you like:

```ts
// Before
cache.set(key, result);
// After
cache.set(key, { ...result });
```

  If the cache holds the promise of a result, store and return the promise of a copy: `query(config).then((result) => ({ ...result }))`.

Or replace `query` on each client, in the `connect` event of your pool. Prisma then leaves the rows in the results.
