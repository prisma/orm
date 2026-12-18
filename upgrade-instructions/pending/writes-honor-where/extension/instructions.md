---
changes:
  - id: creates-honor-where
    summary: |
      In the SQL ORM client, `create()`, `createAll()`, `createAndCount()` and `upsert()` on a collection filtered with `where()` or `whereUnique()` now write only rows inside the filter. After the write they read the rows back with the filter in the same transaction, and throw `ORM.ARGUMENT_INVALID` (`problem: 'row-outside-filter'`) and roll the write back when one is outside it; the filter used to be ignored. `upsert()` after `where()` used to be refused and now works: it also refuses to update an existing row outside the filter (`problem: 'existing-row-outside-filter'`). A filtered write needs a primary key or a unique key on the table and a contract that requires `conn.interactiveTransactions`. It runs in a transaction and adds reads: one after a create, per batch of keys (per row on an MTI variant), and for an upsert one or two before the write and one after.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
  - id: creates-refuse-paging
    summary: |
      In the SQL ORM client, `create()`, `createAll()`, `createAndCount()` and `upsert()` on a collection with a limit, an offset, a cursor, `distinct()` or `distinctOn()` are refused with `ORM.ARGUMENT_INVALID`; they ignored them before. An order is still accepted.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
---

## `creates-honor-where`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `create()`, `createAll()`, `createAndCount()` or `upsert()` of the SQL ORM client called on a collection filtered with `where()` or `whereUnique()`, whether in one chain or through a variable or a query fragment that adds the filter. For each:

- **Check that the values it writes are inside the filter.** The filter does not fill in values: `db.orm.public.Project.where({ tenantId: 7 }).create({ name: 'Roadmap' })` does not set `tenantId`. Give every value the filter fixes, such as `create({ name: 'Roadmap', tenantId: 7 })`. A call that wrote rows outside the filter before now throws and writes nothing.
- **If the call is meant to write outside the filter,** call it on the collection without the filter, such as `db.orm.public.Project.create(...)`.
- **`upsert()` after `where()` was refused before.** It now runs. Where code worked around the refusal by calling `upsert()` on the unfiltered collection, leave it: that is still correct.
- **The table needs a primary key, or a unique constraint whose columns are all NOT NULL,** so the rows can be read back; a filtered write to a table with neither is refused with `ORM.ROW_IDENTITY_MISSING`. Write through the unfiltered collection instead.
- **The contract needs `conn.interactiveTransactions`.** A filtered write runs in an interactive transaction, so on a contract that does not require the capability it is refused with `ORM.CAPABILITY_MISSING`. Add `conn.interactiveTransactions` to the contract's required capabilities, as `transaction()` already needs.
- **On a contract without `db.returning`, as on MySQL and MariaDB,** a filtered `createAndCount()` of several rows whose keys the database generates is refused with `ORM.OPERATION_UNSUPPORTED`: give each row its key, or `create()` each row.

`detection` matches every file that calls one of these methods, MongoDB ORM calls included, because the filter is often added in another file: a scoped collection returned by a helper, held in a variable, or shaped by a fragment. For each call of the SQL ORM client, follow the collection it is called on back to where it was made, and check whether a `where()` or `whereUnique()` was applied on the way. Run the tests that cover these calls afterwards.

The MongoDB ORM is unchanged.

## `creates-refuse-paging`

Find each `create()`, `createAll()`, `createAndCount()` or `upsert()` of the SQL ORM client called on a collection with `limit()`, `offset()`, `cursor()`, `distinct()` or `distinctOn()` in an extension, its example projects or its test projects, and remove those calls from the chain before the write: they never changed what it wrote. As above, follow each call's collection back to where it was made, since the paging call may be in another file. Keep `where()`, `orderBy()`, `select()` and `include()`.
