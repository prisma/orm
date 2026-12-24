---
changes:
  - id: data-only-migration-needs-invariant-id
    summary: |
      `node migration.ts` now refuses a migration that starts and ends at the same contract when its data step has no `invariantId` (`MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT`). `db migrate` has never run such a migration. Give the step an `invariantId` and add it to the ref that must run it, or delete the migration.
    detection:
      glob: "**/migrations/**/migration.json"
      matches:
        - '(?<![\s\S])(?=[\s\S]*"from":\s*"([^"]+)")(?=[\s\S]*"to":\s*"\1")(?=[\s\S]*"providedInvariants":\s*\[\s*\])'
---

## `data-only-migration-needs-invariant-id`

A migration whose `from` and `to` are the same contract changes only data. `db migrate` runs it only when the ref it goes to requires an invariant the migration provides. A migration found by this entry provides none, so **it has not run on any database**, although `db migrate` reported success. Nothing in this release changes that rule; the commands now say so.

For each migration found, ask the user whether the data change is still wanted. If a later migration dropped the data it reads, it can no longer run.

- **Wanted, on PostgreSQL or MongoDB:** in its `migration.ts`, add an `invariantId` to the `dataTransform`: a name for this data change that no other migration provides, such as `invariantId: 'fill-plan-values'`. Run the file with `node`. Then, for each ref that names this contract and whose databases must have the change, run `prisma migration ref invariant add <ref> fill-plan-values`. The next `prisma db migrate --to <ref>` runs it. If the refs have moved on to another contract, leave this migration out: write the change again in a new migration from the ref's contract to itself (`prisma migration new --from <ref> --name <name>`, while the emitted contract is the ref's contract).
- **Wanted, on SQLite:** its `dataTransform` takes no `invariantId`. Run the SQL against each database, then delete the migration's directory.
- **Not wanted:** delete the migration's directory. No database has applied it.

`migration ref set`, `db migrate`, `db migrate --dry-run` and `migration status` can now report `MIGRATION.DATA_CHANGE_NOT_REQUIRED` or `MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT` as a warning, in `diagnostics` with `--json`. The exit code does not change.
