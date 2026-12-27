---
changes:
  - id: rows-taken-from-pg-result
    summary: |
      On PostgreSQL and Supabase, Prisma takes the rows out of the result object of `pg` once it has read them. Code of yours that wraps `query` of a `pg` client, keeps the result object and reads its rows later finds none.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "[cC]lient(?:\\.prototype)?\\.query\\s*=(?![=>])"
        - "spyOn\\([^)]*['\"]query['\"]"
        - "(?<![\\s\\S])(?=[\\s\\S]*['\"]pg(?:-pool)?['\"])[\\s\\S]*(?:\\.query\\s*=(?![=>])|\\bquery\\s*:\\s*(?:async\\b|function\\b|\\(|\\w+\\s*=>|(?:vi|jest|mock)\\.fn\\b))"
---

## `rows-taken-from-pg-result`

This applies only to code that puts itself around `query` of a `pg` client that Prisma uses, for example to log, count or cache statements. Applications that only run queries need no change, and neither do tracing tools that read a result when the query ends.

When a query has finished, Prisma puts an empty array in the place of `result.rows`, so that the rows don't stay in memory. The array that held the rows is not changed. So this still works:

```ts
client.query = async (...args) => {
  const result = await query(...args);
  log(result.rows.length); // read at once
  return result;
};
```

Change code that does one of these:

- **It keeps the result object and reads its rows later**, such as in a timer or at the end of a request. Keep the array instead:

```ts
// Before
results.push(result);
// After
results.push({ rowCount: result.rowCount, rows: result.rows });
```

- **It answers a statement with a result object that it has given before**, such as a cache of results. Prisma now refuses that with the error "The pg client answered with a result object that it had given before". Keep the array, and answer with a new object each time:

```ts
// Before
cache.set(key, result);
return cache.get(key);
// After
cache.set(key, { ...result });
return { ...cache.get(key) };
```

  If the cache holds the promise of a result, copy the result when the promise settles, before Prisma gets it: `cache.set(key, query(config).then((result) => ({ ...result })))`, and answer with `{ ...(await cache.get(key)) }`.

- **A stand-in for a `pg` client in a test** that gives the same object for every statement, such as `mockResolvedValue({ rows: [user] })`. Make a new object each time: `mockImplementation(async () => ({ rows: [user] }))`.

To cache or measure queries outside `pg`, use Prisma's middleware, which is not affected.
