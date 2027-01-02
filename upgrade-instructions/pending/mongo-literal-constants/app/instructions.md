---
changes:
  - id: mongo-literal-constants
    summary: |
      On MongoDB, a constant in the query builder, written with `fn.literal(...)`, now stands for that value where MongoDB used to read it as something else, often without an error: a number, a boolean or a document in `project`, a document in `addFields`, and an array that is the only argument of a helper such as `fn.isArray`. Such a query still compiles and returns another result.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '^(?=[\s\S]*@prisma/orm-)[\s\S]*\b(?:fn\s*(?:\?\.|\.)\s*literal\b|MongoAggLiteral\b)'
---

## `mongo-literal-constants`

This applies only to a project that uses the query builder of `@prisma/orm-mongo` (`db.query`, or `query` in a migration). **The code still compiles and returns something else, so the type checker finds nothing.** Queries of `db.orm` don't change.

Look at every `fn.literal(...)`. The result changes only in these places. The examples read a document with `n: 7` and `a: { k: 1 }`:

| Query | Before | Now |
| --- | --- | --- |
| `project(() => ({ n: fn.literal(5) }))`, also another number that isn't 0, or `true` | `n` is 7, the stored value | `n` is 5 |
| `project(() => ({ n: fn.literal(0) }))`, also `false` | every field except `n` | `_id`, and `n` is 0 |
| `project(() => ({ a: fn.literal({ b: 1 }) }))` | `a` is `{}`; a field that holds no document is missing | `a` is `{ b: 1 }` |
| `project(() => ({ a: fn.literal({ b: 0 }) }))`, also with `false` | every field, unless `a.b` exists, which is left out | `a` is `{ b: 0 }` |
| `addFields(() => ({ a: fn.literal({ b: 1 }) }))` | `a` is `{ k: 1, b: 1 }` | `a` is `{ b: 1 }` |
| `fn.isArray(fn.literal([1]))` | `false` | `true` |
| `fn.reverseArray(fn.literal([[1, 2]]))` | `[2, 1]` | `[[1, 2]]` |

The last two rows apply to every helper of `fn` and `acc` that takes one argument, if this argument is an array. Some of these calls failed before and now work, such as `fn.size(fn.literal([1, 2]))`, and `acc.push(fn.literal([1, 2]))` in `group`. A call that worked only because MongoDB took the array apart now fails: `fn.toLower(fn.literal(['A']))` returned `a`, and MongoDB refuses an array there. Give it the string itself. A string, `null`, a date or an array as the value of a field in `project` or `addFields` arrived correctly before, and so did every constant beside other arguments, as in `fn.add(f.n, fn.literal(1))`.

If the query is meant to return the constant, there is nothing to do. If the code relies on the old result, write what it means:

- **To return a stored field,** write `1` and not `fn.literal(1)`: `project(() => ({ n: 1 }))`.
- **To leave a field out,** name the fields to keep: `project('a', 'status')`.
- **To set one member of a stored document and keep the others,** name its path: `addFields(() => ({ 'a.b': fn.literal(1) }))`.
- **If an array is wrapped in a second one** because the helper failed or gave a wrong result without it, as in `fn.size(fn.literal([[1, 2]]))`, remove the outer array.

A test or a middleware that looks at the command sent to MongoDB now finds `{ $literal: value }` for every constant in `project`, for an object of any kind in `addFields`, also an array, a date or an `ObjectId`, and for an array that is the only argument.

**Documents written earlier are not corrected.** If such a query ends in `out` or `merge`, or changes documents with an update pipeline, its collection can hold the wrong values. Nothing marks them. Tell the user which collections and fields are affected, and let them decide whether to correct them.
