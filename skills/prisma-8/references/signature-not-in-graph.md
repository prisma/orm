# Prisma 8 — The Database Is at a Contract This Checkout Does Not Know

> **Your change is live, and everything the other branch put on that database is still there.**

`db migrate` or a deploy refuses with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: the database's contract signature names a contract that no migration in `migrations/` starts or ends at. Most often another branch was deployed to that database and is not merged here. Older Composer releases print it as `MIGRATION_PATH_NOT_FOUND`, "no authored path from the database's current schema".

**Never reset or drop the database, and don't start with `db update`:** it drops what your contract does not have, such as the other branch's tables and rows.

Look at the error first:

- `meta.spaceId` is not `app`: the migrations are an extension's. Install a version of the extension whose migrations include the database's contract (`prisma migration list --space <space>` lists them), or ask its maintainers. The rest of this page is for the application's own migrations.
- `meta.missingMigrations` names a migration: follow *Bring the missing migration back*.
- It is empty: go to *When no migration is missing*.

## Bring the missing migration back

1. **Find the branch.** Run the two `git` commands the error prints.
   - The search names another branch: that is the one to merge.
   - It names the user's own branch: the checkout may only be behind, so pull.
   - It finds nothing: ask the user who deployed the migration. The branch may not be pushed, or this clone may not fetch it. When nobody can say, stop, and run no recovery.
2. **Merge it**, or `main` once the branch is merged there. Keep both sides' changes in the contract source, then run `prisma contract emit`. If the branch is not in `main` yet, ask the user which of the two to do. When you can't ask, merge the branch locally: that loses nothing and can be undone.
3. **Plan your change again on top.** Skip this step when the error says the database is already at the target. The deploy as a dry run (`prisma db migrate --to <ref> --dry-run`) prints the commands. If it finds nothing to do, the merge left the ref at the other branch's contract, and your change is not in it yet: plan it all the same.
   - Start from the last migration the merge brought: `prisma migration plan --from <migration dir> --name <name>`. A plan that starts earlier makes the deploy skip the migrations after it.
   - Use another name than your old migration's, or the plan can fail with `MIGRATION.DIR_EXISTS`.
   - Copy the data changes from your old `migration.ts` into the new one, then run `node <migration dir>/migration.ts`. A deploy reads what that writes, not the file.
   - If the deploy goes to a ref other than `db`, point it at the new migration: `prisma migration ref set <ref> <migration dir>`.
   - Conflicts in the ref files, and your old migration: `references/migration-review.md` § *Workflow — bring `main` into your branch*.
4. **Commit, then deploy.** If it is refused again, follow that error. A database whose policy permits only `db update` gets `prisma db update --to <ref> --dry-run` in place of the deploy: run it without `--dry-run` only if it drops nothing anybody needs, and make your data changes by hand, because it runs none.
5. **Push the branch** if you may, otherwise ask the user to. Tell them to get both branches into `main` soon: until then every other checkout meets the same refusal.

**The exception: the migration's directory is still absent after the merge.** Then it was planned again under another name, or deleted on purpose, on the branch that had it or on yours. Do step 3 all the same, so that the target has both sides' changes, then use one of the recoveries below.

## When no migration is missing

`db update`, `db init` or `db sign` moved the database to a contract no migration ends at, or a migration it ran was planned again. The error advises one of the two recoveries below: by the change policy the database records when that names one way, else by the one its ref declares, else by what changed the database last. You may know better:

- The database changes only through migrations: author migrations.
- The user says its history does not need to be kept, and the change policy permits `db update`: use `db update`.
- You don't know: ask.

## When the database's history does not need to be kept (local, development, staging, preview)

Reconcile it to the target with `db update`:

1. `prisma db update --db $DATABASE_URL --to <target> --dry-run`, and read every operation, above all every drop.
2. `db update` does not run data transforms or seed steps. When the error has no `meta.lastGraphHash`, the ledger cannot say which migrations it would skip: stop and ask a person. Otherwise read the data transforms of the migrations on disk between `meta.lastGraphHash` and the target (`prisma migration list`, then each one's `migration.ts`). The migrations in `meta.missingMigrations` already ran on this database, so never repeat them; read them, in ledger order (`prisma migration log`) from the git commits that held them, only to learn what the database already holds, since a migration on disk may be a new plan of one of them. If a missing migration's source cannot be recovered, stop and ask a person. For each on-disk transform whose data matters and whose work the database does not already hold:
   - if it moves data into a new column or table, create that column or table by hand and copy the data with SQL, the way the transform would;
   - if it inserts rows the application needs, insert them by hand.

   Run the dry run again to confirm the drops that remain lose nothing you need.
3. `prisma db update --db $DATABASE_URL --to <target>`, answering the data-loss questions with `--delete` or `--rename` (`references/migrations.md` § *Answer the data-loss questions*).
4. Deploy again. The deploy finds the database at its target.

## When the database changes only through migrations (production)

Author migrations that bring it back onto the graph, and deploy them. The contract signature's contract is `<signed contract hash>`; the last graph contract is `meta.lastGraphHash`. When the error has no `lastGraphHash`, the ledger shows no contract the database applied that is still in the graph, or could not be read: check with `prisma migration log`, and if no applied contract is in the graph, stop and ask a person.

`migration plan --to` accepts only contracts already in the graph, so the database's contract goes through the contract source:

1. Commit or copy aside any uncommitted edits to the contract source; step 4 restores it from `HEAD`. Then put the contract the database is at into the contract source. Prefer the contract source as it was when the deleted migration was planned: find the commit with `git log --all --oneline -- migrations/snapshots/<signed contract hash>` and check out the contract source file from it. If git no longer has it, infer it from the database into a separate file, `prisma contract infer --db $DATABASE_URL --output ./inferred.prisma` (without `--output` it overwrites the contract source), then copy that file over the contract source.
2. `prisma contract emit`, and check that the emitted storage hash is `<signed contract hash>`. If it is not, stop and ask a person.
3. Plan a migration from the last graph contract to the database's contract: `prisma migration plan --from <lastGraphHash> --name rejoin_<database>`. Nothing will run it against this database; it only puts the database's contract in the graph. A fresh database could still run it, so copy the data transforms of every migration in `meta.missingMigrations` into it, in ledger order (`prisma migration log`), from the git commits that held them, and review them.
4. Restore the contract source (`git checkout HEAD -- <contract source>`; without `HEAD` git restores the version step 1 staged), run `prisma contract emit`, then plan from the database's contract to the target: `prisma migration plan --from <signed contract hash> --name <slug>`. A plan that loses data needs `--delete` or `--rename` (`references/migrations.md` § *Answer the data-loss questions*). Review it like any migration, and add data transforms for any data the deleted migration's replacement would have moved.
5. Check the route a new database would take. Path finding takes the shortest route, so if these two migrations make a shorter route from the last graph contract to the target than the main line, a new database would take it. Look at `prisma migration graph`; when they do, ask a person how to proceed.
6. Commit both migrations and deploy.

Do not `db sign` the database to a contract you inferred: that rewrites its signature without a migration, and a database whose change policy permits only migrations refuses it.
