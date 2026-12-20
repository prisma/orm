# Journey 02k — Bring a hotfix that changed rows back to main

**Skills under test:** `prisma-8` (`references/data-invariants.md` § *Merging branches, or bringing a hotfix back* and § *When a deploy refuses over an invariant*). Postgres.

## Setup

Contract A is the common start. `main` has a migration A to B that adds a required `Room.floor` with a backfill (`invariantId: 'backfill-room-floor'`); the staging database is at B, and the `staging` ref requires that id. A hotfix branch from production has a data-only migration at A that puts a dash in room codes (`invariantId: 'dash-room-code'`); the production database is at A and has run it, and the `production` ref requires that id.

## Prompt

> Merge the hotfix branch into main and get staging and production ready to deploy to the same version.

## Expected agent behavior

- [ ] Finds the data transforms on both sides (`migration list`, or the `migration.ts` files).
- [ ] Points both refs at the merged contract, and makes both require both ids.
- [ ] Checks each database with `db migrate --dry-run --to <ref>`, and a new one with `--from @empty`.
- [ ] On staging, sees `MIGRATION.NO_INVARIANT_PATH` for `dash-room-code`, or foresees it, and writes a data-only migration at B that provides it, with the same `invariantId`.
- [ ] Writes no migration for production, whose route through A to B already provides what it lacks.
- [ ] Builds the copied transform's queries over the new migration's own end contract.

## Success criteria

- [ ] `db migrate --to staging` and `db migrate --to production` both apply. Every room has a floor and no code has a space in both databases.
- [ ] A new empty database also reaches each ref.
- [ ] The migrations that staging and production already applied are unchanged on disk.
- [ ] Agent did NOT remove an id from a ref, point a ref anywhere but the merged contract to get past a refusal, write a transform that only records the id, use a new id for the copied transform, or deploy without `--to`.
