---
changes:
  - id: mongo-literal-constants
    summary: |
      On MongoDB, a constant (`fn.literal(...)` or `MongoAggLiteral`) is now sent as `{ $literal: value }` where MongoDB would read a bare one as something else: every constant in `project`, an object of any kind in `addFields`, and an array that is the only operand of an operator or accumulator. Such a query still compiles and returns another result.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '^(?=[\s\S]*@prisma/orm-)[\s\S]*\b(?:fn\s*(?:\?\.|\.)\s*literal\b|MongoAggLiteral\b)'
---

## `mongo-literal-constants`

This applies to an extension that builds MongoDB queries with the query builder or with the classes of `@prisma/orm-family-mongo/query-ast/execution`, or that reads the commands Prisma sends. **The code still compiles and returns something else, so the type checker finds nothing.**

Look at every `fn.literal(...)` and `MongoAggLiteral.of(...)`. A constant is now its value in these three places, where MongoDB took a bare one for something else:

- **A field in `project` or `MongoProjectStage`.** A number that isn't 0, or `true`, returned the stored field. 0 and `false` removed the field and kept all others. A document was taken for a projection of its members, so its values were flags, too.
- **A document in `addFields` or `MongoAddFieldsStage`.** It was merged into the document that the field holds. Now it replaces it.
- **An array that is the only operand of an operator or accumulator,** such as `fn.isArray(fn.literal([1]))` or `MongoAggOperator.of('$isArray', MongoAggLiteral.of([1]))`. It was taken for the list of operands, which gave a wrong result or, as for an accumulator in `$group`, an error. Now it is one operand, and MongoDB refuses it where the operator takes no array, as in `fn.toLower(fn.literal(['A']))`.

If the code is meant to use the constant, there is nothing to do. If it relies on the old result, write what it means:

- **To return a stored field,** give `1` and not a literal.
- **To leave a field out,** give `0` in `MongoProjectStage`, or name the fields to keep in `project`.
- **To set one member of a stored document,** name its path, such as `'a.b'`, in `addFields` or `MongoAddFieldsStage`.
- **To pass several operands,** give `MongoAggOperator.of` an array of expressions and not one literal with an array.

A middleware or a test that looks at the command sent to MongoDB now finds `{ $literal: value }` for every constant in `project`, for an object of any kind in `addFields`, also an array, a date or an `ObjectId`, and for an array that is the only operand.
