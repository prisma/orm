# Prisma 8 — Data Invariants (making a data change required)

> **A contract hash says what the structure is. It says nothing about the rows. If a database must have a data change, declare it.**

`db migrate` takes a shortest route through the migration graph to the target contract. Any route that arrives is valid, even one that skips your backfill, and the deploy still succeeds. A **data invariant** makes the data change part of what the deploy must deliver.

## When to Use

- You are writing a `dataTransform`, or a migration that only changes rows.
- You are merging branches, rebasing, or bringing a hotfix back, and either side changed rows.
- `db migrate` says the database is up to date but a data migration has not run, or you got `MIGRATION.MISSING_INVARIANTS`, `MIGRATION.NO_INVARIANT_PATH` or `MIGRATION.UNKNOWN_INVARIANT`.

## When Not to Use

- Filling in a generated transform → `references/migrations.md` § *Fill a placeholder*. Where a plan starts, how refs work → `references/migration-model.md`.

## Key Concepts

1. **The transform provides the id:** `invariantId` in the options of `dataTransform`. Self-emit (`node <migration-dir>/migration.ts`) copies it to `migration.json`.
2. **The ref requires it.** A ref, `migrations/app/refs/<name>.json`, names the contract an environment's database must reach. Add the id to its `invariants` by hand; `migration ref set` moves the ref and leaves that list as it is.
3. **The database records it** in its contract signature when `db migrate` runs the transform, or finds nothing left to do. It is never asked for again. `db init`, `db update` and `db sign` record none of your ids.

Both halves are needed: an id no ref lists has no effect. **Only `db migrate --to <ref>` checks.** Without `--to`, or with `@contract`, a hash or a migration directory, nothing is required; a Composer deploy checks only when its `targetRef` names a ref.

So give every data transform an `invariantId`, and let the change that moves an environment's ref to the new contract add the id to that ref. A branch that does not move the ref names the id in its pull request instead.

## Writing the transform

A migration can meet rows in any state: untouched, already changed, or fixed by hand. So `check` finds the rows that still need the change, and `run` changes only those. On Postgres, build the queries with the SQL query builder; where it cannot express something, raw SQL is fine and needs no permission, but nothing checks it against the contract, so run it on real rows first (`references/migrations.md` § *When the SQL query builder cannot express the transform*).

```typescript
this.dataTransform(this.endContract, 'trim-article-title', {
  invariantId: 'trim-article-title',
  // The query builder has no trim().
  check: () => db.public.article.select('id')
    .where((f, fns) => fns.ne(f.title, fns.raw`trim(${f.title})`.returns('pg/text@1'))).limit(1),
  run: () => db.public.article.update((f, fns) => ({ title: fns.raw`trim(${f.title})`.returns('pg/text@1') }))
    .where((f, fns) => fns.ne(f.title, fns.raw`trim(${f.title})`.returns('pg/text@1'))),
}),
```

A `check` that cannot find a missed row, such as `IS NULL` on a column that is already required, records the id over wrong data. If a changed row looks like an unchanged one, as when every weight is multiplied by 1000, write the result to a new column so that a `check` can tell.

## Workflow — a migration that only changes rows

It starts and ends at the same contract, so it runs only where a ref requires its id. Create it with `migration new --name <slug> --from <migration-dir>`, naming a migration that ends at the emitted contract. Add the transform, self-emit, put the id on each ref whose database needs it, and deploy with `db migrate --to <ref>`. To try it on your development database, use a ref of your own that declares no policies.

## Workflow — merging branches, or bringing a hotfix back

`migration plan` compares two contracts, so what it writes holds structure only, and it does not warn that the other side changed rows. You are done when **every ref you move requires the ids of both sides, and its database has a route that provides the ones it lacks.**

1. Merge the contract source and emit. Plan a migration from each side's end, repeating the `--backfill` and other statements the originals used. A database still at the shared start then has a route through either side; plan another only for a database that still has none. Without `--backfill`, a new required column gets a temporary value, and a `check` for NULL then finds nothing to fix.
2. Move the refs with `migration ref set`, and list both sides' ids on each. A transform you forget is then refused, not skipped. Leave refs you are not moving alone.
3. See what will run, on every database: `db migrate --dry-run --to <ref> --db <url>` only reads, and `--from @empty` in place of `--db` shows a new database. Databases take different routes, so staging passing proves nothing about production.
4. Where a route lacks an id, copy that transform **with the same `invariantId`** into the migration you planned, or, if you planned none, into a data-only migration at the merged contract. Build its queries over the new end contract, and put it before any drop of a column it reads.

Leave both sides' migrations on disk, and do not edit one that a database has applied: that database will not run it again, so the edit never reaches it. If you cannot reach a database, give the user the dry-run command and say it was not checked.

## When a deploy refuses over an invariant

The refusal means this database would have missed a data change it must have. **Provide the data change.** Taking the id off the ref, deploying to `@contract` or a hash, or retargeting the ref (which the error offers) ships without it. An id whose transform does no work is worse, because nothing asks again.

- **`migration list` does not show the id:** look for a typo in the ref, a migration that was not self-emitted, or one missing from this checkout. If a transform does the work but has no id, add it there only if you know that no database has applied that migration; otherwise write a data-only one with the id.
- **The database is at the target contract:** write a data-only migration with the id. Where the work was already done, its `check` finds nothing and the id is recorded.
- **It is not there yet:** put the transform in the migration that takes it there, or, if a database has applied that one, in a data-only migration at the target. If the applied migration drops what the transform reads, plan a second one between the same two contracts, with the transform before the drop.

If the source data is gone, or no `check` can tell finished rows from unfinished ones, stop and tell the user which database lacks what.

`MIGRATION.MISSING_INVARIANTS` from `migration status` is the same gap seen early; "Up to date" beside it is about structure only. The command it prints leaves out `--to <ref>` and so can skip the data change: add it.

## What Prisma 8 doesn't do yet

- **Only Postgres and Mongo transforms take an `invariantId`.** SQLite's `dataTransform` does not, and MySQL and MariaDB have no `dataTransform`, so no ref can require one there. Put the row change in a migration that also changes the contract, or run the SQL yourself: a migration that only changes rows never runs there, and `db migrate` still reports success.
- **No command adds an id to a ref, and `migration plan` does not warn when a merge leaves a transform behind.** Edit the ref file; listing both sides' ids there is the check. To ask for either, use `references/feedback.md`.

## Checklist

- [ ] Every data transform has an `invariantId`, and each ref whose database needs it lists the id.
- [ ] After a merge, the moved refs list both sides' ids, and copied transforms kept theirs.
- [ ] Dry-ran `db migrate --to <ref>` for each database, or told the user which were not checked.
