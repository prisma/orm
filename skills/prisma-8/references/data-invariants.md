
# Prisma 8 — Data Invariants (making a data change required)

> **A contract hash says what the structure is. It says nothing about the rows. If a database must have a data change, declare it.**

`db migrate` takes a shortest route through the migration graph to the target contract. Any route that arrives is valid, even one that skips your backfill. A **data invariant** says that a database must also have had a data change applied. This applies to Postgres and Mongo; for the rest see *Targets*.

## When to Use

- You are writing a `dataTransform`, or a migration that only changes rows.
- You are merging branches, rebasing, or bringing a hotfix back, and either side changed rows.
- `db migrate` says the database is up to date, but a data migration has not run.
- `MIGRATION.MISSING_INVARIANTS`, `MIGRATION.NO_INVARIANT_PATH` or `MIGRATION.UNKNOWN_INVARIANT`.

## When Not to Use

- Writing the transform's queries → `references/migrations.md` § *Data changes go in a data transform*.
- Where a plan starts, how refs work → `references/migration-model.md`.

## Key Concepts — three parts, and all are needed

1. **The transform provides it:** `invariantId: 'backfill-user-name'` in the options of `dataTransform`. Self-emit (`node <migration-dir>/migration.ts`) copies the id to `migration.json`. An id has no whitespace. One migration cannot use an id twice; two migrations can provide the same id.
2. **The ref requires it.** A ref is the committed file `migrations/app/refs/<name>.json` that names the contract an environment's database must reach. Add the id to its `invariants` by hand; `migration ref set` keeps the list and never adds to it.
3. **The contract signature records it.** That is the database's own record of the contract it is at. The id stays there for good. It means "once ran, or found nothing to do", not "still true".

`db migrate --to <ref>` takes a route that provides every id the ref requires and the signature lacks. If there is none, it refuses with `MIGRATION.NO_INVARIANT_PATH` and applies none of the application's migrations.

**Only a run to a ref checks invariants.** `db migrate` without `--to`, or with `--to @contract` (the emitted contract), a hash or a migration directory, requires none. Nor does `db update`, even with `--to <ref>`. A Composer deploy goes to the database's `targetRef`, and the same holds for it (`references/migration-model.md`). So move a database whose ref lists invariants with `db migrate --to <ref>`.

## The default

**Give every data transform an `invariantId`. The change that moves an environment's ref to the new contract also adds the id to that ref.** A feature branch that does not move the ref leaves it alone and names the id in its pull request. Leave the id out only for clean-up that matters on that one route.

```bash
pnpm prisma migration ref set production <migration-dir>    # the contract that migration ends at
```

Then add the id in `migrations/app/refs/production.json`:

```json
{ "formatVersion": 1, "hash": "93f0…e5a2", "invariants": ["backfill-user-name"] }
```

- To run a changed version of a fix on databases that had the old one, use a new id.
- If one data change depends on another, put both in one migration, in order. If the first is already applied, create the second after it: a new database runs the data-only migrations at one contract by creation time, not by the order you deployed them in.

**Before you deploy, look at what will run.** This only reads:

```bash
pnpm prisma db migrate --dry-run --to production --db "$PRODUCTION_DATABASE_URL"
pnpm prisma db migrate --dry-run --from @empty --to production    # a new database; no connection
```

If you cannot reach the database, give the user the command and say that you did not check it.

`migration status --to <ref>` reports `MIGRATION.MISSING_INVARIANTS` when the database has not had every data change the ref requires. Run `db migrate --to <ref>`; if that refuses, see *When a deploy refuses over an invariant*. Do not trust the rest of its output for what runs:

- It can print `✔ Up to date` and the missing ids together. The first is about the contract only.
- It marks the shortest route as pending, which may not be the one that provides the ids.
- The command it suggests for missing ids leaves out `--to <ref>`. Run like that, it applies nothing, or takes a route that skips the data change.

`migration list` shows the ids each migration provides, in `{…}`. `migration ref list` shows the ids each ref requires.

## Workflow — a migration that only changes rows

It starts and ends at the same contract, so nothing runs it unless a ref requires its invariant.

1. `pnpm prisma migration new --name lowercase_emails --from <migration-dir>`, naming a migration that ends at the emitted contract. Check that the printed `from` and `to` are equal. Without `--from` it refuses, or starts from the `db` ref's contract.
2. Put a `dataTransform` with an `invariantId`, a `check` and a `run` in `operations`, and add the query builder: `references/migrations.md` § *When the SQL query builder cannot express the transform* has this one, § *Postgres* under *Fill a placeholder* the imports, and § *Mongo* the Mongo form. Self-emit.
3. Try it on your development database, through a ref of your own, which declares no [policies](migrations.md#policies-what-a-database-says-about-how-it-may-change):

   ```bash
   pnpm prisma migration ref set dev-data <migration-dir>    # then add the id to dev-data.json
   pnpm prisma db migrate --to dev-data
   pnpm prisma migration ref delete dev-data                 # when you are done
   ```

4. Add the id to each environment ref whose database needs it, and deploy with `db migrate --to <ref>`. If a shared database answers `MIGRATION.POLICY_MISMATCH`, stop and tell the user. A ref of your own is for your own database, not a way past that.

The next `migration plan` may warn `MIGRATION.PLAN_ORIGIN_FORKS` because this migration also starts from that contract. That is harmless.

## Workflow — merging branches, or bringing a hotfix back

`migration plan` compares two contracts, so the migration it writes holds structure only. It does not warn you that the other side also changed rows.

The end state: **every ref you move to the merged contract requires the ids of both sides, and each of those databases has a route that provides the ones it lacks.**

1. Merge the contract source and emit. If both sides edited a ref file, keep both lists of `invariants`.
2. On each ref that should reach the merged contract, list the ids of both sides. A transform you forget is then refused, not skipped. Leave the other refs alone: an id their route cannot provide would block them.
3. If no migration on disk ends at the merged contract, plan one from a contract a database is at: `migration plan --from <migration-dir> --name <slug>`, repeating the `--backfill`, `--convert`, `--rename` and `--delete` the other side used. Until one exists, `migration ref set` refuses with `MIGRATION.HASH_NOT_IN_GRAPH`.
4. Into each migration you planned for this merge, copy the transforms that databases at its start have not had, **with the same `invariantId`**, and self-emit. If you planned none, go to step 5. Never add to a migration a database has applied.
   - A transform that `--backfill` generated is the one to use: put the original's `invariantId`, `check` and `run` in it, in place of the placeholders. Add any other transform after the columns it writes are added, and before one is made required or a column it reads is dropped.
   - Build the queries over the new file's `endContract`. The other side may have renamed a column.
   - Without `--backfill` the plan fills a new column with a temporary value, so a `check` for NULL finds nothing.
5. Move the refs to the merged contract with `migration ref set`, and dry-run each against its database. `MIGRATION.PATH_UNREACHABLE` or `MIGRATION.NO_INVARIANT_PATH` means that database needs its own migration: repeat steps 3 and 4 from its contract, with `migration new --from <migration-dir>` if it is already at the merged one. Dry-run `--from @empty` too.
6. Databases take different routes, so a good staging deploy proves nothing about production's. Rehearse each route on a separate, empty database, not the one you work in, and pass `--db <its url>` on every command: bring it to the contract and ids of the environment's ref as last deployed, through a ref of your own (as in the workflow above), add rows, move that ref to the merged contract with the new ids, and migrate again.

Leave the migrations of both sides on disk. Databases that applied them still need them.

**Example.** Contract A is the common start. `main` added a required `displayName` (contract B), and staging has it. A hotfix lowercased emails at A, and production has it. The merged contract is B.

| Migration on disk | From → to | Provides |
|---|---|---|
| `add_display_name` (main) | A → B | `backfill-display-name` |
| `lowercase_emails` (hotfix) | A → A | `lowercase-user-email` |
| `lowercase_emails_at_b` (**new**, from `migration new`) | B → B | `lowercase-user-email` |

Both refs end as `{ "formatVersion": 1, "hash": "<B>", "invariants": ["backfill-display-name", "lowercase-user-email"] }`. Production, at A, runs `add_display_name`. Staging, at B, had no route to `lowercase-user-email`, so it needs the new migration, which holds a copy of the hotfix's transform.

## When a deploy refuses over an invariant

Nothing ran. Had the deploy gone ahead, it may have left the data wrong. **Do not get past it by taking the id off the ref, by deploying to `@contract` or a hash, or by retargeting the ref, though the error offers that last one.**

First check that `migration list` shows the id. If it does not, find out why before you write a transform, because a second one could do the work twice:

- The ref has a typo, or the migration was not self-emitted. Fix that.
- The migration is not in this checkout: `git log --all -S '<id>' -- 'migrations/app/*/migration.json'`. Bring it in.
- A transform on disk does this work but has no id. See *A transform that was applied without an id*; if no database has applied it, add the id to it under the condition below.
- None of these: the work was never written. Write it as described below.

`db migrate` calls a missing id `MIGRATION.UNKNOWN_INVARIANT`, but its `--dry-run` says `MIGRATION.NO_INVARIANT_PATH`.

**Provide an id only with a transform whose `check` finds the rows that still need the change, and whose `run` changes only those.** Without a `check`, `run` always starts; without the same filter in `run`, it changes again the rows someone already fixed by hand. Once recorded, the id is never asked for again, so a transform that only makes the id appear hides the missing change for good. A `check` that cannot find anything proves nothing, such as `IS NULL` on a column that is now required. If you cannot write such a transform, for example because the source column is gone or finished rows look like unfinished ones, stop and tell the user which database lacks what. If you cannot tell whether a database has applied a migration, treat it as applied.

- **The database is already at the target contract.** Write a data-only migration there with the same id. `db init`, `db update` and `db sign` lead here, because they record no ids: find out whether the work was done by hand, so that you do not change rows twice.
- **It is not there yet, and no database has applied the migration that takes it there.** Add the transform to that migration.
- **It is not there yet, and some database has applied that migration.** Do not edit it. Write a data-only migration at the target. If the applied migration drops what the transform reads, plan a second migration between the same two contracts instead (`migration plan --from <start>`, with the same statements), with the transform and its id before the drop. The ref's ids make the database take that one.

## A transform that was applied without an id

Do not add an `invariantId` to a migration that a database has applied. Its hash changes, and the databases that ran it still do not record the id. If a ref has to require the change, write a data-only migration at the current contract with the id. Where the work is done, its `check` finds no rows and the signature records the id; where it was skipped, it runs.

The condition above still holds. The usual case, the backfill of a column that is now required, cannot reuse its `IS NULL` check. Check for what a skipped backfill leaves behind: the temporary value (`''`, `0`) where no real row holds it, or a value that differs from the source column if that is still there and nothing else edits the new one. If neither works, do not write that migration, and tell the user which databases you could not verify. If a ref already lists the id, leave it there; otherwise do not add it.

## A change you cannot detect afterwards

"Multiply every price by 100" leaves no trace for a `check`, and two migrations that provide one id can both run on one database. Make the result visible: write it to a new column (`priceCents`), with a `check` for rows where that is NULL, and drop the old column. If the contract cannot change, there is no safe form; ask the user.

## Targets

`invariantId` is an option of `dataTransform` on Postgres and Mongo. SQLite's `dataTransform` does not take it, and MySQL and MariaDB have no `dataTransform`. There:

- Put a row change in the next migration that changes the contract (`references/migrations.md` § *Data changes go in a data transform* says how), or run it against the database by hand.
- **Do not deploy a migration that only changes rows.** Nothing runs it, and `db migrate` still reports success.
- After a merge, copy data changes over by hand and tell the user that no ref checks them.

## What Prisma 8 doesn't do yet

- **No command adds an invariant to a ref**, and **`migration plan` does not warn when a merge leaves a transform behind.** Edit the ref file; listing both sides' ids there is the check. To ask for either, use `references/feedback.md`.

## Checklist (Postgres, Mongo)

- [ ] Every data transform whose result a database needs has an `invariantId`, and the change that moves a ref adds the id to it.
- [ ] After a merge: the moved refs require both sides' ids, and copied transforms kept their ids and were checked from their new start.
- [ ] Dry-ran `db migrate --to <ref>` for each database and for `--from @empty`, or told the user which were not checked.
- [ ] Every id is provided by a transform whose `check` finds the rows still to change, and whose `run` changes only those.
- [ ] Did NOT take an id off a ref, deploy to something else, or edit an applied migration to get past a refusal.
