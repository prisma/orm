---
changes:
  - id: mongo-upsert-stores-create
    summary: |
      On MongoDB, code that calls the ORM's `upsert` still compiles and stores different data. When no document matches, `upsert` now stores the values of `create`; before, it stored the values of `update` for every field both of them set.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.upsert\s*\('
---

## `mongo-upsert-stores-create`

This applies only to a project that uses `@prisma/orm-mongo`, and there to every `upsert` of `db.orm`. **The code still compiles and stores different data, so the type checker finds nothing.** `upsertOne` of `db.query` and `upsert` on other databases do not change.

When no document matches the `where`, `upsert` now inserts the values of `create` and nothing from `update`. Before, a field in both got its value from `update`, and a field only in `update` was stored too:

```ts
await db.orm.counters.where({ key: 'visits' }).upsert({
  create: { key: 'visits', count: 0 },
  update: (u) => [u.count.inc(1), u.lastVisit.set(now)],
});
// No document yet. Before: { key, count: 1, lastVisit: now }. Now: { key, count: 0 }.
```

When a document matches, the result is the same as before, apart from stored `null` values (see below).

### Check every call

Search for `.upsert(`, also where the arguments come from a variable or a helper. For each call, compare `create` with `update`, field by field:

- **Both give the field the same value:** nothing to do.
- **Both give it, with different values:** the new document now gets the value in `create`. If the code relied on the old result, put that value in `create`. In the example, write `count: 1` to count the first visit.
- **Only `update` gives it:** the new document no longer has the field. Add it to `create` if it should: `lastVisit: now`.
- **`update` removes from the field, or multiplies it:** before, `unset`, `pop` and `pull` left the field out of the new document, and `mul` stored 0. Now it has the value in `create`, which is most likely what the code meant.

Update tests that check a document right after the first `upsert`.

**Documents stored earlier are not corrected.** If the application relied on `create`, documents that `upsert` inserted before this upgrade can hold wrong values, such as a counter that is one too high. Nothing marks them. Tell the user which collections and fields are affected, and let them decide whether to correct them.

### Other changes to `upsert`

- Where the stored value is `null`, `inc`, `mul`, `push` and `addToSet` in an `upsert` start from 0 or an empty list, and `pull` and `pop` leave it `null`. Before, the call failed. `updateFirst` still fails.
- When several calls insert the same unique key at once, the ones that lose are sent once more and update the document. Before, they could fail with a duplicate-key error (code 11000). A retry you wrote for that is no longer needed.
- These now fail with `ORM.OPERATION_UNSUPPORTED`: two operations on one field; a `push`, `addToSet` or `pull` whose value has a key that starts with `$`, such as `{ $each: [...] }`; and `pull` with a document from a list of JSON or BSON values. Use `updateFirst`, or set the whole field.
- A field can no longer be stored under the name `_prisma_upsert_inserting`.
