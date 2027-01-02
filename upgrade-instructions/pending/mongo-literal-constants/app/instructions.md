---
changes:
  - id: mongo-literal-constants
    summary: |
      On MongoDB, a constant in the query builder, written with `fn.literal(...)`, now stands for that value where MongoDB used to read it as something else, often without an error: a number, a boolean or a document in `project`, a document in `addFields` and in `f.stage.set` of an update, and an array that is the only argument of a helper such as `fn.isArray`. Check `_id: fn.literal(0)` in `project` first: before `merge`, it now makes one document of all. Such a query still compiles and returns another result.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\bfn\s*(?:\?\.|\.)\s*literal\b'
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-)[\s\S]*\b(?:literal\s*(?:\?\.\s*)?(?:<[^()]*>\s*)?\(|MongoAggLiteral\b)'
---

## `mongo-literal-constants`

This applies only to a project that uses the query builder of `@prisma/orm-mongo` (`db.query`, or `query` in a migration). **The code still compiles and returns something else, so the type checker finds nothing.** Queries of `db.orm` don't change.

Look at every `fn.literal(...)`, also where `fn` has another name. A `literal(...)` of another library, such as Zod, is found too and has nothing to do with this. The result changes only in these places. The examples read a document with `n: 7` and `a: { k: 1 }`:

| Query | Before | Now |
| --- | --- | --- |
| `project(() => ({ n: fn.literal(5) }))`, also another number that isn't 0, or `true` | `n` is 7, the stored value | `n` is 5 |
| `project(() => ({ n: fn.literal(0) }))`, also `false` | every field except `n` | `_id`, and `n` is 0 |
| `project(() => ({ _id: fn.literal(0), n: 1 }))`, also `false` | `n` without `_id` | `n`, and `_id` is 0 in every document |
| `project(() => ({ a: fn.literal({ b: 1 }) }))` | `a` is `{}`; a field that holds no document is missing | `a` is `{ b: 1 }` |
| `project(() => ({ a: fn.literal({ b: 0 }) }))`, also with `false` | every field, unless `a.b` exists, which is left out | `a` is `{ b: 0 }` |
| `addFields(() => ({ a: fn.literal({ b: 1 }) }))`, and `updateMany((f) => [f.stage.set({ a: fn.literal({ b: 1 }).node })])`, which **changes stored documents** | `a` is `{ k: 1, b: 1 }` | `a` is `{ b: 1 }` |
| `fn.isArray(fn.literal([1]))` | `false` | `true` |
| `fn.reverseArray(fn.literal([[1, 2]]))` | `[2, 1]` | `[[1, 2]]` |

The last two rows apply to every helper of `fn` and `acc` that takes one argument, if this argument is an array. Some of these calls failed before and now work, such as `fn.size(fn.literal([1, 2]))`, and `acc.push(fn.literal([1, 2]))` in `group`. A call that worked only because MongoDB took the array apart now fails: `fn.toLower(fn.literal(['A']))` returned `a`, and MongoDB refuses an array there. Give it the string itself. A string, `null`, a date or an array as the value of a field in `project` or `addFields` arrived correctly before, and so did every constant beside other arguments, as in `fn.add(f.n, fn.literal(1))`. A helper for a part of a date, such as `fn.year`, now also refuses a document: `fn.year(fn.literal({ date }))` returned the year. Give it the date itself. **If the document has a `timezone`, too, keep it,** because without it MongoDB takes the year, the day or the hour in UTC, and returns another one without an error. Pass both as named arguments, with `MongoAggOperator` from `@prisma/orm-mongo/query-ast/execution`. `...fn.year(date)` gives the expression its type:

```ts
const date = fn.literal(new Date('2020-12-31T20:00:00Z'));
const timezone = fn.literal('Asia/Tokyo');

project(() => ({
  year: {
    ...fn.year(date),
    node: MongoAggOperator.of('$year', { date: date.node, timezone: timezone.node }),
  },
})) // 2021, and 2020 without the time zone
```

If the query is meant to return the constant, there is nothing to do. If the code relies on the old result, write what it means:

- **To return a stored field,** write `1` and not `fn.literal(1)`: `project(() => ({ n: 1 }))`.
- **To leave `_id` out,** remove it from `project` and add a stage that excludes it, with `MongoProjectStage` from `@prisma/orm-mongo/query-ast/execution`:

  ```ts
  db.query.from('items').project('n').pipe(new MongoProjectStage({ _id: 0 }))
  ```

  Do this in any case if the query ends in `merge` or `out`. With `_id: fn.literal(0)` every document now has the same `_id`: `merge` writes them all into one document, without an error, and `out` fails with a duplicate key. Without `_id`, MongoDB generates one for each, as before.
- **To leave another field out,** name the fields to keep: `project('a', 'status')`.
- **To set one member of a stored document and keep the others,** name its path: `addFields(() => ({ 'a.b': fn.literal(1) }))`, or `f.stage.set({ 'a.b': fn.literal(1).node })`.
- **If an array is wrapped in a second one** because the helper failed or gave a wrong result without it, as in `fn.size(fn.literal([[1, 2]]))`, remove the outer array.

A test or a middleware that looks at the command sent to MongoDB now finds `{ $literal: value }` for every constant in `project`, for a document, an array or a BSON value such as an `ObjectId` in `addFields` and `f.stage.set`, and for an array that is the only argument.

**Documents written earlier are not corrected.** If such a query ends in `out` or `merge`, or changes documents with an update pipeline, its collection can hold the wrong values. Nothing marks them. Tell the user which collections and fields are affected, and let them decide whether to correct them.
