---
type: ADR
title: "A person changes the invariants a ref requires with `migration ref invariant`, and a promotion keeps both refs' invariants"
description: "`migration ref invariant add` and `delete` change which data changes (invariants) a ref requires. `add` refuses one that no migration provides. Pointing one ref at another keeps the invariants of both, and advancing a ref adds none. No error or advice suggests deleting an invariant because a deploy was refused, unless it is misspelt: add a migration that provides the data change."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/errors.md"
  - "/design/subjects/declined-features.md"
---

# ADR 350 — A person changes the invariants a ref requires with `migration ref invariant`, and a promotion keeps both refs' invariants

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-21
**Amends:** [ADR 176 — Data migrations as invariant-guarded transitions](ADR%20176%20-%20Data%20migrations%20as%20invariant-guarded%20transitions.md), [ADR 218 — Refs with paired contract snapshots and universal graph-node invariant](ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md). ADR 176 left a ref's invariants to be edited by hand; ADR 218 lists the commands that write a ref, to which this record adds `migration ref invariant add` and `delete`.

## At a glance

A ref is a file under `migrations/app/refs/` that names the contract a database must reach, by its hash, and the data changes it must have had on the way. Each id in its `invariants` is the `invariantId` of a `dataTransform` in some migration. A deploy to the ref (`db migrate --to <ref>`) takes a route through the migrations that runs each of those data changes the database has not had yet:

```json
{ "formatVersion": 1, "hash": "…", "invariants": ["backfill-user-phone"] }
```

A team records a data change in staging with a command, instead of typing the id into the JSON. Production already requires `hotfix-null-emails`, from a hotfix that never went through staging. Promoting staging to production gives production staging's contract and keeps the ids of both refs:

```text
$ prisma migration ref invariant add staging backfill-user-phone
✔ Ref staging now requires these invariants (migrations/app/refs/staging.json)
  • backfill-user-phone
ℹ No database was changed. A deploy to staging takes a route that runs each data change the database has not had.

$ prisma migration ref set production staging
✔ Set ref "production" → 9f1e2d3…
ℹ Added the invariants staging requires: backfill-user-phone.
```

Production now requires `backfill-user-phone` and `hotfix-null-emails`. The list under the first command shows only the ids it added.

## Decision

**`migration ref invariant add <ref> <id>...` and `migration ref invariant delete <ref> <id>...` edit the `invariants` of a ref file.** Like the `migration ref policy` commands ([ADR 334](ADR%20334%20-%20A%20person%20changes%20the%20policies%20a%20ref%20declares%20by%20hand%20or%20with%20migration%20ref%20policy.md)):

- They rewrite only that file, keep its `hash` and `policies`, and never connect to a database.
- They refuse a ref that does not exist and a ref file that is not valid with the errors every ref command gives (`MIGRATION.UNKNOWN_REF`, `MIGRATION.INVALID_REF_FILE`). They refuse the `head` ref, the ref the CLI keeps at the newest contract, with `CLI.INVALID_ARGUMENTS`, as the `migration ref policy` commands do.
- `add` with an id the ref already requires changes nothing, and so does `delete` with an id it does not require. The output says so.
- Both list the ids they changed. `--json` returns `{ ref: { name }, invariants, added }` for `add` and `{ ref: { name }, invariants, deleted }` for `delete`, where `invariants` is the ref's list after the command.

**`add` refuses an id no migration on disk provides,** with `MIGRATION.UNKNOWN_INVARIANT`, and leaves the file as it was. A migration provides an id once its `migration.ts` has been run with `node`, which writes the id into its `migration.json`. So the error lists the ids migrations provide and says what to do:

- Summary: "No migration provides this invariant"
- Why: "No migration provides "backfill-user-fone", so the ref cannot require it. Migrations provide "backfill-user-phone"."
- Next actions, as the command prints them:

  ```text
  → If you just wrote the dataTransform in a migration no database has applied, run its migration.ts with node, then run this command again: prisma migration ref invariant add staging backfill-user-fone
  → Or, if a database has applied that migration, provide the id in a new migration from the ref's contract to itself: while the emitted contract is the ref's contract, run this command, add a dataTransform with the id to the migration.ts it writes, and run that file with node: prisma migration new --from staging --name <name>
  → Then, if a database has applied that migration, run this command again: prisma migration ref invariant add staging backfill-user-fone
  → If an id is misspelt, name the id a migration provides.
  ```

**A promotion keeps both refs' invariants.** `migration ref set <a> <b>`, where `<b>` names a ref, writes `<b>`'s contract hash into `<a>` and the union of both refs' invariants, and keeps `<a>`'s policies. Its output names the ids it added, and `--json` returns them as `addedInvariants`. When `<a>` does not exist yet, it gets `<b>`'s invariants. When `<b>` is a hash, a migration directory, or `<dir>^` (the contract that migration starts from), the invariants stay as they are.

**Every ref writer writes the invariants sorted.** The ref file printer sorts them, so every command that writes a ref does, and the user refs it writes hold one id per line. The order of the list then depends only on its ids, not on the order they were added, so two branches that add the same ids write the same file, and a diff of the list shows only the ids that changed.

**Advancing a ref adds no invariants.** `db migrate`, `db update`, `db init` and `db sign` can advance a ref (`--advance-ref <name>`, or the `db` ref by default) to the contract the database reached. They keep the ref's invariants and add none. A ref's invariants say what the team requires of an environment. The data changes a database has had are recorded in the database itself, in its contract signature.

**No advice suggests deleting an invariant a migration provides.** No error, next action (the follow-up command an error offers), command output or skill advice names `migration ref invariant delete` as a response to a refusal, except the command itself and `MIGRATION.UNKNOWN_INVARIANT`. That error's advice for a ref that requires a misspelt id is to replace it: `delete` the misspelt id, then `add` the right one. The help of `delete` says that a refused deploy is not a reason to delete an id.

## Why

An id in a ref means "a database reaching this contract must have had this data change". Without a command, people and agents type ids into the JSON by hand, where a typo goes unnoticed until a deploy refuses. And a promotion that copied only staging's contract into production would let the next deploy to production skip a data change staging required.

**Why a promotion takes the union.** A promotion should never silently drop a data change production requires. Taking only staging's ids would drop the ones only production had, such as a hotfix's data change. Deleting an id is always a separate, explicit act.

**Why `add` checks the id.** A ref that requires an id no migration provides makes every deploy to it refuse with `MIGRATION.UNKNOWN_INVARIANT`. Refusing the id when it is added catches a typo where it is made, and tells an agent that wrote the `dataTransform` but has not run `migration.ts` what is missing.

**Why no advice suggests deleting an id.** A deploy that refuses because no route provides a data change is protecting the data. An agent that has just been refused acts on whatever the error offers it, so advice to delete the id would become a way to deploy without the data change. A misspelt id is the one exception: no migration provides it, so deleting it skips nothing.

## Consequences

- The operations behind the commands are not part of the control API, the programmatic interface a pipeline uses, for the reason ADR 334 gives for the policy commands: a pipeline only deploys.
- The ref file format does not change. Editing the file by hand keeps working, and the next command that writes the file sorts its invariants.
- `migration ref set` with a ref as its contract now changes the target ref's invariants, and its `--json` result gains `addedInvariants`.
- A source check in the CLI's tests fails if a file under a package's `src`, other than the command, the places the CLI mounts it, the list of command output schemas and the builder of `MIGRATION.UNKNOWN_INVARIANT`, names `ref invariant delete`. The skill and the docs may describe the command as reference; their advice is checked by review.
- The `prisma-8` skill documents the commands as reference beside the ref file format.

## Alternatives considered

- **An `--invariant` flag on `migration ref set`.** Rejected: adding an id is its own act, done after writing a migration or after a merge. `ref set` points a ref at a contract; the `ref policy` commands are separate from it for the same reason.
- **Adding ids when a migration is planned.** Rejected: the `invariantId` is usually written into `migration.ts` after `migration plan` has written the migration.
- **A promotion copying only the other ref's invariants.** Rejected: it silently drops ids only the target ref required.
- **`db migrate --to <ref> --advance-ref <name>` copying the invariants of the ref it migrates to.** Rejected: advancing a ref records where a database is, and the database's contract signature records which data changes it has had; neither is a promotion.
