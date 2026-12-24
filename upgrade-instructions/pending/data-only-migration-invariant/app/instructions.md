---
changes:
  - id: data-only-migration-needs-invariant-id
    summary: |
      `node migration.ts` now refuses to write a new migration that starts and ends at the same contract when its data step has no `invariantId`, and warns when it reproduces one already on disk (`MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT`). `db migrate` has never run such a migration. Give the step an `invariantId` and add it to the ref that must run it, or delete the migration.
    detection:
      glob: "**/migrations/**/migration.json"
      matches:
        - '(?<![\s\S])(?=[\s\S]*"from":\s*"([^"]+)")(?=[\s\S]*"to":\s*"\1")(?=[\s\S]*"providedInvariants":\s*\[\s*\])'
---

## `data-only-migration-needs-invariant-id`

A migration whose `from` and `to` are the same contract changes only data. `db migrate` runs it only when the ref it goes to requires an invariant the migration provides. A migration found by this entry provides none, so **it has not run on any database**, although `db migrate` reported success. Nothing in this release changes that rule; the commands now say so.

The `0.13` to `0.14` upgrade guide told projects with a native PostgreSQL enum to write such a migration, with an `ALTER` whose class is `data`, so a project that followed it is likely to have one. If `prisma db verify` passes, the enum was converted some other way and the migration is not wanted.

For each migration found, ask the user whether the data change is still wanted. If a later migration dropped the data it reads, it can no longer run.

- **Wanted:** first check what has changed since it was written, because running it late can overwrite newer values. If people could edit the field it fills, make it fill only what is empty, as the Prisma 8 skill shows in `references/migrations-live-app-cases.md` § *People can already edit the new field*. Then, in its `migration.ts`, add an `invariantId` to the operation whose class is `data`, usually a `dataTransform`: a name for this data change that no other migration provides, such as `invariantId: 'fill-plan-values'`. Run the file with `node`. Then, for each ref that names this contract and whose databases must have the change, run `prisma migration ref invariant add <ref> fill-plan-values`. The next `prisma db migrate --to <ref>` runs it. If the refs have moved on to another contract, leave this migration out: write the change again in a new migration from the ref's contract to itself (`prisma migration new --from <ref> --name <name>`, while the emitted contract is the ref's contract).
  On SQLite, `dataTransform` takes no `invariantId`: add it to the operation it returns, as in `{ ...dataTransform({ … }), invariantId: 'fill-plan-values' }`. MySQL and MariaDB have no `dataTransform`: add the `invariantId` to the `rawSql` operation itself.
- **Not wanted:** delete the migration's directory. No database has applied it.

`migration ref set`, `db migrate`, `db migrate --dry-run` and `migration status` can now report `MIGRATION.DATA_CHANGE_NOT_RUN` with severity `warn` or `info`, in `diagnostics` with `--json`. The exit code does not change. The control API's `migrate` returns the same reports in `diagnostics` on its successful result; code that deploys with it can print them.
