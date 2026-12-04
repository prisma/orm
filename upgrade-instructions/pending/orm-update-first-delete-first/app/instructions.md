---
changes:
  - id: orm-update-first-delete-first
    summary: |
      The ORM write that changes the first matching row is `updateFirst()`, and the one that removes it is `deleteFirst()`. They were `update()` and `delete()`. This applies to a collection of the SQL ORM client and of the MongoDB ORM (`db.orm...`), and to the parameter of a relation callback in the SQL ORM client. The old names still work and are deprecated. The SQL query builder's `update()` and `delete()` (`db.sql...`) keep their names. The detection matches `.update(` and `.delete(` calls, with or without space before the `(` and also in the optional form `.update?.(`, and `['update']` and `['delete']` lookups, so it also matches code that needs no change.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.(?:update|delete)\s*(?:\?\.\s*)?\('
        - '\[\s*[''"`](?:update|delete)[''"`]\s*\]'
---

# The ORM's single-row writes are `updateFirst()` and `deleteFirst()`

## `orm-update-first-delete-first`

`update()` and `delete()` on an ORM collection changed or removed one row, the first the filter matches, and returned it or `null`. They do the same under the names `updateFirst()` and `deleteFirst()`. Their arguments and results are unchanged. The old names still work, as deprecated names for the same methods: a call to `update()` or `delete()` compiles and does what a call to `updateFirst()` or `deleteFirst()` does, and an editor marks it as deprecated. So renaming the calls is not required for the upgrade; do it anyway, so that the code no longer uses deprecated names. The upgrade does require what the section "Other places that name the two methods" says about a custom collection class that overrides one of the two methods, a test double annotated as `MongoCollection<...>`, and code that compares an error.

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
  - `this` or `super` inside a method of a custom collection class, which is a class that extends `Collection` and is listed in the client's `collections` option, as in `this.where({ id }).update(data)`.
- The parameter of a relation callback.

A call such as `where`, `select`, `include`, `orderBy` or `variant` returns a collection, or the parameter's own kind of object, again. So `db.orm.public.User.select('id').where({ id }).update(...)` is a call on a collection, and `posts.where({ id: 1 }).update(...)` is a call on the parameter of a relation callback.

Leave these unchanged:

- The SQL query builder: `db.sql.public.users.update({ name }).where(...)` and `db.sql.public.users.delete().where(...)`, and the same on `tx.sql`.
- `updateAll()`, `updateAndCount()`, `deleteAll()` and `deleteAndCount()` on a collection, and `updateAll()` and `deleteAll()` on the parameter of a relation callback.
- The `update` key of `upsert({ create, update })`.
- `update` or `delete` on any other object, such as `delete` on a `Map` or `update` on a `node:crypto` hash.

### Steps

The type check does not find the calls, because the old names still compile. The search in step 1 finds them.

1. Search the project with the detection's two patterns, and rename each match that is on a collection or on the parameter of a relation callback. A type that looks the method up by name is renamed the same way: `Parameters<typeof users['update']>` becomes `Parameters<typeof users['updateFirst']>`.
2. Search the project for the places in the section "Other places that name the two methods" that the patterns do not find, and change each as its entry says. Search for `update` and `delete` written as member names (`update(`, `update<`, `update:`, `delete(`, `delete<`, `delete:`, also with a `?` or a space before the `(` or the `:`), the strings `'update'`, `'delete'`, `update()` and `delete()`, and Markdown files that show ORM calls.
3. Run the project's type check, and fix every error that names `update`, `delete`, `updateFirst` or `deleteFirst`. A project with no type check skips this step.
4. Run the project's tests.

### Other places that name the two methods

- An interface of your own that describes the methods your code calls on a collection, or a test double that stands in for a collection, such as `{ where: () => fake, update: vi.fn() }`: rename its `update` and `delete` members to `updateFirst` and `deleteFirst`. The exception is a double annotated with the type `MongoCollection<...>`, the type of a MongoDB collection: that type has all four members, so add `updateFirst` and `deleteFirst` to the double and leave `update` and `delete` in place.
- A custom collection class that overrides `update` or `delete`: rename the override, and each `super.update(...)` or `super.delete(...)` call inside it. On `Collection` the two old names are now accessors: `update` returns the object's own `updateFirst`, and `delete` its `deleteFirst`. So a method with one of the old names in a subclass does not compile (TS2426, `defines instance member accessor 'update', but extended class ... defines it as instance member function`), a call made by the old name runs the subclass's override of the new name, and an `updateFirst` override that still calls `super.update(...)` calls itself: it fails with a `RangeError`, or never returns when an `await` comes before the `super` call. The type check does not report that.
- A doc comment or a README sample that shows the ORM call: rename the method in it.
- Code or a test that compares the message or another property of an error: change the value it expects. The values below changed whichever name the code calls:
  - A message names the new methods. `update() nested mutation for relation "posts" requires where() on a to-many relation` is now `updateFirst() nested mutation for relation "posts" requires where() on a to-many relation`, and `disconnect() is only supported in update() nested mutations` is now `disconnect() is only supported in updateFirst() nested mutations`.
  - `meta.kind` of an `ORM.ARGUMENT_INVALID` or `ORM.OPERATION_UNSUPPORTED` error is the new name of the method called in a relation callback, and `meta.method` of an error is the new name of the collection method that was called. Each holds `'updateFirst'` or `'deleteFirst'` where it held `'update'` or `'delete'`.
  - `meta.operation` of `ORM.MUTATION_ROW_MISSING` holds `'updateFirst'` where it held `'update'`, and `meta.action` of `ORM.CAPABILITY_MISSING` holds `'updateFirst()'` where it held `'update()'`. Neither ever held the name of the delete.
  - `details.terminalName` of `RUNTIME.ANNOTATION_INAPPLICABLE` holds `'updateFirst'` or `'deleteFirst'`.
  - An error's `fix` property, a sentence that says how to correct the call, names `updateFirst` or `deleteFirst` where it named `update` or `delete`.
