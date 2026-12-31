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

- **No:** check the database as `mongo-missing-indexes` in this upgrade says, because two deploys at the same time can leave out an index without any stop. There is nothing else to do, with one exception: if a `prisma db migrate` of any release was killed during its first run on a database without a contract signature, finished migrations can be unrecorded there, too. `db.prisma_signatures.findOne({ _id: 'app' })` in `mongosh` then answers `null`, although migrations have run. Keep every deploy from running `prisma db migrate` on it, and correct it as below. A killed run names no operation, so in step 1 find out with the user which migrations finished. If that stays unclear, don't write a signature.
- **Yes, and no run has finished the migration that stopped since:** keep every deploy from running `prisma db migrate` on it, and correct it as below. Running it again can delete documents, and no message says so. A later run that ended without an error is not enough: one with `--to` an earlier contract, or with nothing to run, leaves finished migrations unrecorded.
- **Yes, but a later run has finished the migration that stopped, too:** the signature needs no correction. But an index may be missing: check the database as `mongo-missing-indexes` in this upgrade says. Look for lost documents all the same, as the next paragraph says.

**If any `prisma db migrate` ran on the database after a stop, look for lost and changed documents,** also if that run stopped, too, and before you correct anything: each such run repeated migrations that had finished.

- If a migration drops a collection, and it or a later one uses the name again, each run after the first stop can have deleted what was there then, also documents that were written since that stop. So compare what is there now with the last backup from before each of these runs. In a backup from before the first stop, documents can still be under the old name, such as in `b` if a migration renames `b` to `a`; the backup's `a` is then the collection that was to be dropped. If documents are missing, or if there is no such backup, tell the user, and ask which to bring back.
- If a migration has a data transform that isn't safe to run twice, such as one with `$inc`, compare the data it changes with a backup from before the first stop. A `check` doesn't always prevent the second time, because a later migration can have made it match again. If it was changed twice, ask the user how to correct it.

To see which of the two it is, answer two questions for each run that stopped:

1. **Which migration stopped?** The output of the run names an op, such as `Operation index.users.create(…) failed`. Look for that `id` in the `ops.json` of all migrations, because several can have the same one. Leave out:
   - each migration that the project didn't have yet when the run stopped. `createdAt` in its `migration.json` is the time at which it was planned, in UTC and with seconds, which the name of its folder lacks. One that was planned before the stop can have come later, too, for example from another branch: the Git history of the deployed branch shows when it was merged;
   - each that `prisma migration log --utc --db <url>` lists only with times before the stop, because it had finished by then, unless `prisma migration status` marks it `pending, runs again`. Without `--utc`, the log gives local times.

   If exactly one is left, that is the one. Two outputs name no op. With `MIGRATION.SCHEMA_VERIFY_FAILED`, the run stopped in the last migration that it had to run at the time. With `target namespace exists`, it stopped at a rename whose new name was taken: look in the same way for a migration that renames a collection to a name the database has.

   If none or more than one is left, or if an output is missing or a run was killed, stop and ask the user. Until this is clear, treat the database as one on which no run has finished the migration that stopped. If none is left, somebody may have deleted the migration since. A sign of that is a folder in `migrations/snapshots/` whose name no `migration.json` has as `from` or `to`, and no file in `migrations/app/refs/` as `hash`. Then go on at [If the migration that stopped was deleted](#if-the-migration-that-stopped-was-deleted).
2. **Has a later run finished it?** Only if all of this is true:
   - `prisma migration log --utc --db <url>` lists it with a time after the stop, which has to be in UTC, too.
   - `prisma migration status --db <url>`, with the `--to` of the run that stopped if it had one, doesn't list it as pending.
   - The `storageHash` that `db.prisma_signatures.findOne({ _id: 'app' })` shows in `mongosh` is the `to` in its `migration.json`, or in that of a later migration. For the migration of an extension, `_id` is the name of its folder under `migrations/`.

The signature needs no correction only if a later run has finished the migration of every run that stopped.

The new release stops by itself, with an error that starts with `Nothing was dropped in this contract space:`, when a rename has already run and `b` is missing, or looks as if MongoDB made it for a write since: without a validator or an index, while `a` has a validator. It doesn't see every case, so don't rely on it: the [error reference](https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.PRECHECK_FAILED) names those that it doesn't see. 8.0.1 never stops by itself.

### Free a database that 8.0.1 stopped in a later migration

8.0.1 applied several pending migrations as one run and recorded them only at its end. When it stopped in the second or a later one, the ones before had finished, but the database's contract signature did not say so. So every later run, also of the new release, starts at the first of them again. That can do one of these:

- **Delete a collection's documents.** For example, the first migration drops `a`, and the second renames `b` to `a` and then stops at a unique index. The next run drops `a` again, now with every document that was in `b`.
- **Change data twice,** when a finished migration has a data transform that isn't safe to run twice, also with a `check` that matches again.
- **Stop on every run,** for example with `MIGRATION.PRECHECK_FAILED` and `That document has "b", a field the new validator does not name`.

Before you start, stop the application, because its old version still writes to `b`, and make a backup. Keep the older backups. Install the new release: every `prisma db migrate` below is run with it, since a stop of 8.0.1 would bring the same danger back.

If the run that stopped had `--to <ref>`, give the same `--to` to every `prisma migration status` and `prisma db migrate` below. Without it they show and take another route, and you could record a migration that never ran. If the runs had different ones, or nobody knows, stop and ask the user.

Compare the file of that ref, `migrations/app/refs/<ref>.json`, with the one in Git at the time of the stop, and for each extension `migrations/<extension>/refs/head.json`, too. `hash` and the entries of `invariants` have to be the same. If one is missing, a finished migration can stay unrecorded. If there is one more, `prisma migration status` can list a data-only migration that was not on the route of the run, and the steps below would record it although it never ran.

- **If the ref differs or is gone,** leave it as it is, and make a new one for the correction, with the `hash` and each entry of `invariants` from the time of the stop. Look first with `prisma migration ref list` which refs there are: if one is called `correction`, take a name that no ref has, here and in all steps below, because these commands would change that ref and then delete it. Never take an entry out of the ref itself, because a deploy in between would skip that data change:

  ```bash
  prisma migration ref set correction <hash>
  prisma migration ref invariant add correction <invariant>
  ```

  Use `--to correction` in all steps below, and delete the ref at the end of step 8 with `prisma migration ref delete correction`. If one of the commands is refused, for example because the contract is no longer in the migration graph, stop and ask the user. A later deploy with the ref of the project runs what was added to it since. If that data change belongs to a contract that the database has passed by then, the deploy refuses with `MIGRATION.NO_INVARIANT_PATH`, and its output says how to write a migration that provides it.
- **If the `head.json` of an extension differs or is gone,** stop and ask the user.

Don't run `prisma db migrate` before step 8, `prisma db update` at all except with `--dry-run`, or `prisma db sign` other than with the folder of a migration, as in step 5, also when `prisma migration status` or an error advises it. `prisma db migrate` would run finished migrations again. The other two record a contract without running the data transforms that lead to it, and no later run makes up for them.

1. **Find the furthest migration in which a run stopped.** Look at the output of every `prisma db migrate` that failed on the database, for example in the deploy logs, except those whose migration a later run has finished, as above: a later run may have stopped earlier or later than the first. Find the migration of each as above. It has to be one that `prisma migration status --db <url>` (with the same `--to`) lists as pending. Below, "the migration that stopped" is the furthest of all these.

   Stop and ask the user if it isn't pending, if you can't tell which one it is, if an output is missing, or if a run was killed. If several migrations are left, show the user what each of these ops would set or create, from its `ops.json`, and what the database has of it now.

   Each pending migration before it has to have been in the project when the run stopped, as in question 1. If one came later, it has not run: stop and ask the user.

   If you name a migration too early, a finished one runs again, which can delete documents. If you name one too late, an earlier one never runs.
2. **See where the documents are,** if a pending migration drops a collection `a` and it or a later one renames `b` to `a`. If `b` doesn't exist, and a pending migration before that rename renames another collection `x` to `b`, read `x` for `b` in this whole step, and don't create `b`, because the rename needs the name. If you have to restore the collection from a backup, give it the name at which the last finished migration ends, which can be `b`. Look at both collections, and ask the user if you can't tell what they hold:

   | The documents that were in `b` | State | What to do |
   | --- | --- | --- |
   | are in `a`, and `b` doesn't exist | The rename ran. Nothing is lost. | Go on. But if the migration that stopped has made two renames, `x` to `b` and then `b` to `a`, first undo the second one, with `db.a.renameCollection('b')` in `mongosh`. Otherwise its next run fails at the first one, because `x` is missing. With `b` there, the run skips it, and makes the second one again. |
   | are in `a`, and `b` exists too, with only a few, recent documents | Something has made `b` again since: a write of the old version of the application, or a pending migration. | If a pending migration names `b` after the rename, stop and ask the user. Otherwise ask which documents of `b` to keep, and copy them into `a`. Then rename `b` to an unused name. |
   | are still in `b` | The rename hasn't run. Nothing is lost. | If `a` exists although the migration that drops it has finished, rename it to an unused name, because the rename needs the name. Then go on. |
   | are in neither | A second run has dropped them. | Rename `a` and `b`, if they exist, to unused names. Have `b` restored from a backup made before the rename. If a finished migration made the rename, and not the one that stopped, rename `b` to `a` then, because no run does it any more. Ask the user which newer documents of the two to copy into it. What stopped the migration, such as a duplicate, is then back too. |

   If a pending migration renames a third collection `c` to `b` after `b` was renamed to `a`, look at what both hold. If `a` holds the documents that were in `b`, and `b` those that were in `c`, nothing is lost. If `c` exists again then, ask which of its documents to keep, copy them into `b`, and rename `c` to an unused name, unless a pending migration renames another collection to `c`; then ask the user. Then undo those renames that the migration that stopped has made, the last one first: if it made both, `db.b.renameCollection('c')`, then `db.a.renameCollection('b')` in `mongosh`. If MongoDB refuses because an index build is still running on the collection, wait until it has ended, and rename then. Without undoing them, its next run finds both names taken, and is refused. Leave the renames that a finished migration has made. But if `a` holds the documents that were in `c`, a second run has dropped those of `b`: change nothing, and ask the user, because `b` has to come from a backup, and the documents in `a` belong in `b`.

   If a migration that has run, or a script, filled `b` on purpose, often as a copy of `a`, `b` holds about as many documents as the collection it was copied from, the rename hasn't run, and nothing is lost. If `a` holds documents that were in `b` and are missing there now, the rename did run before `b` was filled: stop and ask the user. Otherwise keep `b`. **Before any `prisma db migrate` runs again,** stop the application's writes to `a` and to the collection that `b` was copied from, and bring into `b` what changed in that one since the copy: new documents, changes and deletions, which the number of documents doesn't show. If you don't know which one that is, or can't tell what is newer, stop and ask the user. Then look whether `a` holds documents that are needed and that `b` lacks, also ones that were written to `a` after the rename: the run can drop `a` without stopping. If it does, stop and ask the user, or back them up first, and bring them into the collection after the run, as `MIGRATION.PRECHECK_FAILED` in the error reference says. Then go on at step 3. If the new release stops with `Nothing was dropped in this contract space:` after that, rename `a` to an unused name, with the application still stopped, or, if a pending migration reads or changes `a` before the drop, leave it and follow `MIGRATION.PRECHECK_FAILED` in the error reference.

   Don't leave `a` and `b` both there after the rename ran, except where a finished migration has renamed `c` to `b`, as above: `prisma db migrate` doesn't always stop then, and can drop `a`. Before you record the finished migrations in step 5 or 6, every collection has to have the name at which the last finished migration ends. Documents that you copy or restore lack what the finished migrations changed in them, and no run makes those changes again, so make them by hand.

   Restoring the whole database instead loses every write since the backup. Take a backup from before the first run that stopped, because only there does the signature fit the data. Then go on at step 8.
3. **If the migration that stopped is the first pending one, the signature is right.** Go on at step 8. The first pending one is the pending migration whose `from` in its `migration.json` is the signature's `storageHash`, or `null` if there is no signature. If several have it, one that also ends at this contract comes first: if that is another one than the migration that stopped, go on at step 4. If several of them also end at this contract, stop and ask the user. Don't go by the order in the output of `prisma migration status`: its graph has the oldest migration at the bottom, and its last lines have another order.
4. **Check the indexes of the finished migrations.** 8.0.1 took an index as finished while MongoDB was still building it. If that build failed later, MongoDB removed the index, and once the migration is recorded no run creates it again. So look at each collection for which a migration before the one that stopped has a `createIndex` in its `ops.json`, under the name it has now if a later operation renamed it. In `mongosh`, for a collection `users`:

   ```js
   db.users
     .aggregate([{ $collStats: { storageStats: {} } }])
     .toArray()
     .map(({ shard, storageStats }) => ({
       shard,
       building: storageStats.indexBuilds,
       finished: Object.keys(storageStats.indexSizes).filter((name) => !storageStats.indexBuilds.includes(name)),
     }));
   ```

   While `building` names an index, wait and run it again. Then `finished` has to list every index these migrations create and no later operation drops, on a sharded cluster in the answer of each shard. If one is missing, its build failed, for a unique index usually because documents hold the same value. Ask the user how to repair the documents, and create the index with the name, keys and options in the `ops.json`, such as `db.users.createIndex({ email: 1 }, { name: 'email_1', unique: true })`.
5. **Record the finished migrations with `prisma db sign`, if it can.** It can't record `invariants`, and a policy can forbid it. So use it only if all of this is true, and otherwise go on at step 6 without trying it:
   - The migrations are the project's own, not an extension's.
   - `providedInvariants` is empty in the `migration.json` of every pending migration before the one that stopped.
   - `prisma migration status --db <url>` (with the same `--to`) lists no pending migration of an extension. `prisma db sign` signs the extensions, too, each at the end of its installed migrations, so it would record such a migration without running it.
   - `db.prisma_config.findOne()` in `mongosh` answers `null`, or `reconcile` is in its `policies.change`.

   The command is refused if the migration that stopped has already changed something that the contract before it describes otherwise, such as a validator, which `prisma migration plan` often puts first. Then step 6 has to follow. So show the user this command and the one of step 6 with its values, and let them agree to both at once. Nobody else may run a Prisma command on this database meanwhile. `<last finished migration>` is the folder of the pending migration just before the one that stopped:

   ```bash
   prisma db sign <last finished migration> --no-advance-ref --db <url>
   ```

   It compares the database with the contract that this migration ends at, and records it. If it succeeds, go on at step 7. That doesn't show that the migration that stopped changed nothing: changed documents, for example, don't show in the comparison, so step 8 is needed all the same.

   After any refusal, go on at step 6. Don't follow the advice of a refusal here: `prisma db update` skips data changes, and `prisma db migrate` runs the finished migrations again.
6. **Otherwise record them by hand.** One wrong value makes a finished migration run again, or skips one, so collect three values first:
   - `storageHash`: `from` in the `migration.json` of the migration that stopped. It is the contract the finished migrations led to.
   - `profileHash`: `profileHash` in `migrations/snapshots/<storageHash>/contract.json`.
   - `invariants`: every entry of `providedInvariants` in the `migration.json` of each pending migration before the one that stopped. Often there are none, and then the list below stays empty: `[]`.

   Show the user the command below and the values, and let them agree, unless they did so in step 5. Nobody else may run a Prisma command on this database meanwhile. In `mongosh`, connected to the database, look at the present signature:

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

7. **Check it.** `prisma migration status --db <url>` (with the same `--to`) now lists the migration that stopped as the first pending one, as step 3 defines it. `migration status` doesn't show a forgotten invariant, which would make a later deploy ask for that data change a second time, so compare `invariants` in `db.prisma_signatures.findOne({ _id: 'app' })` with `providedInvariants` of the finished migrations. Every one of these has to be there, and it can hold others from earlier migrations, which stay. If one is missing, add it before you go on.
8. **Finish the migration that stopped.** First check the indexes of all recorded migrations, as `mongo-missing-indexes` in this upgrade says for a pending migration, also those of the migrations you recorded in step 5 or 6. Two kinds of operation in the migration that stopped can change again what they changed already, so look for them next.
   - **`dropCollection`,** when the same migration uses the name again. If the migration also fills `b` from `a`, as a copy with `$out` does, that copy runs again too, and from a missing `a` it empties `b`: before anything else, it needs a `check` that finds the documents of `a` missing in `b`. Add it only if no database has finished the migration, and otherwise stop and ask the user. If it drops `a` and has already renamed `b` to `a`, rename the collection back, with `db.a.renameCollection('b')` in `mongosh`; the run then renames it again. If it has made further renames since, such as `c` to `b`, undo those first, the last one first. Leave out each that you undid in step 2. If it has created `a` anew, stop and ask the user: running it deletes what is in `a`.
   - **A data transform that isn't safe to run twice,** because it would change the data twice, or overwrite newer values. Without a `check` it runs again as a whole. With one, it runs again if it stopped part way, and then its `run` changes every document that its own filter finds, also those changed already. So it needs both: a `check` that finds only the documents still to change, and a filter in its `run` that leaves out those changed already. Add what is missing only if no database has finished the migration, and otherwise go around the migration, as below. If nothing in a document shows whether the transform has changed it, as after `$inc` on a field that was there before, stop and ask the user.

   Before you run `prisma db migrate`, settle the collations of indexes, if one of these entries of this upgrade applies to the project: `mongo-text-and-2d-index-collation`, `mongo-equal-indexes-by-collation` or `mongo-default-collation-indexes`. Where they tell you to run `db migrate` on this database, that is the run at the end of this step. Don't change a `migration.ts` to fit an index made by hand.

   Then fix whatever else stopped it: the documents the output names, or the migration itself. Ask the user before you change or delete a document. Of two duplicates, for example, only they can say which to change, and to what. Put the old value into the filter of the change, as for the signature above, such as `{ _id: …, name: 'ada' }`, so that a change by somebody else in between is not overwritten. After `MIGRATION.SCHEMA_VERIFY_FAILED` for another reason than such an index, its ops don't lead to the contract it ends at: they have to make what the output lists as missing or different, which is a change of the migration, too.

   Change the migration only if no database has finished it: edit its `migration.ts`, keep the contract it ends at, and run the file with `node`. Look at each database with `prisma migration status --db <url>`, and go by the contract it is at, not by the mark "applied" alone: the mark is missing after a correction as in step 5 or 6, `prisma db sign` or `prisma db update`. So a migration counts as finished when it has the mark, or when it isn't listed as pending and leads to the contract the database is at or comes before it. One marked `pending, runs again` has run there before, so it counts, too. If a database has finished it, or nobody can tell, leave its files as they are, and go around it with a new migration that has the change: the Prisma 8 skill says how, in `references/deployed-migrations.md` under "Go around a migration that a database has applied".

   Then run `prisma db migrate --db <url>`, with the same `--to`. On your development database, leave out `--db`, or add `--advance-ref db`: otherwise the `db` ref stays at the old contract, and the next `prisma migration plan` starts there. If you went around a migration and that section gave you a ref for its route, use `--to` with that ref instead, from now on and on every database. Ops whose check shows they already ran, such as a rename, are skipped. At the end, `prisma migration status` has to say `Up to date`. It doesn't show lost documents or data that was changed twice, and neither does `prisma db verify`. So count the documents, and compare the data that the transforms of the finished migrations change with what it should be. If you used `--to correction` or the folder of a restored migration, run `prisma db migrate` now with the `--to` that the deploys use, or without one if they use none, and start the application only once that has finished. Then start the new version of the application.

Don't run `prisma db update` on this database before the user has looked at everything that `prisma db verify` lists under `Schema warnings`. No contract has these collections and indexes, so `prisma db update` plans to drop them: the collections you renamed to unused names, and also any other that the contract doesn't know, such as one that a script filled. It drops an index without a question, and under the policy `data-loss-permitted` a collection, too. `prisma db update --dry-run` shows what it would drop. When the user has checked the documents in the renamed collections and no longer needs them, drop those.

`prisma migration log` will not list the migrations you recorded this way, and `prisma migration status` shows them without "applied".

### If the migration that stopped was deleted

`prisma migration status` can then say `Up to date`, although the migration that stopped, and those that finished before it, have changed the database. Ask the user which of the two they want, and keep every deploy from running `prisma db migrate` on the database until it is done:

- **Restore the migration.** Bring its folder back from Git unchanged, with the folders of deleted migrations before it and their contracts in `migrations/snapshots/`. Then go through the steps above, from step 1, with one of these targets for every `prisma migration status` and `prisma db migrate`:
  - **If the migration belongs to an extension,** the same `--to` as the run that stopped, or none if it had none. The folder of an extension's migration is no target: `--to` chooses only where the application's migrations lead, and those of an extension always run to the contract that `migrations/<extension>/refs/head.json` names. Compare that file with the one in Git at the time of the stop. If it is gone, has another `hash` or not exactly the same `invariants`, or if `prisma migration status` doesn't list the restored migration as pending, stop and ask the user. Do the same if it shows no path for the application, or lists a migration of the application that leads back to an earlier contract, because the application can have moved on since.
  - **If the migration is the application's, and the run that stopped had `--to <ref>`,** the same `--to <ref>`. If the ref has changed since the stop or is gone, make a new one, as said above, and use that.
  - **If the migration is the application's, and the run had no `--to`, or one that names no ref,** `--to <its folder>`, because the project's contract may not lead there any more.

  Don't use the folder when the run had a ref: a folder requires no data change. So `prisma migration status` doesn't list a finished data-only migration that the ref requires, it stays unrecorded, and a later deploy to the ref runs it a second time, or refuses with `MIGRATION.NO_INVARIANT_PATH`. If the project's contract is another one after the run, and no migrations in the project lead there, plan one to it from there. If some do, they are the way: a second, shorter one would skip their data changes.
- **Leave it deleted.** No run undoes what it has changed, so this is work by hand:

  1. Find the contract that the deleted migration started from, which is the `from` in its `migration.json`: in Git, or from the user. A contract in `migrations/snapshots/` that no `migration.json` names is usually the one it ended at, and not this one. If it stays unclear, stop.
  2. Look for migrations that start and end at this contract, and whose `providedInvariants` are missing in `invariants` of the signature. One of them has finished if it was in the project when the run stopped, as in question 1, and the ref that the run went to required its invariant, which the Git history of `migrations/app/refs/` shows. If both are true, record it with step 6, where the contract is the one that you found, and check it as in step 7. If you can't tell, stop and ask the user.
  3. Compare the contract with the `storageHash` in the signature. If the signature is at that contract or a later one, no other finished migration is unrecorded, and the signature needs no further correction. If it is at an earlier one, the pending migrations that lead up to that contract have finished, if each of them was in the project when the run stopped, as in question 1. If one came later, it has not run: stop and ask the user. Record the finished ones with steps 2 and 4 to 7, and leave out what these say of the migration that stopped. In step 6, `storageHash` is the contract that you found. If one of these migrations was deleted, too, restore it first, or stop and ask the user.
  4. Look for what the deleted migration has left behind. `prisma db verify --db <url>` lists what doesn't fit the contract that the project has now, such as a validator, so it also lists what a pending migration still has to change. Under `Schema warnings` it lists what no contract has. An index can be missing, too, because its build failed: check the database as `mongo-missing-indexes` in this upgrade says. It never shows changed documents, so read the deleted migration in Git, or ask the user what it did. Show the user each difference, and let them judge what to change by hand in `mongosh`. Don't follow the advice of the output to use `prisma db update`.
  5. Read each pending migration. It starts from a contract before the changes of the deleted one, so it can drop a collection that now holds renamed documents, or change data a second time. If one does, don't allow deploys, and ask the user.
  6. Look for lost and changed documents, as said above for a database on which a run followed a stop. Allow deploys again only when the user has settled each point.
