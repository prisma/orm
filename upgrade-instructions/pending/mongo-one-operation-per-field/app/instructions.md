---
changes:
  - id: mongo-one-operation-per-field
    summary: |
      On MongoDB, an update callback that returns more than one operation on the same field, such as `[u.tags.push('a'), u.tags.push('b')]`, throws `ORM.ARGUMENT_INVALID` before anything is sent. With the same operator twice, only the last operation used to take effect, with no error. This applies to `updateFirst`, `updateAll`, `updateAndCount` and `upsert`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bupdate(?:First|All|AndCount)\s*\(\s*[^\s{)]'
        - '\bupsert\s*\('
---

## `mongo-one-operation-per-field`

This applies only to MongoDB. Look at each callback passed to `updateFirst`, `updateAll` or `updateAndCount`, or as `update` to `upsert`, also when it is a function defined elsewhere or builds its list in a loop or with conditions. Find the ones that can return two operations on one field. `u.tags` and `u('tags')` are the same field; `u('address.city')` and `u('address.zip')` are not.

First decide what the update should do. With the same operator twice, the old code did only the last operation, so the stored data may lack the others. With two different operators on one field, MongoDB already refused the update, except in some `upsert` calls, where the last one took effect.

- **Numbers.** Return one operation with the combined value: `[u.count.inc(1), u.count.inc(2)]` becomes `[u.count.inc(3)]`.
- **`set` twice.** Keep the last one, which is what was stored.
- **Several items added to a list.** Use the query builder, which adds them in one write:

```ts
// Before
await db.orm.users.where({ email }).updateFirst((u) => [u.tags.push('a'), u.tags.push('b')]);

// After
const runtime = await db.runtime();
await runtime.execute(
  db.query
    .from('users')
    .match((f) => f.email.eq(email))
    .updateOne((f) => [f.tags.push({ $each: ['a', 'b'] })]),
);
```

  `updateOne` changes one document, as `updateFirst` does; where the old code used `updateAll` or `updateAndCount`, use `updateMany`. The query builder takes the names fields are stored under, and does not fill fields that are generated on update, such as `updatedAt`.
- **Any other pair, such as `push` and `pull`.** Send two updates, one after the other. They are separate writes, so another client can read or change the document between them. If you know the whole new list, one `set` does it in one write.
