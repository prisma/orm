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

A test that calls a middleware's `beforeEncode` directly must now pass a third argument: a stub of `SqlParamRefMutator` (from `@prisma/orm-family-sql/relational-core`) with the members the middleware uses, such as `entries()`.

Keep `beforeEncode` declared as a method in any interface of your own that extends these: the required parameter narrows the framework's optional one, which TypeScript accepts only for method syntax.
