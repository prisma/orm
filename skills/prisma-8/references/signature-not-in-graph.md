# Prisma 8 — The Database Is at a Contract This Checkout Does Not Know

> **Your change is live, and everything the other branch put on that database is still there.**

`db migrate` or a deploy refuses with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: the database's contract signature names a contract that no migration in `migrations/` starts or ends at. Most often another branch was deployed to that database and is not merged here. Older Composer releases print it as `MIGRATION_PATH_NOT_FOUND`, "no authored path from the database's current schema".

**Never reset or drop the database, and don't start with `db update`:** it drops what your contract does not have, such as the other branch's tables and rows.

Look at the error's title and `why` first (`summary` and `why` with `--json`), and decide by them. `meta` is only in the `--json` output, and `meta.missingMigrations` can be empty although a migration is missing. If all you have is an older Composer message, run `prisma db migrate --to <ref> --dry-run --db <url>`: it changes nothing and prints the full error. `<url>` is the database that refused. Take the first line that fits:

- **The code is `MIGRATION.PATH_UNREACHABLE`:** this page is not for it. The database's contract is known here, so follow the actions it prints, in order. An action that starts with "Only" is not the next step.
- **"The database has a migration that this checkout does not have":** follow *Bring the missing migration back*.
- **`why` says that a migration could not be read, or that an earlier release gave the contracts other hashes:** do what the error prints, and nothing from this page.
- **It names an extension space** (`meta.spaceId` is not `app`): install a version of the extension whose migrations include the database's contract (`prisma migration list --space <space>` lists them), or ask its maintainers.
- **`why` says "Another branch that is not merged here may have been deployed"**: the ledger could not be read or names no migration, so another branch may still be the cause. Look for one with `git fetch --all`, then `git log --all --source --oneline -- migrations/snapshots/<signed contract hash>`, and merge it as below. If git finds nothing, ask who deployed last, and run no recovery on this page until you know.
- **Anything else:** go to *When no migration is missing*.

## Bring the missing migration back

1. **Find the branch.** Run the two `git` commands the error prints.
   - It is another branch: go on with step 2.
   - It is the user's own branch: the checkout may only be behind. Go on with step 2, with the pushed copy as the branch.
   - Git finds nothing: **stop, and run no recovery on this page.** The migration may exist only in the folder of whoever deployed it. Ask the user who that was, and have them commit and push it. Go on at *The exception* only if they confirm that it was planned again or deleted on purpose.
2. **Merge what was deployed.** Later commits may be unfinished, and your deploy would release them.
   - `<commit>` is the newest one the search found that still has the migration's directory; if the migration changed on the way, the one whose `migration.json` has the database's contract as `to`. It has all that the database needs, unless the error says that the database was moved again after that migration: then a later commit may have the rest, so ask the owner which. List later commits with `git log --oneline <commit>..<branch>`.
   - If there are any, ask the branch's owner, through the user, which was deployed last, and merge up to that one: `git merge <last deployed commit>`. When you can't ask, merge up to `<commit>`, and tell the user which commits you left out: some may be live, and your deploy could take them away.
   - Once the branch is in `main`, merge `main` instead. If it isn't yet, ask the user whether to merge the branch or wait.
   - Keep both sides' changes in the contract source, then run `prisma contract emit`. It writes `contract.json` and `contract.d.ts` again, so conflicts in those two need no care.
3. **Plan your change again on top.** Skip this step when the error says the database is already at the target.
   - `prisma migration plan --from <missing migration> --name <name>`. If the merge brought migrations after that one, start from the last of them, or the deploy skips them.
   - Pass the statements your old plan had, such as `--backfill`. Use another name than your old migration's, or the plan can fail with `MIGRATION.DIR_EXISTS`.
   - Copy the data changes from your old `migration.ts` into the new one, then run `node <migration dir>/migration.ts`. A deploy reads what that writes, not the file.
   - If a ref other than `db` deploys to this database, point it at the new migration, and leave the other refs: `prisma migration ref set <ref> <migration dir>`. Without this step, the deploy is refused, or succeeds without your change.
   - If the deploy goes to no ref, to `db` or to a contract hash, deploy without `--to`, and leave it out of the check below. A Composer deploy goes to the ref its `targetRef` names.
   - Check the route: `prisma db migrate --to <ref> --dry-run --db <url>` lists only the migrations the merge brought and yours.
   - Conflicts in the ref files, and your old migration: `references/migration-review.md` § *Workflow — bring `main` into your branch*.
4. **Commit, then deploy.** If it is refused again, follow that error. A database whose policy permits only `db update` gets `prisma db update --to <ref> --dry-run --db <url>` in place of the route check and the deploy: run it without `--dry-run` only if it drops nothing anybody needs, and make your data changes by hand, because it runs none.
5. **Push the branch** if you may, otherwise ask the user to. Tell them to get both branches into `main` soon, or every other checkout meets the same refusal.

**The exception: the migration was planned again under another name, or deleted on purpose.** Its directory is still absent after you merged the branch that had it, or whoever deployed it confirms this. If it was planned again on a branch that is not merged here, merge that branch first, as in step 2. Do step 3 all the same, but plan from the newest migration on disk that the merge brought, because the missing one is not there. If it was planned again or deleted on your own branch, skip the plan: yours on disk already has the changes. Then use one of the recoveries below.

## When no migration is missing

`db update`, `db init` or `db sign` moved the database to a contract no migration ends at, or a migration it ran was planned again. The error advises one of the two recoveries below. You may know better:

- The database changes only through migrations: author migrations.
- The user says its history does not need to be kept, and the change policy permits `db update`: use `db update`.
- You don't know: ask.

## When the database's history does not need to be kept (local, development, staging, preview)

Reconcile it to the target with `db update`:

1. `prisma db update --db $DATABASE_URL --to <target> --dry-run`, and read every operation, above all every drop.
2. `db update` does not run data transforms or seed steps. When the error has no `meta.lastGraphHash`, the ledger cannot say which migrations it would skip: stop and ask a person. Otherwise read the data transforms of the migrations on disk between `meta.lastGraphHash` and the target (`prisma migration list`, then each one's `migration.ts`). The migrations in `meta.missingMigrations` already ran on this database, so never repeat them; read them, in ledger order (`prisma migration log`) from the git commits that held them, only to learn what the database already holds, since a migration on disk may be a new plan of one of them. If a missing migration's source cannot be recovered, stop and ask a person. For each on-disk transform whose data matters and whose work the database does not already hold:
   - if it moves data into a new column or table, create that column or table by hand and copy the data with SQL, the way the transform would;
   - if it inserts rows the application needs, insert them by hand.

   Run the dry run again. Go on only if it drops nothing anybody needs, on this branch or another.
3. `prisma db update --db $DATABASE_URL --to <target>`, answering the data-loss questions with `--delete` or `--rename` (`references/migrations.md` § *Answer the data-loss questions*).
4. Deploy again. The deploy finds the database at its target.

## When the database changes only through migrations (production)

Author migrations that bring it back onto the graph, and deploy them. The contract signature's contract is `<signed contract hash>`; the last graph contract is `meta.lastGraphHash`. When the error has no `lastGraphHash`, the ledger shows no contract the database applied that is still in the graph, or could not be read: check with `prisma migration log`, and if no applied contract is in the graph, stop and ask a person.

`migration plan --to` accepts only contracts already in the graph, so the database's contract goes through the contract source:

1. Commit or copy aside any uncommitted edits to the contract source; step 4 restores it from `HEAD`. Then put the contract the database is at into the contract source. Prefer the contract source as it was when the deleted migration was planned: find the commit with `git log --all --oneline -- migrations/snapshots/<signed contract hash>` and check out the contract source file from it. If git no longer has it, infer it from the database into a separate file, `prisma contract infer --db $DATABASE_URL --output ./inferred.prisma` (without `--output` it overwrites the contract source), then copy that file over the contract source.
2. `prisma contract emit`, and check that the emitted storage hash is `<signed contract hash>`. If it is not, stop and ask a person.
3. Plan a migration from the last graph contract to the database's contract: `prisma migration plan --from <lastGraphHash> --name rejoin_<database>`. Nothing will run it against this database; it only puts the database's contract in the graph. A fresh database could still run it, so copy the data transforms of every migration that `prisma migration log` shows after `<lastGraphHash>` and that is not on disk (`meta.missingMigrations`, when the error has it) into it, in ledger order, from the git commits that held them, and review them.
4. Restore the contract source (`git checkout HEAD -- <contract source>`; without `HEAD` git restores the version step 1 staged), run `prisma contract emit`, then plan from the database's contract to the target: `prisma migration plan --from <signed contract hash> --name <slug>`. A plan that loses data needs `--delete` or `--rename` (`references/migrations.md` § *Answer the data-loss questions*). Review it like any migration, and add data transforms for any data the deleted migration's replacement would have moved.
5. Check the route a new database would take. Path finding takes the shortest route, so if these two migrations make a shorter route from the last graph contract to the target than the main line, a new database would take it. Look at `prisma migration graph`; when they do, ask a person how to proceed.
6. Commit both migrations and deploy.

Do not `db sign` the database to a contract you inferred: that rewrites its signature without a migration, and a database whose change policy permits only migrations refuses it.
