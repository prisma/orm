---
changes:
  - id: sql-queryable-query-all
    summary: A SQL driver can have the optional method `queryAll()`, and the PostgreSQL driver has it. The SQL runtime calls it instead of `query()`. An object that wraps a driver or connection, or replaces its `query()`, has to handle it too.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - "\\bSql(?:Queryable|Driver|Connection|Transaction)\\b"
        - "\\bacquireConnection\\b"
---

## `sql-queryable-query-all`

This concerns a package that wraps or changes a SQL driver, connection or transaction. A driver of your own that has no `queryAll()` keeps working as it is, and so does code that calls `query()`.

- **An object that replaces `query()` on one of ours**, for example to log or change a statement (`driver.query = ...`, a subclass, or a `Proxy` that handles `query`). When the PostgreSQL driver reads without a cursor, which is how our clients set it up unless they get a `cursor` option, the runtime now sends queries through `queryAll()`. Your `query()` then no longer sees them; it still sees the check that the database matches the contract. Do the same work in `queryAll()`. If you want every statement to go through `query()` as before, make it decline:

```ts
queryAll: () => undefined,
```

- **An object that wraps one of ours and lists its members**, such as `{ query: (r) => connection.query(r), execute: ... }`. It works unchanged, but its queries cost more than they have to. Pass the method on:

```ts
queryAll: (request) => connection.queryAll?.(request),
```

`queryAll(request)` returns a promise of `{ columns, rows }`: the column names, and the rows, either all as lists of their values in that order or all as objects, as `query()` gives them. They are objects when the client under the driver isn't `pg`'s own. The keys of each row count then, and `columns` may be empty. A column name can repeat; the last value under it is the one that counts. It returns `undefined`, and has sent nothing, when the driver reads through a cursor; the runtime then calls `query()`.
