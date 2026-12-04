---
changes:
  - id: orm-update-first-delete-first
    summary: |
      The ORM write that changes the first matching row is `updateFirst()`, and the one that removes it is `deleteFirst()`. They were `update()` and `delete()`. This applies to `Collection` and `RelationMutator` of the SQL ORM client (`@prisma/orm-family-sql/orm-client`) and to `MongoCollection` of the MongoDB ORM (`@prisma/orm-family-mongo/orm`). The old names still work and are deprecated. A call to `RelationMutator`'s `update()` or `delete()` returns a value with `kind: 'updateFirst'` or `kind: 'deleteFirst'`, as a call by the new name does, and `orm()` refuses a contributed aggregate operation with one of the two new names. The SQL query builder's `update()` and `delete()` keep their names. The detection matches `.update(` and `.delete(` calls, with or without space before the `(` and also in the optional form `.update?.(`, and `['update']` and `['delete']` lookups, so it also matches code that needs no change.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.(?:update|delete)\s*(?:\?\.\s*)?\('
        - '\[\s*[''"`](?:update|delete)[''"`]\s*\]'
---

# The ORM's single-row writes are `updateFirst()` and `deleteFirst()`

## `orm-update-first-delete-first`

`update()` and `delete()` on an ORM collection changed or removed one row, the first the filter matches, and returned it or `null`. They do the same under the names `updateFirst()` and `deleteFirst()`. Their arguments are unchanged, and so are their results, except the `kind` in the last row of the table below. The old names still work, as deprecated names for the same methods: a call to `update()` or `delete()` compiles and does what a call to `updateFirst()` or `deleteFirst()` does, and an editor marks it as deprecated. So renaming the calls is not required for the upgrade; do it anyway, so that the code no longer uses deprecated names. The upgrade does require what the section "Other places that name the two methods" says about a class that overrides one of the two methods, a test double annotated as `MongoCollection<...>` or `RelationMutator<...>`, code that reads a `kind`, an aggregate operation, and code that compares an error.

```ts
// Before
await collection.where({ id }).update({
  name: 'Ada',
  posts: (posts) => posts.where({ id: 1 }).update({ title: 'Draft' }),
});
await collection.where({ id }).delete();

// After
await collection.where({ id }).updateFirst({
  name: 'Ada',
  posts: (posts) => posts.where({ id: 1 }).updateFirst({ title: 'Draft' }),
});
await collection.where({ id }).deleteFirst();
```

In the sample, `posts: (posts) => ...` is a relation callback: a function given as the value of a relation field in the data of a write. Its parameter is a `RelationMutator`, whose `update()` and `delete()` for one related row are renamed like the collection's.

| Before | After |
| --- | --- |
| `Collection`'s `update(data, configure?)` and `delete(configure?)` | `updateFirst(data, configure?)` and `deleteFirst(configure?)` |
| `RelationMutator`'s `update(data)` and `delete()` | `updateFirst(data)` and `deleteFirst()` |
| `MongoCollection`'s `update(dataOrCallback)` and `delete()` | `updateFirst(dataOrCallback)` and `deleteFirst()` |
| `{ kind: 'update', ... }` and `{ kind: 'delete', ... }`, the values `RelationMutator`'s two methods return | `{ kind: 'updateFirst', ... }` and `{ kind: 'deleteFirst', ... }` |

### Which calls to rename

Rename `update` and `delete` when the call is made on a `Collection`, a `MongoCollection` or a `RelationMutator`.

A call such as `where`, `select`, `include`, `orderBy` or `variant` returns the same kind of object again. So `collection.select('id').where({ id }).update(...)` is a call on a collection. In a relation callback, `posts.where({ id: 1 }).update(...)` and `task.variant('bug').update(...)` are calls on a `RelationMutator`. In its error messages the compiler calls what `where(...)` and `variant(...)` return there by other names, such as `FilteredRelationMutator`, `SingleRowRelationMutator` or `VariantRelationMutator`; treat them as `RelationMutator`.

Leave these unchanged:

- The SQL query builder: `sql.public.users.update({ name }).where(...)` and `sql.public.users.delete().where(...)`.
- `updateAll()`, `updateAndCount()`, `deleteAll()` and `deleteAndCount()` on a collection, and `updateAll()` and `deleteAll()` on a `RelationMutator`.
- The `update` key of `upsert({ create, update })`.
- `update` or `delete` on any other object, such as `delete` on a `Map` or `update` on a `node:crypto` hash.

### Steps

The type check does not find the calls, because the old names still compile. The search in step 1 finds them.

1. Search the package with the detection's two patterns, and rename each match that is on a `Collection`, a `MongoCollection` or a `RelationMutator`. A type that looks the method up by name is renamed the same way: `RelationMutator<Contract, 'Post'>['update']` becomes `RelationMutator<Contract, 'Post'>['updateFirst']`.
2. Search the package for the places in the section "Other places that name the two methods" that the patterns do not find, and change each as its entry says. Search for `update` and `delete` written as member names (`update(`, `update<`, `update:`, `delete(`, `delete<`, `delete:`, also with a `?` or a space before the `(` or the `:`), the strings `'update'`, `'delete'`, `update()` and `delete()`, and Markdown files that show ORM calls.
3. Run the package's type check, and fix every error that names `update`, `delete`, `updateFirst` or `deleteFirst`. A package with no type check skips this step.
4. Run the package's tests.

### Other places that name the two methods

- An interface of your own that declares the collection methods your code calls: rename its `update` and `delete` members to `updateFirst` and `deleteFirst`. Code that works with the collections of any contract, and so cannot use the typed `Collection`, has such an interface.
- A list of method names your code looks for on an object to decide whether it is a collection, such as `['where', 'first', 'update']`: rename the two names in it. The type check reports nothing for such a list. A collection still has the old names, so a list that is left as it is still works.
- A test double that stands in for a collection or a `RelationMutator`: rename its `update` and `delete` members. The exception is a double annotated with the type `MongoCollection<...>` or `RelationMutator<...>`: those types have all four members, so add `updateFirst` and `deleteFirst` to the double and leave `update` and `delete` in place.
- A class that extends `Collection` and overrides `update` or `delete`: rename the override, and each `super.update(...)` or `super.delete(...)` call inside it. On `Collection` the two old names are now accessors: `update` returns the object's own `updateFirst`, and `delete` its `deleteFirst`. So a method with one of the old names in a subclass does not compile (TS2426, `defines instance member accessor 'update', but extended class ... defines it as instance member function`), a call made by the old name runs the subclass's override of the new name, and an `updateFirst` override that still calls `super.update(...)` calls itself: it fails with a `RangeError`, or never returns when an `await` comes before the `super` call. The type check does not report that.
- Code that reads the `kind` of the value a relation callback returns, as in `mutation.kind === 'update'`: compare with `'updateFirst'` and `'deleteFirst'`. A call by the old name returns the new `kind` too.
- A doc comment or a README sample that shows the ORM call: rename the method in it.
- An aggregate operation your extension contributes, which becomes a method of every collection under the operation's name: `orm()` refuses a name a collection method already has, with `ORM.AGGREGATE_OPERATION_RESERVED`. It now refuses `updateFirst` and `deleteFirst` too, and still refuses `update` and `delete`. If your extension has an operation called `updateFirst` or `deleteFirst`, give it another name.
- Code or a test that compares the message or another property of an error: change the value it expects. The values below changed whichever name the code calls:
  - A message names the new methods. `update() nested mutation for relation "posts" requires where() on a to-many relation` is now `updateFirst() nested mutation for relation "posts" requires where() on a to-many relation`, and `disconnect() is only supported in update() nested mutations` is now `disconnect() is only supported in updateFirst() nested mutations`.
  - `meta.kind` of an `ORM.ARGUMENT_INVALID` or `ORM.OPERATION_UNSUPPORTED` error is the new name of the method called in a relation callback, and `meta.method` of an error is the new name of the collection method that was called. Each holds `'updateFirst'` or `'deleteFirst'` where it held `'update'` or `'delete'`.
  - `meta.operation` of `ORM.MUTATION_ROW_MISSING` holds `'updateFirst'` where it held `'update'`, and `meta.action` of `ORM.CAPABILITY_MISSING` holds `'updateFirst()'` where it held `'update()'`. Neither ever held the name of the delete.
  - `details.terminalName` of `RUNTIME.ANNOTATION_INAPPLICABLE` holds `'updateFirst'` or `'deleteFirst'`.
  - An error's `fix` property, a sentence that says how to correct the call, names `updateFirst` or `deleteFirst` where it named `update` or `delete`.
