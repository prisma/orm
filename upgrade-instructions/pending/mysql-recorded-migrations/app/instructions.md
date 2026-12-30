---
changes:
  - id: mysql-recorded-migrations
    summary: |
      On MySQL and MariaDB, `prisma db migrate` records each migration as soon as it has finished, so after a stop the next run starts after the last recorded migration. 8.0.1 started at the first migration of the run again, which can delete rows, or stop there on every later run. A database that 8.0.1 left in that state needs one correction by hand, before `prisma db migrate` runs there again with any release: until then, that command can delete rows, and no message says so.
    detection:
      glob: "**/migration.ts"
      matches:
        - '@prisma/orm-(?:mysql|mariadb)/migration'
---

## `mysql-recorded-migrations`

This applies to a project with MySQL or MariaDB migrations. Below, "8.0.1" stands for that release (`8.0.1-ea.0` for the MySQL and MariaDB packages) and the release candidates before it.

**Before `prisma db migrate` runs on any database, with 8.0.1 or a later release, ask the user** for each database: has a `prisma db migrate` of 8.0.1 ever stopped on it, or been killed?

- **No:** there is nothing to do.
- **Yes, and no run has finished there since:** keep every deploy from running `prisma db migrate` on it, and correct it as below. Running it again can delete rows, and no message says so.
- **Yes, but a later run finished:** the database needs no correction, but that run may have deleted rows. If a migration drops a table or a column, and it or a later one uses the name again, compare what is there now with a backup from before the run that finished. If rows or values are missing, ask the user which to bring back.

### Free a database that 8.0.1 stopped in a later migration

8.0.1 applied several pending migrations as one run and recorded them only at its end. MySQL and MariaDB commit each change of the schema at once. So when a run stopped in the second or a later migration, the ones before had finished, but the database's contract signature did not say so, and every later run, also of the new release, starts at the first of them again. That can do one of these:

- **Delete rows.** For example, the first migration drops table `a`, and the second renames `b` to `a` and then stops at a unique constraint. The next run drops `a` again, now with every row that was in `b`. The same happens with columns.
- **Stop on every run,** for example at an index on a column that a later migration has dropped: `Key column 'nick' doesn't exist in table`.

Before you start, stop the application and make a backup. Keep the older backups. Install the new release: every `prisma` command below is run with it, since a stop of 8.0.1 would bring the same danger back.

Don't use `prisma db update` on such a database, and `prisma db sign` only with the folder of a migration, as in step 4, also when `prisma migration status` or an error advises it. Both record a contract without running the data changes that lead to it, and no later run makes up for them.

If the run that stopped had `--to <ref>`, give the same `--to` to every `prisma migration status` and `prisma db migrate` below. Without it they show and take another route, and you could record a migration that never ran. If the runs had different ones, or nobody knows, stop and ask the user.

1. **Find the furthest migration in which a run stopped.** Look at the output of every `prisma db migrate` that failed since the last one that finished, for example in the deploy logs: a later run may have stopped earlier or later than the first. Each output names an operation, such as `Operation unique.a.a_slug_key failed`. Look for that `id` in the `ops.json` of the migrations that `prisma migration status --db <url>` (with the same `--to`) lists as pending. An output with `MIGRATION.SCHEMA_VERIFY_FAILED` names none: that run stopped in the last migration it had to apply. Below, "the migration that stopped" is the furthest of all these.

   Stop and ask the user if no pending migration, or more than one, has an operation with that `id`, if an output is missing, or if a run was killed, and show them what the database has of what these migrations create, rename and drop. If you name a migration too early, a finished one runs again, which can delete rows. If you name one too late, an earlier one is never applied.
2. **See where the rows are,** if a pending migration drops a table `a` and it or a later one renames `b` to `a`. Look at both, and ask the user if you can't tell what they hold. For columns, do the same:

   | The rows that were in `b` | State | What to do |
   | --- | --- | --- |
   | are in `a`, and `b` doesn't exist | The rename ran. Nothing is lost. | Go on. |
   | are still in `b` | The rename hasn't run. Nothing is lost. | Go on. |
   | are in neither | A second run has dropped them. | Have `b` restored from a backup made before the rename. What stopped the migration, such as a duplicate, is then back too. |
   | anything else, such as both tables with rows | Somebody has written to one since, or changed it by hand. | Stop and ask the user which rows to keep. |

   After you restored `b`, "the migration that stopped" is the one with the rename. If a migration between the drop and the rename changed `b`, those changes are missing in the backup, and no run makes them again: make them by hand.
3. **If the migration that stopped is the first pending one, the signature is right.** Go on at step 7.
4. **Record the finished migrations with `prisma db sign`, if it can.** Use it only if all of this is true, and otherwise go on at step 5 without trying it:
   - The migrations are the project's own, not an extension's, and `prisma migration status --db <url>` (with the same `--to`) lists no pending migration of an extension. `prisma db sign` signs the extensions, too, and would record such a migration without running it.
   - `providedInvariants` is empty in the `migration.json` of every pending migration before the one that stopped.
   - The change policy that `prisma migration status --db <url>` shows contains `reconcile`.

   Show the user the command, and let them agree first. Nobody else may run a Prisma command on this database meanwhile. `<last finished migration>` is the folder of the pending migration just before the one that stopped:

   ```bash
   prisma db sign <last finished migration> --no-advance-ref --db <url>
   ```

   It compares the schema with the contract that this migration ends at, and records it. If it succeeds, go on at step 6. After any refusal, go on at step 5: often the migration that stopped has already changed the schema. Don't follow the advice of a refusal here: `prisma db update` skips data changes, and `prisma db migrate` runs the finished migrations again.
5. **Otherwise record them by hand.** One wrong value makes a finished migration run again, or skips one, so collect three values first:
   - `core_hash`: `from` in the `migration.json` of the migration that stopped. It is the contract the finished migrations led to.
   - `profile_hash`: `profileHash` in `migrations/snapshots/<core_hash>/contract.json`.
   - `invariants`: a JSON list of text, such as `["orders-backfilled"]`. It holds everything that the present signature has in `invariants`, and every entry of `providedInvariants` in the `migration.json` of each pending migration before the one that stopped. Often it stays `[]`.

   Show the user the command below and the values, and let them agree. Nobody else may run a Prisma command on this database meanwhile. In the `mysql` or `mariadb` client, connected to the database, look at the present signature. For the migrations of an extension, `space` is the name of its folder under `migrations/`, here and below:

   ```sql
   SELECT core_hash, invariants FROM prisma_signatures WHERE space = 'app';
   ```

   If it returns a row, its `core_hash` has to be the `from` in the `migration.json` of the first pending migration. If it isn't, start again at step 1. If it is, change the row. The condition names the present `core_hash`, so that a change by somebody else in between is not overwritten:

   ```sql
   UPDATE prisma_signatures
   SET core_hash = '<core_hash>', profile_hash = '<profile_hash>', invariants = '<invariants>', signed_at = CURRENT_TIMESTAMP(3)
   WHERE space = 'app' AND core_hash = '<present core_hash>';
   ```

   If it changed no row, the signature has changed since: start again at step 1.

   If the `SELECT` returned no row, 8.0.1 had not finished any run on this database. Insert one. This fails when somebody else has written one in between; then start again at step 1.

   ```sql
   INSERT INTO prisma_signatures (space, core_hash, profile_hash, invariants, signed_at)
   VALUES ('app', '<core_hash>', '<profile_hash>', '<invariants>', CURRENT_TIMESTAMP(3));
   ```

6. **Check it.** `prisma migration status --db <url>` (with the same `--to`) now lists the migration that stopped as the first pending one. It doesn't show a forgotten invariant, so compare `invariants` in the row with `providedInvariants` of the finished migrations: every one has to be there.
7. **Finish the migration that stopped.** First look for operations in it that finished, but would run again and do harm:
   - **A `dropTable` or `dropColumn` whose name the same migration uses again.** If the migration drops `a` and has already renamed `b` to `a`, rename it back: ``RENAME TABLE `a` TO `b` ``, or for a column ``ALTER TABLE `t` RENAME COLUMN `a` TO `b` ``. The run then renames it again. If it has created `a` anew, stop and ask the user: running it deletes what is in `a`.
   - **A `rawSql` step that changes rows and has no postcheck.** If running it twice would change the rows twice, or overwrite newer values, stop and ask the user.

   Then fix what stopped it: the rows the output names, or the migration itself. After `MIGRATION.SCHEMA_VERIFY_FAILED`, its operations don't lead to the contract it ends at: they have to make what the output lists as missing or different, which is a change of the migration, too.

   An extension's migration isn't yours to change: change the database so that it fits, or ask the extension's author for a release that goes around it, and don't run `prisma db migrate` there until you have it. Change a migration of the project only if no database has applied it: edit its `migration.ts`, keep the contract it ends at, and run the file with `node`. Look at each database with `prisma migration status --db <url>`, and go by the contract it is at, not by the mark "applied" alone, which is missing after step 4 or 5, `prisma db sign` or `prisma db update`. One marked `pending, runs again` has been applied there before, so it counts, too. If a database has applied it, or nobody can tell, leave its files as they are, and go around it with a new migration that has the change: the Prisma 8 skill says how, in `references/deployed-migrations.md` under "Go around a migration that a database has applied".

   Then run `prisma db migrate --db <url>`, with the same `--to`. If you went around a migration and that section gave you a ref for its route, use `--to` with that ref instead, from now on and on every database. Operations whose check shows they already ran are skipped. At the end, count the rows: neither `prisma migration status` nor `prisma db verify` shows lost ones. Then start the new version of the application.

`prisma migration log` will not list the migrations you recorded this way, and `prisma migration status` shows them without "applied".
