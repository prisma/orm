---
changes:
  - id: variant-upsert-refuses-other-variant-row
    summary: |
      In the SQL ORM client, `upsert()` on a collection narrowed with `variant(value)` to a variant stored in the base table, with no `where()` or `whereUnique()`, rejects with `ORM.MUTATION_ROW_MISSING` (`phase: 'read-back'`, with `variant`) when its conflict values are held by a row of another variant, and rolls its write back; it used to update that row and return it. An upsert on a variant now always reads its row back with a `SELECT` after the upsert statement, so a call that was one statement is now two, in a transaction.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.upsert\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"]upsert[''"]\]'
---

## `variant-upsert-refuses-other-variant-row`

The variants of a polymorphic model share its key, so the conflict values of an `upsert()` on a collection narrowed with `variant(value)` can be held by a row of another variant. The call used to update that row and return it. It now rejects with `ORM.MUTATION_ROW_MISSING`; the error's `meta` has `phase: 'read-back'` and `variant`, the name of the variant's model. The upsert and the read that finds no row of the variant run in one transaction, and the rejection rolls it back, so the row is left unchanged. A queryable that cannot open a transaction runs the two statements without one, so there the row is updated before the call rejects.

Two kinds of call do not reach this rejection:

- **`upsert()` on a variant stored in its own table** is refused with `ORM.OPERATION_UNSUPPORTED`, as before.
- **`upsert()` on a collection that also has `where()` or `whereUnique()`** rejects with `ORM.ARGUMENT_INVALID` (`problem: 'existing-row-outside-filter'`) before it writes, as `creates-honor-where` describes.

`detection` matches every file that calls `.upsert(` or reads `['upsert']`, MongoDB ORM calls included. It is that broad because the collection is often narrowed in another file. In each file it matches in an extension, its example projects or its test projects, find each `upsert()` of the SQL ORM client called on a collection narrowed with `variant(value)`, whether in one chain or through a variable, following the collection back to where it was made. For each such call, decide what it should do when a row of another variant holds its conflict values:

- **Fail.** Leave the call as it is. The error has `code` `ORM.MUTATION_ROW_MISSING` and `meta.variant`. It says that the upsert's row could not be read back as a row of the variant, which is what happens when a row of another variant holds the conflict values.
- **Update that row, as the call did before.** Keep the `upsert()`. When it rejects with that error, apply the same update through the model's collection without `variant()`, such as `db.orm.public.Task.where({ id: 1 }).updateFirst({ title: 'Dishes' })`. That call returns a row of the base model, or `null` when no row has the key.

Where the contract requires `db.returning`, an `upsert()` on a variant used to take its result from the upsert statement, unless its includes were loaded together with the row in one query. It now always reads the row back with a `SELECT` after the upsert. A call that was one statement is now two, in a transaction the ORM opens, or a savepoint inside `db.transaction(fn)`.

The MongoDB ORM is unchanged.
