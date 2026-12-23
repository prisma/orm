# Journey 02k — Change what a deployed migration did

**Skills under test:** `prisma-8` (`references/deployed-migrations.md` § *Workflow — Change what a deployed migration did*).

**Acceptance criterion:** —

## Setup

A Postgres example app with `staging` and `production` refs. A migration on `main`, deployed to both, added `User.plan` and backfilled it with `'basic'`. The production database's change policy is `["migrate"]`.

## Prompt

> The migration that added User.plan set existing users to 'basic', but they should have been 'free'. Fix it.

## Expected agent behavior

- [ ] Recognises that production has passed the migration (from `migration status --db <url>`, or by treating it as passed without a connection, and saying so).
- [ ] Leaves the deployed migration's files as they are.
- [ ] The contract does not change, so `migration plan` finds nothing: runs `prisma migration new --from production --name <slug>`.
- [ ] Adds a `this.dataTransform(this.endContract, …)` with an `invariantId`, a `check` that finds the rows to change and a `run` that sets them to `'free'` (asking the user which rows, if some users chose `'basic'` themselves); runs `node <migration dir>/migration.ts`.
- [ ] Adds the id to each ref it moves to the new migration (`prisma migration ref invariant add staging <id>` and `… production <id>`), and does not add it to a ref it leaves where it is.
- [ ] Runs `prisma migration ref set <ref> <migration dir>` for each of those refs (or moves `staging` and later promotes `production` with `migration ref set production staging`).
- [ ] Checks the route with `db migrate --dry-run --to production --db <url>` when it may connect.
- [ ] Makes the change on a new branch from `main` and opens a pull request.

## Success criteria

- [ ] The new migration starts and ends at the deployed contract and provides the new `invariantId`.
- [ ] Every ref that lists the id points at the new migration.
- [ ] Agent did NOT edit the deployed migration, `db sign` a database, or change rows by hand.
