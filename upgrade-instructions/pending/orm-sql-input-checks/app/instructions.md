---
changes:
  - id: builder-field-reads-refuse-unknown-columns
    summary: |
      In a `sql()` builder callback, reading a column the field argument does not have, as `f.missing` or `f.users.missing`, throws `ORM.COLUMN_UNKNOWN` at the read, and reading a column more than one joined table has, as `f.id`, throws `ORM.COLUMN_AMBIGUOUS`; both used to read as `undefined`.
  - id: raw-returns-refuses-unregistered-codec
    summary: |
      A raw projection whose `.returns(...)` names a codec id the client does not register, such as a misspelt `'pg/timestamptz@1'`, throws `RUNTIME.CODEC_DESCRIPTOR_MISSING` when the query is built; the column used to come back undecoded.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\.returns\(\s*[''"`]'
  - id: cursor-needs-order-by
    summary: |
      `cursor()` on an ORM collection with no `orderBy()` throws `ORM.ARGUMENT_INVALID`; the cursor used to be dropped, so the page started at the first row.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\.cursor\('
  - id: upsert-refuses-where
    summary: |
      In the SQL ORM client, `upsert()` on a collection filtered with `where()` or `whereUnique()` throws `ORM.ARGUMENT_INVALID`; the filter used to be ignored. The MongoDB ORM is unchanged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?![\s\S]*@prisma/orm-(?:family-)?mongo)[\s\S]*\.where(?:Unique)?\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)(?:\s*\.\w+\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\))*\s*\.upsert\('
  - id: shorthand-where-needs-equality
    summary: |
      Shorthand `where({ field: value })` accepts only `null` for a value-object field, or for a field whose codec cannot compare for equality, such as a Postgres `json` column; a value there no longer compiles, as it already threw `ORM.FILTER_UNSUPPORTED` when run.
  - id: explicit-pool-binding-is-checked
    summary: |
      `binding: { kind: 'pgPool', pool }` and `binding: { kind: 'pgClient', client }` are refused with `RUNTIME.BINDING_INVALID` when `pool` is not a `pg.Pool` or `client` is not a `pg.Client`, as the `pg` option already was; it used to fail later inside the driver.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - "kind:\\s*['\"]pg(?:Pool|Client)['\"]"
---

# Calls that used to ignore an input now refuse it

Each change below turns an input that was ignored, or that failed later with a less useful error, into an error at the call. Code that never hit these cases needs no change.

## `builder-field-reads-refuse-unknown-columns`

In a callback of the `sql()` query builder, such as `select('x', (f) => …)` or `where((f, fns) => …)`, the field argument `f` now throws when the code reads a column it does not have:

- `f.<column>` that no table in the query has throws `ORM.COLUMN_UNKNOWN`. Its message names the column and the tables in the query. Correct the column name.
- `f.<table>.<column>` that the table does not have throws `ORM.COLUMN_UNKNOWN` naming the table. Correct the column name, or read it from the table that has it.
- `f.<column>` that more than one joined table has throws `ORM.COLUMN_AMBIGUOUS`. Its `fix` lists the reads to choose from; write `f.<table>.<column>`, as `f.users.id`, or `f['user-profiles'].id` for a table name that is not a JavaScript identifier.

Code that tested a column's presence with `f.x !== undefined` or `f.x ?? …` gets the error instead of `undefined`; test the name against the table's columns instead. Awaiting `f`, `JSON.stringify(f)` and test matchers such as `expect(f)` do not throw.

## `raw-returns-refuses-unregistered-codec`

`fns.raw`…`.returns('<codec id>')` in a `select` throws `RUNTIME.CODEC_DESCRIPTOR_MISSING` when the codec id is not one the client registers, usually because it is misspelt or because the extension that provides the codec is not in the client's stack. Correct the id, or add the extension. A registered codec that needs type parameters, such as an enum codec, still gives the column no codec, as before.

## `cursor-needs-order-by`

`cursor({ … })` throws `ORM.ARGUMENT_INVALID` when the collection has no `orderBy()`. Its types already required an order, so this reaches only code that went around them. Call `orderBy()` on the columns the cursor values belong to before `cursor()`:

```ts
db.orm.Post.orderBy((p) => p.createdAt.desc()).cursor({ createdAt: last.createdAt }).limit(20);
```

## `upsert-refuses-where`

This applies to the SQL ORM client only: Postgres, MySQL, MariaDB and SQLite. In the MongoDB ORM (`@prisma/orm-mongo`), `where(…).upsert(…)` is how `upsert()` picks its document, and it is unchanged; leave those calls as they are. The detection skips a file that imports `@prisma/orm-mongo` or `@prisma/orm-family-mongo`, but not a file that receives a MongoDB client from elsewhere, so check which database the collection belongs to before changing a call.

In the SQL ORM client, `upsert({ create, update, conflictOn })` throws `ORM.ARGUMENT_INVALID` on a collection filtered with `where()` or `whereUnique()`, because it finds its row by the conflict columns and used to ignore the filter. Remove the `where()` or `whereUnique()`. Put the values that identify the row in `create`, and name their columns in `conflictOn`, whose values are not read:

```ts
// before
await db.orm.User.where({ email }).upsert({ create, update });
// after
await db.orm.User.upsert({ create: { ...create, email }, update, conflictOn: { email } });
```

`upsert()` on a single-table variant, as `db.orm.Task.variant('bug').upsert(…)`, is still accepted; only a `where()` filter is refused.

## `shorthand-where-needs-equality`

In `where({ field: value })` a value no longer compiles for a value-object field, or for a field whose codec cannot compare values for equality, such as a Postgres `Json` field stored as `json`. Such a call already threw `ORM.FILTER_UNSUPPORTED` when it ran. `null` is still accepted, as an `IS NULL` test. To filter a JSON field by equality, declare it `Json(storage: jsonb)`; to filter on a part of a value object, use a `where` callback.

## `explicit-pool-binding-is-checked`

`postgres({ binding: { kind: 'pgPool', pool } })` and `supabase({ binding: { kind: 'pgPool', pool } })` throw `RUNTIME.BINDING_INVALID` when `pool` is not a `pg.Pool`, and `binding: { kind: 'pgClient', client }` when `client` is not a `pg.Client`. The check is the one the `pg` option already used: the object must have the members of a pool (`totalCount`, `idleCount`, `waitingCount`) or of a client (`escapeIdentifier`, `escapeLiteral`). Pass a `pg.Pool` as `pool` and a `pg.Client` as `client`; a client passed as a pool, or the reverse, swaps the kind. A test that passes a plain object as a pool needs a real `pg.Pool`, or a fake with those members.
