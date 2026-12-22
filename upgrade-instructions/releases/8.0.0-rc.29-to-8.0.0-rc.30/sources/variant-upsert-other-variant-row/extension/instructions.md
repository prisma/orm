---
changes:
  - id: variant-upsert-refuses-other-variant-row
    summary: |
      In the SQL ORM client, `upsert()` on a collection narrowed with `variant(value)` to a variant stored in the base table rejects with the new code `ORM.VARIANT_KEY_CONFLICT` when its conflict values are held by a row of another variant, and leaves that row unchanged; it used to update that row and return it. Without `where()` or `whereUnique()`, it checks its row with a `SELECT` after the upsert, in a transaction, and is refused before it writes on a contract that does not require `conn.interactiveTransactions` (`ORM.CAPABILITY_MISSING`), on a queryable that cannot open a transaction (`ORM.OPERATION_UNSUPPORTED`, `reason: 'no-transaction'`), and, without `db.returning`, when a conflict value is null (`reason: 'null-conflict-value'`).
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.upsert\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"]upsert[''"]\]'
---

## `variant-upsert-refuses-other-variant-row`

The variants of a polymorphic model share its key, so the conflict values of an `upsert()` on a collection narrowed with `variant(value)` can be held by a row of another variant. The call used to update that row and return it. It now rejects with `ORM.VARIANT_KEY_CONFLICT`, and the row is left unchanged. The error's `meta` has `method` (`'upsert()'`), `model`, and `variant`, the variant's discriminator value.

- **Without `where()` or `whereUnique()`**, the upsert runs, then a `SELECT` in the same transaction checks that its row is a row of the variant, and the rejection rolls the upsert back.
- **With `where()` or `whereUnique()`**, the read before the upsert that finds the row its conflict values match rejects, before anything is written. A row of the variant outside the filter is still refused with `ORM.ARGUMENT_INVALID` (`problem: 'existing-row-outside-filter'`), as `creates-honor-where` describes.
- **`upsert()` on a variant stored in its own table**, which was refused with `ORM.OPERATION_UNSUPPORTED`, now works and writes both tables. It refuses another variant's key in the same way, and needs `db.returning`: without it, it is refused with `ORM.CAPABILITY_MISSING`.

Because of the check, an `upsert()` on a variant without a filter now runs one more statement than before, in a transaction the ORM opens, or a savepoint inside `db.transaction(fn)`. It needs that transaction, so it is refused before it writes, with the same `meta.variant` (with a filter, the filtered collection's refusals apply, without `meta.variant`):

- with `ORM.CAPABILITY_MISSING` on a contract that does not require `conn.interactiveTransactions`; add it to the contract's required capabilities. The facades' drivers provide it.
- with `ORM.OPERATION_UNSUPPORTED` (`reason: 'null-conflict-value'`) on a contract without `db.returning`, when a conflict value is null: the row cannot be read back by a null. Give the conflict column a value. An `upsert()` on a variant through a queryable built by hand without `transaction` is refused with `ORM.OPERATION_UNSUPPORTED` (`reason: 'no-transaction'`) before it writes; give the queryable a `transaction`.

`detection` matches every file that calls `.upsert(` or reads `['upsert']`, MongoDB ORM calls included. It is that broad because the collection is often narrowed in another file. In each file it matches in an extension, its example projects or its test projects, find each `upsert()` of the SQL ORM client called on a collection narrowed with `variant(value)`, whether in one chain or through a variable, following the collection back to where it was made. For each such call, decide what it should do when a row of another variant holds its conflict values:

- **Fail.** Leave the call as it is. The error has `code` `ORM.VARIANT_KEY_CONFLICT` and `meta.variant`. A call with `where()` that caught `ORM.ARGUMENT_INVALID` for this case must catch the new code.
- **Update that row, as a call without a filter did before.** Keep the `upsert()`. When it rejects with that error, apply the same update through the model's collection without `variant()`, keeping every `where()` condition of the original call and adding one on the conflict values, such as `db.orm.public.Task.where({ tenantId }).where({ id: 1 }).updateFirst({ title: 'Dishes' })` for a call made with `where({ tenantId })`. Dropping the call's conditions could update a row the call was not allowed to reach, such as another tenant's. A call with `where()` used to refuse that row with `ORM.ARGUMENT_INVALID`; if that is what it should still do, choose **Fail**. The update returns a row of the base model, or `null` when no row matches.

The MongoDB ORM is unchanged.
