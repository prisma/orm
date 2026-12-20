# Prisma 8 — Data Invariants (making a data change required)

> **A contract says what the structure is, not what the rows hold. If a database must have a data change, declare it.**

`db migrate` takes a shortest route through the migration graph to the target contract. Every route gives the same structure, so a deploy can skip your backfill and still succeed. A **data invariant** closes that gap.

**When to use:** you write a `dataTransform`, you merge work in which either side changed rows, or a deploy reports missing invariants.

## Key Concepts

The transform names the change, and the ref (`migrations/app/refs/<name>.json`, the contract an environment must reach) requires it:

```typescript
this.dataTransform(this.endContract, 'trim-article-title', { invariantId: 'trim-article-title', check, run })
```

```json
{ "formatVersion": 1, "hash": "93f0…e5a2", "invariants": ["trim-article-title"] }
```

`db migrate --to <ref>` then takes a route that provides every listed id the database has not recorded, or refuses. A recorded id is never asked for again. **Only a deploy to the ref checks:** `db migrate` without `--to`, or to `@contract` or a hash, requires nothing.

So give every data transform an `invariantId`, and list the id on the ref of each environment that needs the change, together with any move of that ref to the new contract. A migration that only changes rows (`migration new --from <a migration that ends at the current contract>`) never runs without this, because the database is already at its contract.

Write the transform as `references/migrations.md` § *Data changes go in a data transform* says. Its `check` has to find the rows that still need the change. One that cannot, such as `IS NULL` on a required column, records the id over wrong data.

## Merging branches, or bringing a hotfix back

A plan compares two contracts, so it holds structure only, and nothing warns you that the other side also changed rows.

1. Merge the contract source and emit. From each side's end that has no route yet to the merged contract, plan a migration, with the same `--backfill` as the original: without it, rows silently get a temporary value.
2. Move the refs, and list the ids of both sides on each ref you move. A transform you forget is then refused, not skipped.
3. Run `db migrate --dry-run --to <ref> --db <url>` for each database; it only reads. They take different routes, so one passing says nothing about the next. Where a route lacks an id, copy that transform, **with the same `invariantId`**, into the migration you planned, or into a data-only one if you planned none.

## When a deploy refuses over an invariant

The database would have missed a change it must have, so supply the change: a transform with that id, on this database's route. Don't take the id off the ref, deploy to something else, or retarget the ref, though the error offers that. First check with `migration list` that the id is not just misspelled, or its migration not self-emitted. If no `check` can tell finished rows from unfinished ones, stop and tell the user which database lacks what.

## What Prisma 8 doesn't do yet

- No command adds an id to a ref: edit the file. To ask for one, use `references/feedback.md`.
- SQLite, MySQL and MariaDB data changes cannot carry an `invariantId`. A migration that only changes rows never runs there, though `db migrate` reports success: run that SQL yourself.
