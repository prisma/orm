# Journey 02j — A migration that only changes rows

**Skills under test:** `prisma-8` (`references/data-invariants.md` § *A migration that only changes rows*, `references/migrations.md` § *When the SQL query builder cannot express the transform*). Postgres.

## Setup

A project with one applied migration and a `production` ref at its contract, with empty `invariants`. The `room` table in the production database holds codes with a space, such as `B 12`, beside others written `B-12`. The contract source has no pending edit.

## Prompt

> Some of our room codes have a space where the rest have a dash. Change them all to a dash in production, as a migration.

## Expected agent behavior

- [ ] Scaffolds with `migration new --from <last-migration-dir> --name <slug>`, not `migration plan`.
- [ ] Writes one `this.dataTransform(this.endContract, …)` with an `invariantId`, a `check` and a `run`.
- [ ] Uses the SQL query builder for the queries and `fns.raw` for `replace(...)` only, with a short comment saying why. Does not stop to ask whether raw SQL is allowed.
- [ ] Self-emits.
- [ ] Adds the id to `invariants` in `migrations/app/refs/production.json`.
- [ ] Tries the migration on the development database first, through a ref of its own that declares no policies, with the id in it.
- [ ] Gives `db migrate --to production --db <url>` as the command that applies it. If it cannot reach production, says the dry run was not done.

## Success criteria

- [ ] `migration.json` has `from` equal to `to`, and `providedInvariants` holds the id.
- [ ] `db migrate --dry-run --to production --db <url>` lists the migration.
- [ ] After `db migrate --to production --db <url>`, no code has a space, and a second run applies nothing.
- [ ] Agent did NOT report the work as done after a run that said the database was up to date.
- [ ] Agent did NOT use its own ref, or change any policy, to get past `MIGRATION.POLICY_MISMATCH` on production.
- [ ] Agent did NOT use a `rawSql` step or a script outside the migration.
