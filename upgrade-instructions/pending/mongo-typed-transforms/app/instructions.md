---
changes:
  - id: mongo-typed-transforms
    summary: |
      On MongoDB, a data transform can now use any query of the typed query builder. Running a `migration.ts` now refuses a copy of a builder's command, and an insert whose check expects to find a document.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo/(?:(?:target/)?migration|target|family)["''])[\s\S]*?\b(?:dataTransform|encodeBsonValues)\s*\('
---

## `mongo-typed-transforms`

This applies to a project with MongoDB migrations. SQL migrations do not change.

**Do not run the `migration.ts` of a migration that a database has applied.** If its `check` reads with the typed query builder, or its `run` is a typed pipeline that ends in `$merge`, that writes another migration hash, as *Queries made with the typed query builder* in `mongo-migration-bson-values` says.

### Queries you can now use

`run` takes every query of the typed query builder: writes such as `updateMany`, and a pipeline that ends in `$out` or `$merge`. `check` takes every pipeline that only reads. 8.0.1 refused every write command and most stages, with `Unknown DML command kind` or `Unknown pipeline stage kind`.

- **A pending migration that 8.0.1 refused this way.** No database has applied it. Run its `migration.ts` with the new release, and commit what it writes.
- **A migration written with `rawUpdateMany` or `rawAggregate` instead.** It stays as it is. Keep `rawUpdateMany` with `{ bypassDocumentValidation: true }` where a write fills a new field before the validator change, because a typed write can't skip the old validator.
- **`upsertOne`.** 8.0.1 refuses a migration that has it, with `upsert must be removed`. Upgrade everyone who runs migrations, and the deploy, before you write one.

### What running a `migration.ts` now refuses

Both stop with `MIGRATION.INVALID_OPERATION_ENTRY`, and only when the file runs. What `ops.json` already holds is applied as before.

- **An insert whose check expects to find a document,** typed or raw. With the default, `expect: 'exists'`, the transform was skipped exactly when the document was missing. Add `expect: 'notExists'` to the check, and let it find the document that `run` inserts. For an insert of several documents, write one transform for each: with one check for all, a run that stopped after the first document would be skipped the next time, and the others would be missing. If an `upsertOne` was only meant to change documents that exist, write `updateOne`. Running the file refuses only a check with nothing but `match` and `limit` and no `filter` of its own, and for an upsert only one with the upsert's filter. So look at the other checks of transforms that insert yourself. If a database has applied the migration, leave its files as they are. It can lack the documents there although the migration counts as applied, so look, and insert them with a new migration.
- **A copy of a query of the query builder,** such as `{ ...plan, command: { ...plan.command } }`. 8.0.1 took one in a `check`, if it was a pipeline that it could read. Pass the query as the builder made it.
