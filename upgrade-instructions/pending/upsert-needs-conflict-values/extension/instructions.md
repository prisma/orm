---
changes:
  - id: upsert-refuses-create-without-conflict-value
    summary: |
      In the SQL ORM client, `upsert()` now refuses, before any statement runs, a `create` that gives no value for a field of its conflict key (the `conflictOn` fields, or the primary key without `conflictOn`), with `ORM.ARGUMENT_INVALID` (`problem: 'row-cannot-conflict'`). Such a call inserted another row each time instead of updating one.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.upsert\s*(?:\?\.)?\('
        - '\[[\x27"]upsert[\x27"]\]'
---

## `upsert-refuses-create-without-conflict-value`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `upsert()` of the SQL ORM client and check the `create` values of its conflict key: the fields named in `conflictOn`, or the primary key when `conflictOn` is left out. The call is refused when one of them:

- is `null`, or may be `null` when the call runs, in a single-field key or in any part of a compound key;
- is left out, when it has no default or is an auto-increment number.

A field left to any other default is accepted, since its value can match a row, as `@default(1)` does. A default that is new for every row, such as `uuid()` or `gen_random_uuid()`, is accepted too but never matches one: fix such a call the same way.

For each such call:

1. **If it should update an existing row,** give the field a value that is not null, or name in `conflictOn` another unique key whose fields `create` gives values for. A common case is an `upsert()` that leaves out both `conflictOn` and an auto-increment `id`: add the key that identifies the row, such as `conflictOn: ['email']`.
2. **If the value can be missing,** handle that case before the call. To insert a row each time, as the call did before, use `create()` for it.

Calls that ran before with a null conflict value may have left duplicate rows. Check the table for them.

Leave the MongoDB ORM's `where(…).upsert(…)` as it is: it has no `conflictOn`.
