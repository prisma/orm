---
changes:
  - id: before-encode-params-required
    summary: |
      `SqlMiddleware.beforeEncode` and `MongoMiddleware.beforeEncode` take `params` as a required third parameter; the runtimes always passed it, so a guard for a missing `params` can go.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'beforeEncode\s*\([^)]*params\s*\?\s*:'
        - 'if\s*\(\s*!\s*params\s*\)'
        - 'params\?\.(?:entries|replaceValue|replaceValues)\b'
---

# `beforeEncode` always receives `params`

The SQL and Mongo middleware interfaces, `SqlMiddleware` from `@prisma/orm-family-sql/runtime` and `MongoMiddleware` from `@prisma/orm-family-mongo/runtime`, now declare the third parameter of `beforeEncode` as required: `beforeEncode(plan, ctx, params)`. Both runtimes always passed it. A middleware that declares `params?:` still compiles, so this is cleanup:

- Declare the parameter without `?`, or leave its type to inference.
- Remove `if (!params) return;` and similar guards, and write `params.entries()` and `params.replaceValues(...)` in place of `params?.…`.

A test that calls a middleware's `beforeEncode` directly must now pass a third argument. For a `SqlMiddleware`, pass a `SqlParamRefMutator` (from `@prisma/orm-family-sql/relational-core`) that implements all its members: `entries()`, both `replaceValue` overloads and `replaceValues()`. For a `MongoMiddleware`, pass a `MongoParamRefMutator` (from `@prisma/orm-family-mongo/runtime`), which has the same members.
