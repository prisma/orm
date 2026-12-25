---
changes:
  - id: mongo-recorded-migrations
    summary: |
      On MongoDB, `prisma db migrate` records each migration as soon as it has finished, so after a stop the next run starts at the migration that stopped. 8.0.1 started at the first migration of the run again and could stop there on every later run. A database that 8.0.1 left in that state needs one correction by hand, before `prisma db migrate` runs there again with any release: until then, that command can delete documents, and no message says so.
    detection:
      glob: "**/migration.ts"
      matches:
        - '@prisma/orm-mongo/(?:target/)?migration'
---

## `mongo-recorded-migrations`

This applies to a project with MongoDB migrations. Below, "8.0.1" stands for that release (`8.0.1-ea.0` for the MongoDB packages) and the release candidates before it.

**Before `prisma db migrate` runs on any database, with 8.0.1 or a later release, ask the user:** did a `prisma db migrate` stop on one of the project's databases, and has none finished there since? If so, keep every deploy from running `prisma db migrate` on that database until it is corrected as below. Running it again can delete documents, and no message says so. If there is no such database, there is nothing to do.

### Free a database that 8.0.1 stopped in a later migration

8.0.1 applied several pending migrations as one run and recorded them only at its end. When it stopped in the second or a later one, the ones before had finished, but the database's contract signature did not say so. The new release reads the same signature, so it starts at the first of them again too. Running the finished migrations a second time can do one of these:

- **Delete a collection's documents.** This happens when a finished migration drops a collection, and the migration that stopped has since renamed another collection to that name, or created it anew. For example, the first drops `a`, and the second renames `b` to `a` and then stops at a unique index. The next run drops `a` again, now with every document that was in `b`. If that run has already happened, `a` and `b` are both missing, and the error says that the database has no collection `b`. Then the documents are gone: tell the user, and have `b` restored from a backup made before the first run that stopped, and then go on below.
- **Change data twice,** when a finished migration has a data transform without a `check`.
- **Stop on every run,** for example with `MIGRATION.PRECHECK_FAILED` and `That document has "b", a field the new validator does not name`.

`prisma migration status --db <url>` lists the pending migrations and changes nothing.

`prisma migration status` or an error may advise `prisma db sign` for such a database. Don't follow that. `db sign` compares only the schema, so it can record a migration whose data transform never finished. `prisma db migrate` then says "Already up to date", and the rest of the data change never runs.

1. **Find the migration in which the first failed run stopped.** Its output, for example in the deploy log, names an operation, such as `Operation index.users.create(…) failed`. Look for that operation's `id` in the `ops.json` of the migrations `prisma migration status` lists as pending. A later run may have stopped earlier than the first, so use the first one's output. If the first run stopped with `MIGRATION.SCHEMA_VERIFY_FAILED`, no operation is named: 8.0.1 checked the schema only after the last migration, so the last pending one is the one that stopped (with `--to`, the one that ends there).

   Several pending migrations can have an operation with the same `id`, such as `validator.users.update`. Then compare the validator the collection has now, `db.getCollectionInfos({ name: 'users' })[0].options.validator` in `mongosh`, with the one each of these operations sets in its `ops.json`, under `execute[0].command.validator`. The two print differently, so compare the field names, their types and `required`. If the collection has the validator of one of them, that operation ran, so the run stopped in the next migration that has this `id`. If it has none of theirs, it stopped in the first.

   If you don't have the output, or this doesn't settle it, stop and ask the user: naming a migration too late means that an earlier one is never applied.
2. **If it is the first pending migration, this database needs no correction.** Fix what stopped it and run `prisma db migrate`.
3. **Otherwise collect three values:**
   - `storageHash`: `from` in the `migration.json` of the migration that stopped. It is the contract the finished migrations led to.
   - `profileHash`: `profileHash` in `migrations/snapshots/<storageHash>/contract.json`.
   - `invariants`: every entry of `providedInvariants` in the `migration.json` of each pending migration before the one that stopped. Often there are none.
4. **Record the finished migrations.** Show the user the command and the values, and let them agree first. Nobody else may run a Prisma command on this database meanwhile. In `mongosh`, connected to the database, look at the present signature:

   ```js
   db.prisma_signatures.findOne({ _id: 'app' });
   ```

   For the migrations of an extension, `_id` is the name of its folder under `migrations/`, here and below.

   If it answers `null`, 8.0.1 had not finished any run on this database. Go on with `insertOne` below.

   Otherwise the signature's `storageHash` has to be the `from` in the `migration.json` of the first pending migration. If it isn't, start again at step 1. If it is, change the signature. The filter names the present `storageHash`, so that a change by somebody else in between is not overwritten:

   ```js
   db.prisma_signatures.updateOne(
     { _id: 'app', storageHash: '<present storageHash>' },
     {
       $set: { storageHash: '<storageHash>', profileHash: '<profileHash>', updatedAt: new Date() },
       $addToSet: { invariants: { $each: [/* '<invariant>', … */] } },
     },
   );
   ```

   If it answers `matchedCount: 0`, the signature has changed since: start again at step 1.

   If `findOne` answered `null`, insert a signature. This fails when somebody else has written one in between; then start again at step 1.

   ```js
   db.prisma_signatures.insertOne({
     _id: 'app',
     storageHash: '<storageHash>',
     profileHash: '<profileHash>',
     invariants: [/* '<invariant>', … */],
     updatedAt: new Date(),
   });
   ```

5. **Check it.** `prisma migration status --db <url>` now lists the migration that stopped as the first pending one. It doesn't show a forgotten invariant, which would make a later deploy ask for that data change a second time, so compare `invariants` in `db.prisma_signatures.findOne({ _id: 'app' })` with your list from step 3. If something differs, correct it before you go on.
6. **Finish.** Fix what stopped that migration: the documents the first run's output names, or the migration itself. If it stopped with `MIGRATION.SCHEMA_VERIFY_FAILED`, its operations don't lead to the contract it ends at: change them in its `migration.ts`, so that they make what the output lists as missing or different, and run the file with `node`. Then run `prisma db migrate --db <url>`. Operations whose check shows they already ran are skipped. In this one migration, a data transform without a `check` that had finished runs again: if that would change the data twice, first give it a `check` that finds only the documents still to change, and run its `migration.ts` with `node`. If nothing in a document shows whether the transform has changed it, as after `$inc` on a field that was there before, stop and ask the user.

`prisma migration log` will not list the migrations you recorded this way, and `prisma migration status` shows them without "applied".
