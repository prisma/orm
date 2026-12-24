---
changes:
  - id: data-only-migration-needs-invariant-id
    summary: |
      `node migration.ts` now refuses to write a new migration that starts and ends at the same contract when its data step has no `invariantId`, and warns when it reproduces one already on disk (`MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT`). `db migrate` has never run such a migration. Give the step an `invariantId` and add it to your head ref, or delete the migration.
    detection:
      glob: "**/migrations/**/migration.json"
      matches:
        - '(?<![\s\S])(?=[\s\S]*"from":\s*"([^"]+)")(?=[\s\S]*"to":\s*"\1")(?=[\s\S]*"providedInvariants":\s*\[\s*\])'
---

## `data-only-migration-needs-invariant-id`

A migration whose `from` and `to` are the same contract changes only data. `db migrate` runs it only when the ref it goes to requires an invariant the migration provides. A migration found by this entry provides none, so **it has not run on any database**, although `db migrate` reported success. Nothing in this release changes that rule; the commands now say so.

For each migration found in your extension:

- **The change is still wanted:** in its `migration.ts`, add an `invariantId` to the data operation, prefixed with your extension's id, such as `invariantId: 'audit:fill-actor'`. Run the file with `node`, and add the id to the `invariants` of the head ref your extension ships. `db migrate` then runs it in each application that installs the new version.
- **The change is not wanted:** delete the migration's directory. No database has applied it.
