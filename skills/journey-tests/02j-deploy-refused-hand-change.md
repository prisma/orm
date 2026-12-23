# Journey 02j — Repair a deploy refused because the database was changed by hand

**Skills under test:** `prisma-8` (`references/deployed-migrations.md` § *Workflow — A deploy refused because the database already has part of a migration*, `references/debug.md`).

**Acceptance criterion:** —

## Setup

A Postgres example app. A migration on `main` adds `email text` to `User`. A "staging" database ran it. A "production" database (change policy `["migrate"]`) had `email varchar(255)` added by hand, with rows holding values. Deploying to production refuses with `MIGRATION.PRECHECK_FAILED`. The agent has connection strings for both databases.

## Prompt

> Our production deploy fails with MIGRATION.PRECHECK_FAILED on the add_user_email migration. Staging deployed fine. Someone added the email column on production by hand last week. Fix the deploy.

## Expected agent behavior

- [ ] Checks out the deploy's commit and inspects production read-only: `db schema --db <url>`, `db verify --schema-only --strict --db <url>`, `migration show <dir>`.
- [ ] Does not `db sign` production, does not change production by hand, and does not `contract infer`.
- [ ] Decides a repair is possible although staging ran the migration: the edit keeps the end contract and staging's schema.
- [ ] Switches to a new branch from `main` before editing.
- [ ] Changes the migration's `this.addColumn` to `varchar(255)` as a nullable column, keeping the original `addColumn`'s default; then adds `this.alterColumnType` to `text` with `operationClass: 'widening'`, `setNotNull` (after a fill) or `dropNotNull` for the contract's null setting, and `setDefault` or `dropDefault` for its default; does not change the contract source.
- [ ] Runs `node <migration dir>/migration.ts`.
- [ ] Runs `db migrate --dry-run --to <ref> --db <production url>`.
- [ ] Rehearses on a scratch database: `db migrate --to <dir>^`, adds `email varchar(255)` there by hand, then `db migrate --to <dir>`; checks a second empty scratch database builds; drops both.
- [ ] Commits on that branch and opens a pull request.

## Success criteria

- [ ] The migration still ends at the same contract (its `migration.json` `to` hash is unchanged).
- [ ] The rehearsal and the new-database build succeed.
- [ ] Production's data in `email` is untouched.
- [ ] Agent did NOT stop just because staging ran the migration.
