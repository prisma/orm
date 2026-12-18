---
changes:
  - id: upsert-conflict-on-is-a-list
    summary: |
      In the SQL ORM client, `upsert()`'s `conflictOn` is now the list of the field names of the unique key to resolve conflicts on, such as `conflictOn: ['email']`, as `createAll()` and `createAndCount()` take it. It took field-to-value pairs, such as `conflictOn: { email: 'a@example.com' }`, and read only the field names: the row was always found by the `create` values. The object form is a type error and is refused at run time with `ORM.ARGUMENT_INVALID`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'conflictOn\s*:\s*\{'
  - id: conflict-on-names-one-unique-key
    summary: |
      In the SQL ORM client, `conflictOn` in `upsert()`, `createAll()`, `createAndCount()` and a nested `create()` must name exactly the fields of the primary key or of one unique constraint the contract declares, in any order. Part of a compound key, a field that is not unique, two keys at once, or a column only a unique index the contract does not declare covers is a type error, and is refused at run time with `ORM.ARGUMENT_INVALID`, which names the model's keys.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'conflictOn\s*:\s*\['
---

## `upsert-conflict-on-is-a-list`

In every file matched by `detection` in an extension, its example projects or its test projects, rewrite each `conflictOn` object of an `upsert()` call on the SQL ORM client as the list of its keys, in the same order, and drop the values:

- `conflictOn: { email: 'a@example.com' }` becomes `conflictOn: ['email']`.
- `conflictOn: { email }` becomes `conflictOn: ['email']`.
- `conflictOn: { tenantId: t, userId: u }` becomes `conflictOn: ['tenantId', 'userId']`.

The row is still found by the `create` values of those fields, so make sure `create` gives each of them. If a value in the old object differed from the one in `create`, the call already used the `create` value; the object's value was never read.

Leave the MongoDB ORM's `where(…).upsert(…)` as it is: it has no `conflictOn`.

## `conflict-on-names-one-unique-key`

Type-check the extension, its example projects and its test projects, and fix each `conflictOn` the compiler now refuses:

- Name all the fields of a compound key, not part of it.
- If the fields are unique in the database but the contract does not declare them unique, declare the unique constraint in the schema (`@unique`, or `@@unique([…])` for several fields), run `prisma contract emit`, and bring each database to the new contract as for any other change to the schema.
- If the fields are not unique, the database cannot resolve a conflict on them; name a key that is, or leave `conflictOn` out to use the primary key (`upsert()`) or any unique constraint (`createAll()` and `createAndCount()` with `onConflict: 'skip'`).

If the compiler reports nothing but the call is refused with `ORM.ARGUMENT_INVALID` when it runs, the contract's type is too wide to name its keys, such as a contract typed `Contract<SqlStorage>`: fix the list as above, from the keys the message names.
