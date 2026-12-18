---
changes:
  - id: upsert-conflict-on-is-a-list
    summary: |
      In the SQL ORM client, `upsert()`'s `conflictOn` is now the list of the field names of the key to resolve conflicts on, such as `conflictOn: ['email']`, as `createAll()` and `createAndCount()` take it. It took field-to-value pairs, such as `conflictOn: { email: 'a@example.com' }`, and read only the field names: the row was always found by the `create` values. The object form is a type error and is refused at run time with `ORM.ARGUMENT_INVALID`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?=[\s\S]*\.upsert\s*(?:\?\.)?\()[\s\S]*\bconflictOn\b'
  - id: conflict-on-names-one-conflict-target
    summary: |
      In the SQL ORM client, `conflictOn` in `upsert()`, `createAll()`, `createAndCount()` and a nested `create()` must name exactly the fields of one conflict target the contract declares, in any order: the primary key, a unique constraint, or a unique index over plain columns with no `where` condition. Part of a compound key, a field that is not unique, two keys at once, a field named twice, an empty list, or a column only an undeclared, partial or expression index covers is refused at run time with `ORM.ARGUMENT_INVALID`, which names the model's targets. Where the client's contract type names the model's keys, as the emitted `Contract` from `contract.d.ts` does, all but a field named twice are type errors too; where it does not, such as a client typed `Contract<SqlStorage>`, any field names compile and only the run-time check refuses them.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bconflictOn\b'
---

## `upsert-conflict-on-is-a-list`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `conflictOn` given to an `upsert()` of the SQL ORM client, whether written inline, in shorthand (`upsert({ create, update, conflictOn })`) or held in a variable, and rewrite the object as the list of its keys, in the same order, dropping the values:

- `conflictOn: { email: 'a@example.com' }` becomes `conflictOn: ['email']`.
- `conflictOn: { email }` becomes `conflictOn: ['email']`.
- `conflictOn: { tenantId: t, userId: u }` becomes `conflictOn: ['tenantId', 'userId']`.
- An object built elsewhere, such as a criterion also passed to `whereUnique()`, becomes the list of its field names where `upsert()` is called; keep the object for `whereUnique()`, which still takes one.

`detection` cannot see every case, so also run the type-check in `conflict-on-names-one-conflict-target`: it reports each `conflictOn` that is still an object in the code it checks, and that section's manual search covers the code it does not check.

The row is still found by the `create` values of those fields, so make sure `create` gives each of them. If a value in the old object differed from the one in `create`, the call already used the `create` value; the object's value was never read.

Leave the MongoDB ORM's `where(…).upsert(…)` as it is: it has no `conflictOn`.

## `conflict-on-names-one-conflict-target`

Type-check the extension, its example projects and its test projects, and fix each `conflictOn` the compiler now refuses. The type-check reports a JavaScript file only when the project includes it and either its `tsconfig.json` sets `checkJs` or the file starts with `// @ts-check`, and never one marked `// @ts-nocheck`; it also misses a call under `// @ts-ignore` or `// @ts-expect-error` and any file marked `// @ts-nocheck`. Search every JavaScript file not checked that way, and every such suppressed line or file, for `conflictOn`, and check it against the cases below by hand:

- **An object, such as `conflictOn: { email }` given to `upsert()`.** Rewrite it as the list of its keys, `conflictOn: ['email']`, as the first section describes.
- **A list held in a variable typed `string[]`.** The compiler cannot tell which fields it holds. Write the list inline in the call, or declare it with `as const`, such as `const emailKey = ['email'] as const`.
- **An empty list, `conflictOn: []`.** It is refused now. Leave `conflictOn` out instead: `upsert()` then resolves conflicts on the primary key, and `createAll()` and `createAndCount()` with `onConflict: 'skip'` skip on any unique key.
- **Part of a compound key.** Name all its fields.
- **Fields that are unique in the database but not declared unique in the contract**, such as a unique index created by hand. Declare the index in the schema as the database has it, so the database needs no change:
  1. In a Prisma schema, write `@@index([a, b], unique: true, map: "<the index's name in the database>")`. In a TypeScript contract, add `constraints.index([cols.a, cols.b], { unique: true, map: '<name of the index in the database>' })` to the model's `.sql(({ cols, constraints }) => ({ indexes: [...] }))`. List the fields in the index's column order. Do not also declare the fields unique (`@unique` or `@@unique`, or `.unique()` or `constraints.unique(...)`), which would add a second unique structure.
  2. Run `prisma contract emit`.
  3. Run `prisma db verify --schema-only` against each database that already has the index. Plain `prisma db verify` stops at the contract signature, which is still the old contract's; `--schema-only` checks only the live schema. It compares the index by its name, its uniqueness, its column order, its access method and its options; if it reports the index as different, change the declaration until it matches.
  4. In a project that keeps migrations, plan a migration for the change with `prisma migration plan` now, before any `prisma db sign`, so that a new database gets the index. The plan starts from the contract the `db` ref points at, and `prisma db sign` moves that ref to the new contract, after which the plan would find no change.
  5. Sign each database that already has the index for the new contract, before the next `prisma db migrate` runs against it: your own development database with `prisma db sign`, which also moves the `db` ref to the new contract, and every other database, such as staging or production, with `prisma db sign --no-advance-ref`, or with `--advance-ref <its ref>` where the project keeps a ref for each environment. If the database's change policy refuses it, run the same command with `--force`; ask the user before running `--force` against production. Never run `prisma db migrate` against a database that already has the index and is not yet signed for the new contract: the migration would try to create the index again and fail.
- **A partial or expression unique index.** It cannot be named in `conflictOn`, because the database needs its condition or expression to match it. Name another key, or write the statement with the raw lane.
- **Fields that are not unique.** The database cannot resolve a conflict on them. Name a key, or leave `conflictOn` out.

If the compiler reports nothing but the call is refused with `ORM.ARGUMENT_INVALID` when it runs, the contract's type is too wide to name its keys, such as a contract typed `Contract<SqlStorage>`, or the list names a field twice: fix the list from the keys the message names.
