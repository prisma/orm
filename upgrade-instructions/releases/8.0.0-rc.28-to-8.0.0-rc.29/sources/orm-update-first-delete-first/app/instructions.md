---
changes:
  - id: orm-update-first-delete-first
    summary: |
      The ORM write that changes the first matching row is `updateFirst()`, and the one that removes it is `deleteFirst()`. They were `update()` and `delete()`. This applies to a collection of the SQL ORM client and of the MongoDB ORM (`db.orm...`), and to the parameter of a relation callback in the SQL ORM client. The old names are gone. The SQL query builder's `update()` and `delete()` (`db.sql...`) keep their names. The detection matches `.update(` and `.delete(` calls, with or without space before the `(` and also in the optional form `.update?.(`, and `['update']` and `['delete']` lookups, so it also matches code that needs no change.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.(?:update|delete)\s*(?:\?\.\s*)?\('
        - '\[\s*[''"`](?:update|delete)[''"`]\s*\]'
---

# The ORM's single-row writes are `updateFirst()` and `deleteFirst()`

## `orm-update-first-delete-first`

`update()` and `delete()` on an ORM collection changed or removed one row, the first the filter matches, and returned it or `null`. They do the same under the names `updateFirst()` and `deleteFirst()`. Their arguments and results are unchanged.

```ts
// Before
await db.orm.public.User.where({ id }).update({
  name: 'Ada',
  posts: (posts) => posts.where({ id: 1 }).update({ title: 'Draft' }),
});
await db.orm.public.User.where({ id }).delete();

// After
await db.orm.public.User.where({ id }).updateFirst({
  name: 'Ada',
  posts: (posts) => posts.where({ id: 1 }).updateFirst({ title: 'Draft' }),
});
await db.orm.public.User.where({ id }).deleteFirst();
```

In the sample, `posts: (posts) => ...` is a relation callback: a function given as the value of a relation field in the data of a write. Its parameter, `posts`, has `update()` and `delete()` for one related row, and they are renamed like the collection's.

The other forms:

| Before | After |
| --- | --- |
| `profile: (profile) => profile.update({ bio })` | `profile: (profile) => profile.updateFirst({ bio })` |
| `posts: (posts) => posts.where({ id: 1 }).delete()` | `posts: (posts) => posts.where({ id: 1 }).deleteFirst()` |
| `db.orm.users.where({ email }).update((u) => [u.loginCount.inc(1)])` (MongoDB) | `db.orm.users.where({ email }).updateFirst((u) => [u.loginCount.inc(1)])` |
| `db.orm.users.where({ email }).delete()` (MongoDB) | `db.orm.users.where({ email }).deleteFirst()` |

### Which calls to rename

Rename `update` and `delete` when the call is made on one of these:

- An ORM collection:
  - `db.orm.<Model>` or `db.orm.<namespace>.<Model>`, such as `db.orm.public.User`;
  - in MongoDB, `db.orm.<name>`, such as `db.orm.users`;
  - in the SQL ORM client, the same path on `tx.orm` inside a transaction;
  - a variable or a parameter that holds one of these;
  - `this` inside a method of a custom collection class, which is a class that extends `Collection` and is listed in the client's `collections` option, as in `this.where({ id }).update(data)`.
- The parameter of a relation callback.

A call such as `where`, `select`, `include`, `orderBy` or `variant` returns a collection, or the parameter's own kind of object, again. So `db.orm.public.User.select('id').where({ id }).update(...)` is a call on a collection, and `posts.where({ id: 1 }).update(...)` is a call on the parameter of a relation callback.

Leave these unchanged:

- The SQL query builder: `db.sql.public.users.update({ name }).where(...)` and `db.sql.public.users.delete().where(...)`, and the same on `tx.sql`.
- `updateAll()`, `updateAndCount()`, `deleteAll()` and `deleteAndCount()` on a collection, and `updateAll()` and `deleteAll()` on the parameter of a relation callback.
- The `update` key of `upsert({ create, update })`.
- `update` or `delete` on any other object, such as `delete` on a `Map` or `update` on a `node:crypto` hash.

### Steps

A project with no type check starts at step 4.

1. Run the project's type check. For each error `Property 'update' does not exist on type ...` or `Property 'delete' does not exist on type ...` (TS2339) on a collection or on the parameter of a relation callback, rename the method. The error is the same for a call and for a type that looks the method up by name: `Parameters<typeof users['update']>` becomes `Parameters<typeof users['updateFirst']>`.
2. Run the type check again, and repeat until it reports no such error. While a write still has its old name, the compiler cannot type the relation callbacks in its data, so it reports the calls inside them only after the write around them is renamed.
3. Fix every other compile error that names `update` or `delete` on one of these types. The section "Other places that name the two methods" lists what causes them.
4. Search the project with the detection's two patterns, and rename each match that is on a collection or on the parameter of a relation callback. The type check does not report these two:
   - a call on a value typed `any`;
   - a call in a JavaScript file the project does not type-check.

   In such code, look for an optional call on a collection, such as `collection.update?.(data)`. A plain call to the old name throws a `TypeError` when it runs. The optional call throws nothing: it evaluates to `undefined` and the write does not happen.
5. Search the project for the places in the next section that the type check and the patterns do not find: `update` and `delete` written as member names (`update(`, `update:`, `delete(`, `delete:`, also with a `?` or a space before the `(` or the `:`), the strings `'update'`, `'delete'`, `update()` and `delete()`, and Markdown files that show ORM calls.
6. Run the project's tests.

### Other places that name the two methods

- An interface of your own that describes the methods your code calls on a collection, or a test double that stands in for a collection, such as `{ where: () => fake, update: vi.fn() }`: rename its `update` and `delete` members to `updateFirst` and `deleteFirst`.
- A custom collection class that overrides `update` or `delete`: rename the override.
- A doc comment or a README sample that shows the ORM call: rename the method in it.
- Code or a test that compares the message or another property of an error:
  - A message names the new methods. `update() nested mutation for relation "posts" requires where() on a to-many relation` is now `updateFirst() nested mutation for relation "posts" requires where() on a to-many relation`, and `disconnect() is only supported in update() nested mutations` is now `disconnect() is only supported in updateFirst() nested mutations`.
  - `meta.kind` of an `ORM.ARGUMENT_INVALID` or `ORM.OPERATION_UNSUPPORTED` error names the method called in a relation callback, and `meta.method` of an error names the collection method that was called. Each holds `'updateFirst'` or `'deleteFirst'` where it held `'update'` or `'delete'`.
  - `meta.operation` of `ORM.MUTATION_ROW_MISSING` holds `'updateFirst'` where it held `'update'`, and `meta.action` of `ORM.CAPABILITY_MISSING` holds `'updateFirst()'` where it held `'update()'`. Neither ever held the name of the delete.
  - `details.terminalName` of `RUNTIME.ANNOTATION_INAPPLICABLE` holds `'updateFirst'` or `'deleteFirst'`.
  - An error's `fix` property, a sentence that says how to correct the call, names `updateFirst` or `deleteFirst` where it named `update` or `delete`.
