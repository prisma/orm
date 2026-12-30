---
changes:
  - id: mongo-recorded-migrations
    summary: |
      On MongoDB, `prisma db migrate` records each migration as soon as it has finished, so after a stop the next run starts after the last recorded migration. 8.0.1 started at the first migration of the run again and could stop there on every later run. A database that 8.0.1 left in that state needs one correction by hand, before `prisma db migrate` runs there again with any release: until then, that command can delete documents, and no message says so.
    detection:
      glob: "**/migration.ts"
      matches:
        - '@prisma/orm-mongo/(?:target/)?migration'
---

## `mongo-recorded-migrations`

This applies to a project with MongoDB migrations. Below, "8.0.1" stands for that release (`8.0.1-ea.0` for the MongoDB packages) and the release candidates before it.

**Before `prisma db migrate` runs on any database, with 8.0.1 or a later release, ask the user** for each database: has a `prisma db migrate` of 8.0.1 ever stopped on it, or been killed?

- **No:** there is nothing to do, with one exception. If a `prisma db migrate` of any release was killed during its first run on a database without a contract signature, finished migrations can be unrecorded there, too. `db.prisma_signatures.findOne({ _id: 'app' })` in `mongosh` then answers `null`, although migrations have run. Keep every deploy from running `prisma db migrate` on it, and correct it as below. A killed run names no operation, so in step 1 find out with the user which migrations finished. If that stays unclear, don't write a signature.
- **Yes, and no run has finished the migration that stopped since:** keep every deploy from running `prisma db migrate` on it, and correct it as below. Running it again can delete documents, and no message says so. A later run that ended without an error is not enough: one with `--to` an earlier contract, or with nothing to run, leaves finished migrations unrecorded.
- **Yes, but a later run has finished the migration that stopped, too:** the database needs no correction, but that run repeated migrations that had finished. So it may have deleted documents or changed data twice, and both need a look:
  - If a migration drops a collection, and it or a later one uses the name again, each run after the first stop can have deleted what was there then, also documents that were written since that stop. So compare what is there now with the last backup from before each of these runs. In a backup from before the first stop, documents can still be under the old name, such as in `b` if a migration renames `b` to `a`; the backup's `a` is then the collection that was to be dropped. If documents are missing, or if there is no such backup, tell the user, and ask which to bring back.
  - If a migration has a data transform without a `check` that isn't safe to run twice, such as one with `$inc`, compare the data it changes with a backup from before the first stop. If it was changed twice, ask the user how to correct it.

To see which of the two it is, answer two questions for each run that stopped:

1. **Which migration stopped?** The output of the run names an operation, such as `Operation index.users.create(…) failed`. Look for that `id` in the `ops.json` of all migrations, because several can have the same one. Leave out:
   - each migration that the project didn't have yet when the run stopped. The name of its folder begins with the time at which it was planned, in UTC, and the Git history shows whether it was merged later than that;
   - each that `prisma migration log --db <url>` lists only with times before the stop, because it had finished by then. The log gives the times in UTC.

   If exactly one is left, that is the one. Two outputs name no operation. With `MIGRATION.SCHEMA_VERIFY_FAILED`, the run stopped in the last migration that it had to run at the time. With `target namespace exists`, it stopped at a rename whose new name was taken: look in the same way for a migration that renames a collection to a name the database has.

   If none or more than one is left, for example because somebody has deleted the migration since, or if an output is missing or a run was killed, stop and ask the user. Until this is clear, treat the database as one on which no run has finished the migration that stopped.
2. **Has a later run finished it?** Only if all of this is true:
   - `prisma migration log --db <url>` lists it with a time after the stop.
   - `prisma migration status --db <url>`, with the `--to` of the run that stopped if it had one, doesn't list it as pending.
   - The `storageHash` that `db.prisma_signatures.findOne({ _id: 'app' })` shows in `mongosh` is the `to` in its `migration.json`, or in that of a later migration. For the migration of an extension, `_id` is the name of its folder under `migrations/`.

The database needs no correction only if a later run has finished the migration of every run that stopped.

The new release stops by itself, with an error that starts with `Nothing was dropped:`, when a rename has already run and `b` is missing, or looks as if MongoDB made it for a write since: without a validator or an index, while `a` has a validator. Ask anyway, because it goes on and deletes the documents when `b` has got a validator or an index since, when `b` exists again and `a` has no validator, as with a contract read from a Prisma 6 schema, when a pending migration makes `b` before the rename, for which adding an index to it is enough, or when a later migration has created `a` anew instead of renaming `b` to it. 8.0.1 never stops by itself.

### Free a database that 8.0.1 stopped in a later migration

8.0.1 applied several pending migrations as one run and recorded them only at its end. When it stopped in the second or a later one, the ones before had finished, but the database's contract signature did not say so. So every later run, also of the new release, starts at the first of them again. That can do one of these:

- **Delete a collection's documents.** For example, the first migration drops `a`, and the second renames `b` to `a` and then stops at a unique index. The next run drops `a` again, now with every document that was in `b`.
- **Change data twice,** when a finished migration has a data transform without a `check`.
- **Stop on every run,** for example with `MIGRATION.PRECHECK_FAILED` and `That document has "b", a field the new validator does not name`.

Before you start, stop the application, because its old version still writes to `b`, and make a backup. Keep the older backups. Install the new release: every `prisma db migrate` below is run with it, since a stop of 8.0.1 would bring the same danger back.

If the run that stopped had `--to <ref>`, give the same `--to` to every `prisma migration status` and `prisma db migrate` below. Without it they show and take another route, and you could record a migration that never ran. If the runs had different ones, or nobody knows, stop and ask the user.

Don't use `prisma db update` on such a database, and `prisma db sign` only with the folder of a migration, as in step 4, also when `prisma migration status` or an error advises it. Both record a contract without running the data transforms that lead to it, and no later run makes up for them.

1. **Find the furthest migration in which a run stopped.** Look at the output of every `prisma db migrate` that failed on the database, for example in the deploy logs, except those whose migration a later run has finished, as above: a later run may have stopped earlier or later than the first. Find the migration of each as above. It has to be one that `prisma migration status --db <url>` (with the same `--to`) lists as pending. Below, "the migration that stopped" is the furthest of all these.

   Stop and ask the user if it isn't pending, if you can't tell which one it is, if an output is missing, or if a run was killed. If several migrations are left, such as two that both have `validator.users.update`, give the user what the database shows of these operations. For an index, that is whether it exists. For a validator, it is the one the collection has now, from `db.getCollectionInfos({ name: 'users' })[0].options.validator` in `mongosh`, and the one that each of these operations sets, under `execute[0].command.validator` in its `ops.json`. The two print differently, so compare the field names, their types and `required`. Don't decide by the validator alone: more than one operation can have set it.

   If you name a migration too early, a finished one runs again, which can delete documents. If you name one too late, an earlier one never runs.
2. **See where the documents are,** if a pending migration drops a collection `a` and it or a later one renames `b` to `a`. Look at both collections, and ask the user if you can't tell what they hold:

   | The documents that were in `b` | State | What to do |
   | --- | --- | --- |
   | are in `a`, and `b` doesn't exist | The rename ran. Nothing is lost. | Go on. |
   | are in `a`, and `b` exists too, with only a few, recent documents | Something has made `b` again since: a write of the old version of the application, or a pending migration. | If a pending migration names `b` after the rename, stop and ask the user. Otherwise ask which documents of `b` to keep, and copy them into `a`. Then rename `b` to an unused name. |
   | were copied from `a` into `b` by a migration that has run, or a script, and `b` holds about as many as `a` | `b` is a copy made on purpose, and the rename hasn't run. Nothing is lost. | Keep `b`. **Before any `prisma db migrate` runs again,** bring into `b` what changed in `a` since the copy, because the run can drop `a` without stopping, for example when `b` has an index. The application must not write to `a` from then on. Compare the two: new documents, changes and deletions. The number of documents doesn't show them. A document that is only in `b` was deleted from `a`, or written to `b` itself. If you can't tell which, or what is newer, stop and ask the user. Then correct the signature with steps 3 to 7, because each run repeats finished migrations until then. If the new release stops with `Nothing was dropped:` after that, rename `a` to an unused name. But if a pending migration reads or changes `a` before the drop, leave `a` where it is, and follow `MIGRATION.PRECHECK_FAILED` in the error reference. |
   | are still in `b` | The rename hasn't run. Nothing is lost. | If `a` exists although the migration that drops it has finished, rename it to an unused name, because the rename needs the name. Then go on. |
   | are in neither | A second run has dropped them. | Rename `a` and `b`, if they exist, to unused names. Have `b` restored from a backup made before the rename. If a finished migration made the rename, and not the one that stopped, rename `b` to `a` then, because no run does it any more. Ask the user which newer documents of the two to copy into it. What stopped the migration, such as a duplicate, is then back too. |

   Don't leave `a` and `b` both there after the rename ran: `prisma db migrate` doesn't always stop then, and can drop `a`. Before you record the finished migrations in step 4 or 5, every collection has to have the name at which the last finished migration ends. Documents that you copy or restore lack what the finished migrations changed in them, and no run makes those changes again, so make them by hand.

   Restoring the whole database instead loses every write since the backup. Take a backup from before the first run that stopped, because only there does the signature fit the data. Then go on at step 7.
3. **If the migration that stopped is the first pending one, the signature is right.** Go on at step 7.
4. **Record the finished migrations with `prisma db sign`, if it can.** It can't record `invariants`, and a policy can forbid it. So use it only if all of this is true, and otherwise go on at step 5 without trying it:
   - The migrations are the project's own, not an extension's.
   - `providedInvariants` is empty in the `migration.json` of every pending migration before the one that stopped.
   - `prisma migration status --db <url>` (with the same `--to`) lists no pending migration of an extension. `prisma db sign` signs the extensions, too, each at the end of its installed migrations, so it would record such a migration without running it.
   - `db.prisma_config.findOne()` in `mongosh` answers `null`, or `reconcile` is in its `policies.change`.

   Show the user the command, and let them agree first. Nobody else may run a Prisma command on this database meanwhile. `<last finished migration>` is the folder of the pending migration just before the one that stopped:

   ```bash
   prisma db sign <last finished migration> --no-advance-ref --db <url>
   ```

   It compares the database with the contract that this migration ends at, and records it. If it succeeds, go on at step 6. That doesn't show that the migration that stopped changed nothing: changed documents, for example, don't show in the comparison, so step 7 is needed all the same.

   After any refusal, go on at step 5. Often the migration that stopped has already changed something, such as a validator or the name of a collection. Don't follow the advice of a refusal here: `prisma db update` skips data changes, and `prisma db migrate` runs the finished migrations again.
5. **Otherwise record them by hand.** One wrong value makes a finished migration run again, or skips one, so collect three values first:
   - `storageHash`: `from` in the `migration.json` of the migration that stopped. It is the contract the finished migrations led to.
   - `profileHash`: `profileHash` in `migrations/snapshots/<storageHash>/contract.json`.
   - `invariants`: every entry of `providedInvariants` in the `migration.json` of each pending migration before the one that stopped. Often there are none.

   Show the user the command below and the values, and let them agree. Nobody else may run a Prisma command on this database meanwhile. In `mongosh`, connected to the database, look at the present signature:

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

6. **Check it.** `prisma migration status --db <url>` (with the same `--to`) now lists the migration that stopped as the first pending one. It doesn't show a forgotten invariant, which would make a later deploy ask for that data change a second time, so compare `invariants` in `db.prisma_signatures.findOne({ _id: 'app' })` with `providedInvariants` of the finished migrations. Every one of these has to be there, and it can hold others from earlier migrations, which stay. If one is missing, add it before you go on.
7. **Finish the migration that stopped.** Two kinds of operation in it can change again what they changed already, so look for them first.
   - **`dropCollection`,** when the same migration uses the name again. If the migration also fills `b` from `a`, as a copy with `$out` does, that copy runs again too, and from a missing `a` it empties `b`: before anything else, it needs a `check` that finds the documents of `a` missing in `b`. Add it only if no database has finished the migration, and otherwise stop and ask the user. If it drops `a` and has already renamed `b` to `a`, rename the collection back, with `db.a.renameCollection('b')` in `mongosh`; the run then renames it again. If it has made further renames since, such as `c` to `b`, undo those first, the last one first. If it has created `a` anew, stop and ask the user: running it deletes what is in `a`.
   - **A data transform that isn't safe to run twice,** because it would change the data twice, or overwrite newer values. Without a `check` it runs again as a whole. With one, it runs again if it stopped part way, and then its `run` changes every document that its own filter finds, also those changed already. So it needs both: a `check` that finds only the documents still to change, and a filter in its `run` that leaves out those changed already. Add what is missing only if no database has finished the migration, and otherwise go around the migration, as below. If nothing in a document shows whether the transform has changed it, as after `$inc` on a field that was there before, stop and ask the user.

   Then fix what stopped it: the documents the output names, or the migration itself. After `MIGRATION.SCHEMA_VERIFY_FAILED`, its operations don't lead to the contract it ends at: they have to make what the output lists as missing or different, which is a change of the migration, too.

   Change the migration only if no database has finished it: edit its `migration.ts`, keep the contract it ends at, and run the file with `node`. Look at each database with `prisma migration status --db <url>`, and go by the contract it is at, not by the mark "applied" alone: the mark is missing after a correction as in step 4 or 5, `prisma db sign` or `prisma db update`. So a migration counts as finished when it has the mark, or when it isn't listed as pending and leads to the contract the database is at or comes before it. One marked `pending, runs again` has run there before, so it counts, too. If a database has finished it, or nobody can tell, leave its files as they are, and go around it with a new migration that has the change: the Prisma 8 skill says how, in `references/deployed-migrations.md` under "Go around a migration that a database has applied".

   Then run `prisma db migrate --db <url>`, with the same `--to`. If you went around a migration and that section gave you a ref for its route, use `--to` with that ref instead, from now on and on every database. Operations whose check shows they already ran, such as a rename, are skipped. At the end, count the documents: neither `prisma migration status` nor `prisma db verify` shows lost ones. Then start the new version of the application.

The collections you renamed to unused names stay, and `prisma db verify` lists them. When the user has checked the documents and no longer needs them, drop them. Until then, don't run `prisma db update` on this database: no contract has these collections, so it drops them, and under the policy `data-loss-permitted` without a question.

`prisma migration log` will not list the migrations you recorded this way, and `prisma migration status` shows them without "applied".
