---
changes:
  - id: client-runtime-is-queryable
    summary: |
      On the PostgreSQL, MySQL, MariaDB and SQLite clients, `db.runtime()` and `db.connect(...)` now return the runtime as a `ClientRuntime` (from `@prisma/orm-family-sql/runtime`, also re-exported by each database package's `/family-runtime`): it has `query`, `execute` and `connection()`, and no `close()`, `prepare()` or `telemetry()`. The client owns its runtime, so `db.close()` closes it; `db.runtime().close()` used to close the driver while the client still looked open. The restriction is in the type only: the object is still the client's runtime, so JavaScript code or a cast can still call `close()`, `prepare()` and `telemetry()` on it, but `db.close()` and `db.prepare()` are the supported ways. A PostgreSQL serverless connection's `db.runtime()` changes the same way.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:runtime\s*\(\s*\)|connect\s*\([^)]*\))'
---

## `client-runtime-is-queryable`

Type-check the extension, its example projects and its test projects, and fix each error that this change causes:

- **`db.runtime().close()`, or `close()` on the runtime `await db.connect(...)` returned.** Call `db.close()` on the client instead. Where a helper returns the runtime so its caller can close it later, return the client's `close` with it, such as `{ runtime, close: () => db.close() }`.
- **`runtime.prepare(declaration, callback)` on the client's runtime.** Call `db.prepare(declaration, callback)`. It takes the same arguments, and its statement runs on `db.runtime()`, a connection or a transaction as before.
- **`db.runtime().telemetry()`.** It is gone from the client's runtime. To see what each statement did, write a middleware (see the runtime reference of the `prisma-8` skill).
- **A variable, parameter or return type written `Runtime` that holds `db.runtime()` or what `db.connect(...)` returns.** Write `ClientRuntime`, imported from the same module as `Runtime`, such as `import type { ClientRuntime } from '@prisma/orm-postgres/family-runtime'`. Keep `Runtime` only for a runtime the code itself creates and closes.

Code that passes `db.runtime()` to a prepared statement's `query` or `execute`, to `withTransaction`, to `startActivityOn` or to `orm({ runtime })`, or that calls `db.runtime().connection()`, needs no change.
