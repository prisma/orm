---
changes:
  - id: mongo-literal-constants
    summary: |
      On MongoDB, a constant (`fn.literal(...)` or `MongoAggLiteral`) is now sent as `{ $literal: value }` where MongoDB would read a bare one as something else: every constant in `project`, a document or an array in `addFields` and `f.stage.set`, and an array that is the only operand of an operator or accumulator. Check `_id: fn.literal(0)` in `project` first: before `merge`, it now makes one document of all. Such a query still compiles and returns another result.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bfn\s*(?:\?\.|\.)\s*literal\b'
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-)[\s\S]*\b(?:literal\s*(?:\?\.\s*)?(?:<[^()]*>\s*)?\(|MongoAggLiteral\b)'
---

## `mongo-literal-constants`

This applies to an extension that builds MongoDB queries with the query builder or with the classes of `@prisma/orm-family-mongo/query-ast/execution`, or that reads the commands Prisma sends. **The code still compiles and returns something else, so the type checker finds nothing.**

Look at every `fn.literal(...)`, also where `fn` has another name, and `MongoAggLiteral.of(...)`. A `literal(...)` of another library, such as Zod, is found too and has nothing to do with this. A constant is now its value in these three places, where MongoDB took a bare one for something else:

- **A field in `project` or `MongoProjectStage`.** A number that isn't 0, or `true`, returned the stored field. 0 and `false` removed the field and kept all others. A document was taken for a projection of its members, so its values were flags, too. **`_id: fn.literal(0)` left `_id` out, and now every document has the `_id` 0:** `merge` then writes them all into one document, without an error, and `out` fails with a duplicate key.
- **A document in `addFields`, `f.stage.set` or `MongoAddFieldsStage`.** It was merged into the document that the field holds. Now it replaces it, and `f.stage.set` does so in stored documents.
- **An array that is the only operand of an operator or accumulator,** such as `fn.isArray(fn.literal([1]))` or `MongoAggOperator.of('$isArray', MongoAggLiteral.of([1]))`. It was taken for the list of operands, which gave a wrong result or, as for an accumulator in `$group`, an error. Now it is one operand, and MongoDB refuses it where the operator takes no array, as in `fn.toLower(fn.literal(['A']))`. The operators for a part of a date, such as `$year`, now refuse a document, too, which they took for their named arguments.

If the code is meant to use the constant, there is nothing to do. If it relies on the old result, write what it means:

- **To return a stored field,** give `1` and not a literal.
- **To leave a field out,** `_id` included, add a stage that excludes it: `.pipe(new MongoProjectStage({ _id: 0 }))`.
- **To set one member of a stored document,** name its path, such as `'a.b'`, in `addFields`, `f.stage.set` or `MongoAddFieldsStage`.
- **To give an operator named arguments,** pass `MongoAggOperator.of` a record of expressions and not one literal: `MongoAggOperator.of('$year', { date, timezone })`.
- **To pass several operands,** give `MongoAggOperator.of` an array of expressions and not one literal with an array.

A middleware or a test that looks at the command sent to MongoDB now finds `{ $literal: value }` for every constant in `project`, for a document, an array or a BSON value such as an `ObjectId` in `addFields` and `f.stage.set`, and for an array that is the only operand.
