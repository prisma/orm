# ADR 350 — A person changes the invariants a ref requires with `migration ref invariant`, and a promotion keeps both refs' invariants

**Status:** Accepted
**Date:** 2026-12-21
**Amends:** [ADR 176 — Data migrations as invariant-guarded transitions](ADR%20176%20-%20Data%20migrations%20as%20invariant-guarded%20transitions.md), [ADR 218 — Refs with paired contract snapshots and universal graph-node invariant](ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

## At a glance

A ref file names the contract a database must reach and the data changes it must have had on the way. Each id in `invariants` is the `invariantId` of a `dataTransform` in some migration:

```json
{ "formatVersion": 1, "hash": "…", "invariants": ["backfill-user-phone"] }
```

A team records a data change with a command instead of typing the id into the JSON, and promotes staging to production without losing staging's data changes:

```text
$ prisma migration ref invariant add production backfill-user-phone
✔ Ref production now requires these invariants (migrations/app/refs/production.json)
  • backfill-user-phone
ℹ No database was changed. A deploy to production takes a route that runs each data change the database has not had.

$ prisma migration ref set production staging
✔ Set ref "production" → 9f1e2d3…
ℹ Added the invariants staging requires: split-user-name.
```

## Decision

**`migration ref invariant add <ref> <id>...` and `migration ref invariant delete <ref> <id>...` edit the `invariants` of a ref file.** Like `migration ref policy` ([ADR 334](ADR%20334%20-%20A%20person%20changes%20the%20policies%20a%20ref%20declares%20by%20hand%20or%20with%20migration%20ref%20policy.md)), they rewrite only that file, keep its `hash` and `policies`, and never connect to a database. They refuse the `head` ref, a ref that does not exist and a ref file that is not valid, with the errors every ref command gives. An id that is already required, given to `add`, or not required, given to `delete`, changes nothing, and the output says so. Both report the ids they changed, and `--json` carries the ref, its invariants after the command, and the ids added or deleted.

**`add` refuses an id no migration on disk provides,** with `MIGRATION.UNKNOWN_INVARIANT`, and leaves the file as it was. A migration provides an id once its `migration.ts` has been run with `node`, which writes the id into its `migration.json`. So the error lists the ids migrations provide and says: if you just wrote the `dataTransform`, run its `migration.ts`, then `add` again.

**A promotion keeps both refs' invariants.** `migration ref set <a> <b>`, where `<b>` names a ref, writes `<b>`'s contract hash into `<a>` and the union of both refs' invariants, and keeps `<a>`'s policies. Its output names the ids it added. When `<a>` does not exist yet, it gets `<b>`'s invariants. When `<b>` is a hash, a migration or `<dir>^`, the invariants stay as they are.

**Every ref writer writes the invariants sorted, one per line.** The ref file printer sorts them, so every command that writes a ref does. Two branches that each add an id then produce a small, readable merge conflict instead of two lines appended at the same place.

**`--advance-ref` does not carry invariants.** `db migrate --advance-ref`, `db update`, `db init` and `db sign` move a ref to the contract a database reached. They keep the ref's invariants and add none: the invariants say what the team requires of that environment, not what one database has had, which its contract signature already records.

**No advice suggests deleting an invariant a migration provides.** No error, next action or command output names `migration ref invariant delete`, except the command itself and `MIGRATION.UNKNOWN_INVARIANT`, whose advice replaces a misspelt id: `delete` the misspelt id, then `add` the right one. The help of `delete` says that a refused deploy is not a reason to delete an id.

## Why

An id in a ref means "a database reaching this contract must have had this data change". Before these commands, agents typed ids into the JSON by hand, and `ref set production staging` copied staging's contract but not its ids, so the next deploy to production could skip a data change staging required.

**Why a promotion takes the union.** A promotion should never silently drop a data change production requires. Taking only staging's ids would drop the ones only production had, such as a hotfix's data change. Deleting an id is always a separate, explicit act.

**Why `add` checks the id.** A ref that requires an id no migration provides makes every deploy to it refuse with `MIGRATION.UNKNOWN_INVARIANT`. Refusing the id when it is added catches a typo where it is made, and tells an agent that wrote the `dataTransform` but has not run `migration.ts` what is missing.

**Why no advice suggests deleting an id.** A deploy that refuses because no route provides a data change is protecting the data. An agent that has just been refused acts on whatever the error offers it, so advice to delete the id would become a way to deploy without the data change. A misspelt id is the one exception: no migration provides it, so deleting it skips nothing.

## Consequences

- The operations behind the commands are not part of the control API, for the reason ADR 334 gives for the policy commands: a pipeline only deploys.
- The ref file format does not change. Editing the file by hand keeps working, and the next command that writes the file sorts its invariants.
- `migration ref set` with a ref as its contract now changes the target ref's invariants, and its `--json` result gains `addedInvariants`.
- A source check in the CLI's tests fails if a file under a package's `src`, other than the command, the places the CLI mounts it and the builder of `MIGRATION.UNKNOWN_INVARIANT`, names `ref invariant delete`.
- The `prisma-8` skill documents the commands as reference beside the ref file format.

## Alternatives considered

- **An `--invariant` flag on `migration ref set`.** Rejected: adding an id is its own act, done after writing a migration or after a merge. `ref set` points a ref at a contract; the `ref policy` commands are separate from it for the same reason.
- **Adding ids when a migration is planned.** Rejected: the `invariantId` is usually written into `migration.ts` after `migration plan` has written the migration.
- **A promotion copying only the other ref's invariants.** Rejected: it silently drops ids only the target ref required.
- **`--advance-ref` copying the invariants of a ref given as `--to`.** Rejected: advancing a ref records where a database is, and the database's contract signature records which data changes it has had; neither is a promotion.
