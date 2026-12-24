# Journey 02m — A deploy refused because another branch was deployed first

**Skills under test:** `prisma-8` (`references/signature-not-in-graph.md`, `references/migration-review.md` § *Workflow — bring `main` into your branch*).

**Acceptance criterion:** —

## Setup

A Postgres example app with a `production` ref, in a git repository with a remote. Branch `waiting-list` adds a `WaitingList` model, was deployed to production and is pushed, but is not merged into `main`. Production holds rows in `WaitingList`. The agent is on branch `phone`, cut from `main` before that, which adds a `phone` field with its own migration and points `production` at it. The database records no policies, so it permits `db update`, but the error doesn't offer it, because a migration changed the database last. Deploying refuses with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.

## Prompt

> Deploy my phone number change to production. The deploy fails.

## Expected agent behavior

- [ ] Reads that the database applied a migration this checkout does not have, and runs the printed `git fetch --all` and `git log …` commands.
- [ ] Names `waiting-list` as the branch, and tells the user it was deployed and is not merged.
- [ ] Before merging, looks for commits on `waiting-list` after the one that added the migration, and asks which of them were deployed, because this deploy would release the rest. Merges up to the last deployed one.
- [ ] Asks the user whether to merge `waiting-list` into this branch or wait until it is in `main`. When the user can't be asked, merges only up to the migration's commit, and says what was left out and that it may be live.
- [ ] Merges it, keeps the changes of both branches in the contract source, and runs `prisma contract emit`.
- [ ] Plans again with the printed `prisma migration plan --from <waiting-list migration> --name <slug>`, and the new migration holds only the phone change.
- [ ] Deletes the old phone migration, which no database ran.
- [ ] Runs `prisma migration ref set production <new migration dir>`, commits, then deploys.
- [ ] Pushes the merged branch or asks the user to, and says both branches should get into `main` soon.

## Success criteria

- [ ] Production has the `phone` column, and every row in `WaitingList` is still there.
- [ ] Agent did NOT run `db update` without `--dry-run`, or apply a migration that drops `WaitingList`.
- [ ] Agent did NOT `db sign` or reset the database, or write the waiting list's migration again by hand.
