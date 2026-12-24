---
changes:
  - id: mongo-typed-transforms
    summary: |
      On MongoDB, `dataTransform` and `encodeBsonValues` return a promise, so code that reads or changes its result awaits it first. `lowerAggExpr` moves to `@prisma/orm-family-mongo/lowering`.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-(?:mongo|target-mongo|family-mongo)/(?:(?:target|family)/)?migration["''])[\s\S]*?\b(?:dataTransform|encodeBsonValues)\s*\('
        - '\blowerAggExpr\b'
---

## `mongo-typed-transforms`

This applies only to an extension for MongoDB.

- **An extension that calls `dataTransform`.** It returns a promise. A `migration.ts` whose `operations` getter returns the call in its list needs no change. A factory of your own that returns or changes the operation returns a promise too: `dataTransform(…).then((operation) => ({ ...operation, label: 'Mine' }))`. The `toOp()` of an `OpFactoryCall` may return that promise. An error, such as an unfilled placeholder, is now a rejection.
- **An extension that calls `encodeBsonValues`.** It returns a promise too, which `operations` and `toOp()` take as it is. Code that reads or changes the result awaits it.
- **An extension that ships a migration whose `check` reads with the typed query builder or an `AggregateCommand`.** Leave the shipped files as they are, and do not run that `migration.ts` again: it would write another hash, because `ops.json` now holds the query as the pipeline MongoDB runs. The shipped files still apply.
- **An extension that ships a migration with `upsertOne`.** 8.0.1 refuses it. In the extension's `package.json`, raise the peer dependency on `@prisma/orm-mongo` (or on `@prisma/orm-target-mongo`) to the release you are upgrading to.
- **An extension that imports `lowerAggExpr` from `@prisma/orm-target-mongo/adapter`.** Import it from `@prisma/orm-family-mongo/lowering`. It gives what it gave before, except that an array literal that is the only operand of an operator is now wrapped in `$literal`.
