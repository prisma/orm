---
changes:
  - id: mongo-typed-transforms
    summary: |
      On MongoDB, `dataTransform` and `encodeBsonValues` return a promise, so code that reads or changes its result awaits it first. `lowerAggExpr` is removed.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-(?:mongo|target-mongo|family-mongo)/(?:(?:target|family)/)?migration["''])[\s\S]*?\b(?:dataTransform|encodeBsonValues)\s*\('
        - '\blowerAggExpr\b'
  - id: mongo-array-literal-operand
    summary: |
      An array literal that is the only operand of a MongoDB aggregation operator is now one array, and no longer a list of operands. A query that wrapped the array twice to get around this gives another result, without an error.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-(?:mongo|family-mongo|target-mongo)/)[\s\S]*?\bliteral\b'
        - '\bfn\s*\.\s*literal\b|\bMongoAggLiteral\b'
---

## `mongo-typed-transforms`

This applies only to an extension for MongoDB.

- **An extension that calls `dataTransform`.** It returns a promise. A `migration.ts` whose `operations` getter returns the call in its list needs no change. A factory of your own that returns or changes the operation returns a promise too: `dataTransform(…).then((operation) => ({ ...operation, label: 'Mine' }))`. The `toOp()` of an `OpFactoryCall` may return that promise. An error, such as an unfilled placeholder, is now a rejection.
- **An extension that calls `encodeBsonValues`.** It returns a promise too, which `operations` and `toOp()` take as it is. Code that reads or changes the result awaits it.
- **An extension that ships a migration whose `check` reads with the typed query builder or an `AggregateCommand`.** Leave the shipped files as they are, and do not run that `migration.ts` again: it would write another hash, because `ops.json` now holds the query as the pipeline MongoDB runs. The shipped files still apply.
- **An extension that ships a migration with `upsertOne`.** 8.0.1 refuses it. In the extension's `package.json`, raise the peer dependency on `@prisma/orm-mongo` (or on `@prisma/orm-target-mongo`) to the release you are upgrading to.
- **An extension that imports `lowerAggExpr` from `@prisma/orm-target-mongo/adapter`.** It is no longer published. Write `structuralLowerFilter(MongoExprFilter.of(expression))['$expr']`, with `structuralLowerFilter` from `@prisma/orm-family-mongo/lowering` and `MongoExprFilter` from `@prisma/orm-family-mongo/query-ast/execution`. It gives what `lowerAggExpr` gave, except for an array literal that is the only operand of an operator; see `mongo-array-literal-operand` below.

## `mongo-array-literal-operand`

This applies to every aggregation expression for MongoDB, in the application as well as in migrations. In 8.0.1, `fn.size(fn.literal([1, 2]))` reached MongoDB as `{ $size: [1, 2] }`. MongoDB takes an array there for the list of operands, so it refused the query. Now the literal is one operand, and the result is 2.

Look at each `fn.literal([…])` and `MongoAggLiteral.of([…])`, also where the array comes from a variable, that is the only operand of a function of `fn` or `acc`, of `MongoAggOperator.of(…)` or of `MongoAggAccumulator.of(…)`. A literal beside another operand, as in `fn.isIn(f.state, fn.literal(['open', 'new']))`, does not change, and neither does `MongoAggOperator.of('$literal', …)`.

- **An extra pair of brackets around the array.** `fn.size(fn.literal([[1, 2]]))` was the way around the old behaviour and gave 2. It now gives 1, without an error. Remove the extra pair: `fn.size(fn.literal([1, 2]))`.
- **An array with one item.** `fn.isArray(fn.literal([1]))` was false, because MongoDB looked at the item. It is now true. Check that the code expects the array to be the operand.
- **A literal used as the list of operands.** `MongoAggOperator.of('$add', MongoAggLiteral.of([1, 2]))` worked, and MongoDB now refuses it. Pass a list of expressions: `MongoAggOperator.of('$add', [MongoAggLiteral.of(1), MongoAggLiteral.of(2)])`.
