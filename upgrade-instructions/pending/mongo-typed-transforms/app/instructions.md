---
changes:
  - id: mongo-typed-transforms
    summary: |
      On MongoDB, `dataTransform` and `encodeBsonValues` return a promise, so code that reads or changes its result awaits it first. A data transform can now use any query of the typed query builder. An unchanged `migration.ts` whose check uses that builder writes another hash when it runs again.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo/(?:target/)?migration["''])[\s\S]*?\b(?:dataTransform|encodeBsonValues)\s*\('
        - '\.operations\b[\s\S]*\bmigrations/|\bmigrations/[\s\S]*\.operations\b'
---

## `mongo-typed-transforms`

This applies to a project with MongoDB migrations. SQL migrations do not change.

### `dataTransform` returns a promise

A `migration.ts` whose `operations` getter returns `dataTransform(…)` in its list, as the generated ones do, needs no change. Change only code that uses the result itself:

- **Code that changes the operation.** `{ ...dataTransform('fill', …), label: 'Mine' }` now gives an object without the operation's fields. Write `dataTransform('fill', …).then((operation) => ({ ...operation, label: 'Mine' }))`. When you put a query or a BSON value into it, return `encodeBsonValues({ ...operation, … })` from that function. Do this only in a migration that no database has applied, or that you do not run again.
- **Code that reads the operations of a migration,** such as a test: `const operations = await Promise.all(new MyMigration().operations);`.
- **Code that catches an error of `dataTransform`,** such as an unfilled placeholder. It is now a rejection, so `await` the call inside the `try`.

### `encodeBsonValues` returns a promise

This concerns only a project that already calls `encodeBsonValues`, for an operation assembled by hand. A list of `operations` takes the promise as it is. Code that reads or changes what it returns awaits it, or uses `.then((operation) => …)`. It also refuses a copy of a query of the query builder, such as `{ ...plan.command }`: pass the query as the builder made it.

### Do not run an applied migration's `migration.ts` again

When a `check` reads with the typed query builder, such as `query.from('users').match(…).build()`, or with an `AggregateCommand`, `ops.json` now holds the query as the pipeline MongoDB runs, and no longer the query's `resultShape`. The committed file still applies as it did. But running the unchanged `migration.ts` again writes another hash, and `prisma migration status` then no longer shows the migration as applied. If such a migration's `migration.json` or `ops.json` is damaged, restore it from version control.

### Queries you can now use

`run` takes every query of the typed query builder, writes such as `updateMany` and every pipeline stage. `check` takes every query that only reads, so no write, and no pipeline with `$out` or `$merge`. `db migrate` of 8.0.1 refused most of them, with `Unknown DML command kind` or `Unknown pipeline stage kind`.

- **A pending migration that 8.0.1 refused this way.** Run its `migration.ts` with the new release, and commit what it writes.
- **A new transform that inserts.** Write one `upsertOne` for each document. Its check has to expect nothing: `check: { source: …, expect: 'notExists' }`. With the default, the transform is skipped exactly when the document is missing.
- **A migration written with `rawUpdateMany` or `rawAggregate` instead.** It stays as it is.
- **`upsertOne`.** 8.0.1 refuses a migration that has it, with `upsert must be removed`. Upgrade everyone who runs migrations, and the deploy, before you write one.
