
# Prisma 8 — Data Invariants (making a data change required)

> **A contract hash says what the structure is. It says nothing about the rows. If a database must have a data change, declare it.**

Migrations form a graph, and `db migrate` takes a shortest route through it to the target contract. Any route that arrives is valid, even one that skips your backfill. A **data invariant** is how you say that a database must also have had a data change applied.

## When to Use

- You are writing a `dataTransform` (Postgres, Mongo), or a migration that only changes rows.
- You are merging branches, rebasing, or bringing a hotfix back, and either side changed rows.
- `db migrate` says the database is up to date, but a data migration has not run.
- `MIGRATION.MISSING_INVARIANTS`, `MIGRATION.NO_INVARIANT_PATH` or `MIGRATION.UNKNOWN_INVARIANT`.

## When Not to Use

- Writing the transform's queries → `references/migrations.md` § *Data changes go in a data transform*.
- Where a plan starts, what refs are → `references/migration-model.md`.

## Key Concepts — three parts, and all are needed

1. **The transform provides it.** `invariantId: 'backfill-user-name'` in the options of `dataTransform`. Self-emit copies it to `providedInvariants` in `migration.json`. An id is any text without whitespace. One migration cannot use an id twice; two migrations can provide the same id.
2. **The ref requires it.** The `invariants` list in `migrations/app/refs/<name>.json`. Edit it by hand. `migration ref set` creates it empty, keeps it when it moves the ref, and never adds to it.
3. **The database's contract signature records it** once a migration that provides it has applied. It stays recorded. It means "applied at least once", not "still true".

`db migrate --to <ref>` takes the ids the ref requires, removes the ones the signature records, and picks a route that provides the rest. If no route does, it refuses with `MIGRATION.NO_INVARIANT_PATH` and applies none of your migrations.

**Only a run to a ref checks invariants.** `db migrate` without `--to`, or with `--to @contract`, a hash or a migration directory, requires none. The same holds for a Composer database whose `targetRef` is `@contract`; one whose `targetRef` names a ref requires that ref's list. `db update --to <ref>` does not check them.

## The default

**Give every data transform an `invariantId`, and add the id to each ref whose database needs the result, in the same change that moves that ref.** Leave the id out only for clean-up that matters on that one route.

```json
// migrations/app/refs/production.json
{ "formatVersion": 1, "hash": "93f0…e5a2", "invariants": ["backfill-user-name"] }
```

Leave ids in the list. A database that records one is not asked for it again.

To run a changed version of a fix on databases that already have the old one, use a new id. An id the signature records counts as done.

**See what a database lacks** before you deploy. Both commands only read:

```bash
pnpm prisma migration status --to production --db "$PRODUCTION_DATABASE_URL"
pnpm prisma db migrate --dry-run --to production --db "$PRODUCTION_DATABASE_URL"
```

- `migration status` reports missing ids as `MIGRATION.MISSING_INVARIANTS`, or fails with `MIGRATION.NO_INVARIANT_PATH` when nothing can provide them. It can print `Up to date` beside that warning: the contract matches, the data does not. The command it suggests leaves out `--to <ref>`; add it, or nothing runs.
- The dry run lists the migrations that will run. `migration status` marks only the shortest route by structure as pending, so it does not show a migration that runs for an invariant alone.
- `migration list` shows the ids each migration provides, in `{…}`. `migration ref list` shows the ids each ref requires.

## Workflow — a migration that only changes rows

The migration starts and ends at the same contract. Nothing runs it unless a ref requires its invariant.

1. Scaffold it. `--from` must name the emitted contract; without it the command refuses with `MIGRATION.NO_CHANGES`.

   ```bash
   pnpm prisma migration new --name lowercase_emails --from <last-migration-dir>
   ```

2. Fill `operations` with a `dataTransform` that has an `invariantId`, a `check` and a `run` (`references/migrations.md` has a full example of this one), and self-emit.
3. Add the id to each ref whose database needs it. The ref must point at this contract.
4. `pnpm prisma db migrate --to <ref> --db <url>`.

**On a development database,** use a ref too. If the environment's ref declares policies that differ from that database's, the run stops with `MIGRATION.POLICY_MISMATCH`. Then make a ref of your own that declares no policies, with `migration ref set <name> <contract>`, and add the id to it.

## Workflow — merging branches, or bringing a hotfix back

`migration plan` compares two contracts, so the migration it writes holds structure only. It does not know that the other side also changed rows, and it does not warn you. Without the id on the ref, the deploy succeeds and the rows stay wrong.

The end state: **every ref at the merged contract requires the ids of both sides that its database needs, and from each contract a database is at, some route provides the ones it lacks.**

1. Merge the contract source and emit. List the transforms on both sides (`migration list` shows their ids).
2. Put the ids of both sides on the refs first. A transform you forget is then refused, not skipped.
3. Plan from each contract a database is at: `migration plan --from <migration-dir> --name <slug>`. Repeat the `--backfill`, `--convert` and `--rename` the branch used. When the merged contract equals one side's contract, there is nothing to plan from that side: use `migration new --from <migration-dir>`.
4. Into each new migration, copy the transforms that databases at its start have not had, **with the same `invariantId`**. Keep the new file's own contract imports and query builder.
5. Check that each copied transform is still right from its new start:
   - The names still exist. The other side may have renamed the column.
   - `check` still finds the rows. A column that was NULL on the branch may already hold a temporary value here, because the plan filled it; plan with `--backfill` to get an empty slot instead.
   - It runs at the right point: after the columns it writes are added, before one is made required or dropped.
6. Self-emit, move the refs, and do the dry run above against every database.

Leave the migrations of both sides on disk. Databases that applied them still need them.

## When a deploy refuses over an invariant

`MIGRATION.NO_INVARIANT_PATH` means the deploy would have left the data wrong. **Provide the invariant. Do not take the id off the ref, go to `@contract` or a hash, or move the ref to another contract to get past it.**

- **The database is not at the target yet.** Copy the transform, with its id, into the migration that takes the database there. If any database has applied that migration, do not edit it; write a data-only migration at the target contract.
- **The database is already at the target contract.** Write a data-only migration there that provides the same id. This also happens after `db init`, `db update` or `db sign`, which run no transforms of yours and record none of their ids.

`MIGRATION.UNKNOWN_INVARIANT` means no migration on disk provides the id: it is misspelled, or the migration was not self-emitted after the `invariantId` was added.

## Workflow — a transform that was applied without an id

Do not add an `invariantId` to a migration that a database has applied. It changes the migration's hash, and the databases that ran it would still not record the id.

When a ref has to require that change, write a data-only migration at the current contract with the same `check` and `run` and an `invariantId`, and list the id on the ref. Where the work is done, `check` finds no rows, so nothing changes and the signature records the id. Where it was skipped, it runs now.

This needs a `check` that can tell, on the current contract, whether the work is done. If it can't (the source column is gone, or the change was something like "multiply every price by 100"), leave the old transform without an id and tell the user which databases you could not verify.

## Targets

| Target | `invariantId` |
|---|---|
| Postgres, Mongo | `dataTransform` takes it. |
| SQLite | `dataTransform` takes neither `invariantId` nor `check`. |
| MySQL, MariaDB | There is no `dataTransform`. |

On SQLite, MySQL and MariaDB nothing can require a data change. Carry it across a merge by hand, tell the user that nothing checks it, and run a data change at an unchanged contract against the database yourself.

## Common Pitfalls

1. **An `invariantId` that no ref lists.** It has no effect. A route that skips the transform is still valid.
2. **Deploying with a plain `db migrate` when refs carry invariants.** It requires none of them. Deploy with `--to <ref>`.
3. **Reading "up to date" as "the data migration ran".** It means no route was needed for what was asked. Check the ref's `invariants`.
4. **A new id for a copied transform.** The ref then requires two changes where there is one, and databases on the other side can't provide both. Keep the id.

## What Prisma 8 doesn't do yet

- **No command adds an invariant to a ref.** Edit the file. If you need one, file a feature request via `references/feedback.md`.
- **No warning when a merge leaves a transform behind.** `migration plan` does not compare transforms. Listing the ids on the refs is the check.
- **No invariants for data transforms on SQLite, MySQL and MariaDB.** See *Targets*. File a feature request via `references/feedback.md` if you need them.

## Checklist

- [ ] Every data transform whose result a database needs has an `invariantId`.
- [ ] Each such id is in the `invariants` of every ref whose database needs it, in the change that moves the ref.
- [ ] After a merge: the refs require the ids of both sides, and copied transforms kept their ids and were checked against the new start.
- [ ] Ran `db migrate --dry-run --to <ref> --db <url>` for each database.
- [ ] Did NOT remove an id from a ref, or deploy to something other than the ref, to get past a refusal.
- [ ] Did NOT edit a migration a database has applied.
