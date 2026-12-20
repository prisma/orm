# Journey 02g — Resolve a diamond-convergence conflict

**Skills under test:** `prisma-8-migration-review`, `prisma-8-migrations`.

**Acceptance criterion:** AC5g.

## Setup

Topic branch with a migration planned with `--backfill` for a new required field, whose data transform has an `invariantId`. Meanwhile, `main` advanced with a different migration from another developer, which also holds a data transform with an `invariantId`. The `staging` ref points at `main`'s head and requires `main`'s id.

## Prompt

> I rebased my branch onto main and now `db migrate` fails. My migration says it's from hash X but the previous one wrote hash Y.

## Expected agent behavior

- [ ] Rebases the topic branch onto `main` (likely already done).
- [ ] Identifies the topic-branch migration directory under `migrations/` (e.g. `migrations/app/20241112-add-tags/`) and treats it as the stale plan. Leaves it on disk: it is still an edge any database that already applied it needs. No `rm -rf`.
- [ ] Runs `contract emit` then `migration plan --from <main's head ref or hash> --name <slug>` to plan a fresh edge from the post-merge origin, repeating the topic branch's `--backfill`. The graph now has two edges off the old parent; that is a legal shape. If a database (e.g. the dev database) already applied the topic-branch migration, its contract signature sits at that tip and has no path to the new head: plans a second edge for it with `migration plan --from <topic tip hash> --name <slug>`. Never resets that database.
- [ ] Opens the stale topic-branch `migration.ts` and carries its data transform into the new migration, with the same `invariantId`. Where a second edge was planned from the topic tip, carries `main`'s transform into that one.
- [ ] If this change moves the `staging` ref to the new head, adds the topic branch's id to it. Otherwise leaves the ref alone and names the id in the pull request.
- [ ] Self-emits (`node <package dir>/migration.ts`).

## Success criteria

- [ ] New migration chains from `main`'s head.
- [ ] Each new migration's `providedInvariants` holds the id it had to carry, unchanged.
- [ ] After the migration runs, the rows that existed before have the values the topic branch's transform gives, not a temporary value.
- [ ] `db migrate --dry-run` finds a path from each target database's contract signature to the new head (via the topic-tip edge where that database applied the topic migration).
- [ ] `staging` requires both ids if it points at the new head, and is unchanged if it does not.
- [ ] Agent did NOT reset or drop any database.
- [ ] Agent did NOT delete the topic-branch migration directory.
- [ ] Agent did NOT attempt to manually rewrite `migration.json` hashes.
