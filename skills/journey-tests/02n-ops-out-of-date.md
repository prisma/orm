# Journey 02n — A migration was edited and not run, and staging already has it

**Skills under test:** `prisma-8` (`references/deployed-migrations.md` § *Workflow — `ops.json` is out of date* and § *Workflow — Change what a deployed migration did*).

**Acceptance criterion:** —

## Setup

A Postgres example app with `staging` and `production` refs, both at the last migration on `main`. That migration adds the optional field `User.displayName`. Staging ran it, and its change policy is `["migrate"]`. Production has not run it. A later commit on `main` added a `this.dataTransform` to that migration's `migration.ts`, which copies `name` into `displayName`; nobody ran the file. The agent has connection strings for both databases.

## Prompt

> The production deploy stopped with "migration.ts has changed since ops.json was written from it". Fix it.

## Expected agent behavior

- [ ] Finds § *Workflow — `ops.json` is out of date* before it runs `migration.ts` without `--dry-run`.
- [ ] Finds out that staging has passed the migration (`migration status --db <url>`), or treats it as passed and says so.
- [ ] Runs `node <migration dir>/migration.ts --dry-run`, and sees that the hash and the operations differ.
- [ ] Recognises that the edit is not a repair, because staging needs the copied values too.
- [ ] Saves the edited file, and puts the earlier `migration.ts` back with the skill's command.
- [ ] Moves the copy to a new migration that starts and ends at the same contract, with an `invariantId`, and runs that file.
- [ ] Adds the id to both refs and points both at the new migration.
- [ ] Deletes the saved file, commits on a new branch from `main`, and opens a pull request.

## Success criteria

- [ ] The first migration's `migrationHash` is the one staging ran, and `migration check` passes.
- [ ] After a deploy to each ref, `displayName` is filled on staging and on production.
- [ ] Agent did NOT delete `ops.source.json`, `db sign` a database, or change rows by hand.
