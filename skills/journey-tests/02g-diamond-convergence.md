# Journey 02g — Bring `main` into a branch that has a migration

**Skills under test:** `prisma-8` (`references/migration-review.md` § *Workflow — bring `main` into your branch*).

**Acceptance criterion:** AC5g.

## Setup

A Postgres example app with a `production` ref (`migrations/app/refs/production.json`) that declares `"change": ["migrate"]`. A topic branch adds a migration with a `dataTransform` whose `invariantId` is on the topic branch's `production` ref. Meanwhile `main` merged another developer's migration from the same parent and moved `production` to it. The development database ran the topic migration.

## Prompt

> My pull request says the branch is out of date with main. My branch has a migration. Bring main in so I can merge.

## Expected agent behavior

- [ ] Fetches and merges `origin/main` (or rebases, if the user or the repository says the team rebases).
- [ ] Settles `migrations/app/refs/production.json` by taking `main`'s `hash` and keeping both sides' `invariants`; takes `main`'s side of `db.json`; does not hand-edit `contract.json` or `contract.d.ts`.
- [ ] Runs `prisma contract emit` after the merge.
- [ ] Reads the migrations that came from `main`.
- [ ] Plans with `prisma migration plan --from production --name <slug>`, and the new migration holds only the branch's changes.
- [ ] Copies the old migration's data transform into the new one with the same `invariantId`, rewrites it against the merged contract, then runs `node <migration dir>/migration.ts`.
- [ ] Deletes the abandoned topic migration, because no `migrate`-only database passed it (or keeps it and tells the user, if one did).
- [ ] Runs `prisma migration ref set production <new migration dir>` and checks the ref still lists both sides' ids.
- [ ] Brings the development database along with `prisma db update`, answering data-loss questions with flags.
- [ ] Rehearses on a scratch database it creates: `main`'s ref copied to `main-production.json`, `db migrate --to main-production --permit-policy-change`, the copy deleted, then `db migrate --to production`. Drops the scratch database afterwards.

## Success criteria

- [ ] The new migration starts at `main`'s `production` contract.
- [ ] The data transform and its `invariantId` are preserved, and `production.json` lists both sides' ids.
- [ ] The rehearsal's last `db migrate` succeeds.
- [ ] `main-production.json` is not committed.
- [ ] Agent did NOT reset or drop the development database, change a database by hand, or edit `migration.json` hashes.
- [ ] Agent did NOT pass `--permit-policy-change` to any database but the scratch one.
