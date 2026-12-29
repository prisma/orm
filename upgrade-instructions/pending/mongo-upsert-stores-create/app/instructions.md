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

When a document matches, the result is the same as before, apart from the changes listed under [Other changes to `upsert`](#other-changes-to-upsert). One of them stores other data: with the `id` alone in the `where`, a stored document that holds nothing but its `id` can now get `create`.

### Check fields with `@onUpdate` and no `@onCreate`

Such a field is filled without appearing in the call, so comparing `create` with `update` does not show it. Before, an `upsert` whose `update` was not empty gave it a value in a new document too. Now it does so only when a document matches, and a new document has no such field unless `create` or the `where` gives it.

Search the contract for `@onUpdate(` in PSL and `.onUpdate(` in TypeScript, and look for fields without `@onCreate` or `.onCreate`. If you find it on a type alias in a `types` block, check every field of that type. `temporal.UpdatedAt` has both, so it is not affected. For each field you find, check every `upsert` of its model whose `create` leaves it out and whose `update` is not empty. To keep the old result, give the field in `create`, with `new Date()` for `@onUpdate(now())`. A match still gets its generated value from `@onUpdate`, also when `create` gives the field, unless `update` is empty or sets the field itself. Adding `@onCreate(now())` to the field works too, but then every other create fills it as well.

### Check every call

Search for `.upsert(`, also where the arguments come from a variable or a helper. For each call, compare `create` with `update`, field by field:

- **Neither gives it, and the contract fills it with `@onUpdate` only:** see above. This can apply to a call whose other fields need no change.
- **`create` gives the field a value and `update` sets the same one:** nothing to do. For an operation such as `inc` or `mul`, compare the results, not the operands, as below.
- **Both give it, with different values:** the new document now gets the value in `create`. If the code relied on the old result, put that value in `create`. In the example, write `count: 1` to count the first visit.
- **`create` gives `null`, and `update` uses `inc`, `mul`, `push`, `addToSet`, `pull` or `pop`:** before, the new document never got that `null`. Now it does, and the next `upsert` that matches it fails, because these operations fail on a stored `null`. Give 0 or an empty list in `create`, or leave the field out.
- **Only `update` gives it:** the new document no longer has the field, unless the `where` gives it or the contract fills it with `@onCreate`. Add it to `create` if it should: `lastVisit: now`.
- **`update` removes from the field, or multiplies it:** before, `unset`, `pop` and `pull` left the field out of the new document, and `mul` stored 0. If the `where` gives the field a value, the operation started from that value instead: `where({ count: 3 })` with `mul(2)` stored 6. Now the new document has the value in `create`, which is most likely what the code meant. To keep the old result, give it in `create`: 0 for `mul`, or what the operation makes of the value in the `where`. Where the old result was no field, leave the field out of `create`. This works only for an optional field without `@onCreate`, which would fill it, and only if the `where` does not name it, because MongoDB usually copies the value in the `where` into the new document.

A test that checks a document right after the first `upsert` shows the difference. Change what it expects only where you chose the new result; otherwise fix `create`.

**Documents stored earlier are not corrected.** If you expected the values in `create` to be stored, documents that `upsert` inserted before this upgrade can hold wrong values, such as a counter that is one too high. Nothing marks them. Tell the user which collections and fields are affected, and let them decide whether to correct them.

### Other changes to `upsert`

- A stored document that holds nothing but its `id` now counts as new, if the `where` is the `id` alone, `update` is not empty and the model has another required field. It gets the values of `create`; before, it got `update`, except where `create` set a field with `@onUpdate`. The model does not allow such a document, so look for one only if another tool writes to the collection, or if the field was added to the model later. It has no other data to lose. To give it `update`, add the required fields to it first.
- An `upsert` whose `where` is the `id` alone can now fail with a duplicate-key error (code 11000) when several calls insert the same new `id` at once, if every other field of the model is optional and `update` is not empty. Catch the error and call `upsert` again if updating the document that the other call inserted is what you want. If the model has another required field, nothing changes.
- This applies only to an `upsert` whose `create` sets a field that the contract also fills with `@onUpdate`, such as `updatedAt`, and whose `update` is not empty and leaves that field out. When a document matches:
  - `inc`, `mul`, `push`, `addToSet`, `pull` and `pop` now fail on a stored `null`, as they always did in every other `upsert` and in `updateFirst`. Before, the first four started from 0 or an empty list, and `pull` and `pop` left the `null`. Before you upgrade, look for documents with `null` in such a field, and set it to 0 or an empty list, or remove it.
  - `inc` and `mul` now fail on an integer past the 64-bit range. Before, a rounded number was stored.
  - A stored document that holds only the fields of the `where` is now updated, unless the `where` is the `id` alone, as above. Before, it was taken for a new one, and the values of `create` were written to it.
- Two operations on one field, such as `[u.tags.push('a'), u.tags.push('b')]`, now fail with `ORM.ARGUMENT_INVALID`. Before, of two operations with the same operator only the last was applied, with no error. Return one operation with the combined result, such as `inc(3)` for `inc(1)` and `inc(2)`. Where there is none, [replace the `upsert`](#replacing-an-upsert). Don't send a second update after an `upsert` for this: when the `upsert` inserts, it ignores its own operation, but the second update still changes the new document. The entry `mongo-one-operation-per-field` covers this for every update method.
- These now fail with `ORM.OPERATION_UNSUPPORTED`: a `push`, `addToSet` or `pull` whose value has a key that starts with `$`, such as `{ $each: [...] }`; `pull` with a regular expression, or with a document that names a member by a dot path; and `pull` with a document from a list of JSON or BSON values, or of a custom codec. Set the whole field, or [replace the `upsert`](#replacing-an-upsert), because `updateFirst` alone inserts nothing.
- A `pull` of a value that a custom codec, such as one of an extension, stores as a regular expression, or a `pull` of a whole item that it stores as a document, now fails when a document matches and its list has items to compare. Before, MongoDB removed every item that matched the value. The error comes from the MongoDB driver, has no Prisma code, and contains `upsert() cannot apply pull to`. Set the whole field, or [replace the `upsert`](#replacing-an-upsert). A `pull` by a member that the codec stores as a document, such as `u.items.pull({ label })`, still works.
- A value that both `create` and `update` give is now sent twice in one command. An `upsert` of a document over about 8 MB can therefore exceed MongoDB's limit of about 16 MB for a command, and fails. [Replace the `upsert`](#replacing-an-upsert) in that case.
- A field or an embed relation can no longer be stored under the name `prisma_upsert_inserting`.

### Replacing an `upsert`

1. Send the change with `updateFirst`. For two operations on one field, which `updateFirst` refuses too, use `findOneAndUpdate` of the query builder (`db.query`) instead. Two that cannot share one update, such as `inc` and `mul`, need a second update: filter it on the `id`, and send it only when the first one found a document.
2. Only if it returned no document, call `create`. Give it the values of the `where` too, because only an `upsert` adds them by itself. For a list that the `where` searches for one item, give a list that contains the item.

For the query builder, the entry `mongo-one-operation-per-field` has an example and says how it differs from the ORM: among other things, it takes names and values as they are stored, fills no generated fields and knows no variants.

These are separate writes, not one atomic command. When two callers do this at once, both can call `create`. Without a unique index, both insert. With one, the second fails with code 11000: run both steps again. If the update finds no document again, the conflict is with a document that your `where` does not match, and the caller has to handle it.
