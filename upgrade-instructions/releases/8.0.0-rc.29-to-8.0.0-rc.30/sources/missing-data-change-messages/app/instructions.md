---
changes:
  - id: no-invariant-path-payload
    summary: |
      `MIGRATION.NO_INVARIANT_PATH` now has the same payload from `prisma db migrate`, `prisma db migrate --dry-run` and `prisma migration status --to <ref>`: `spaceId`, `fromHash`, `targetHash`, `required`, `missing`, `providedBy`, `structuralPath`, and `ref` when a ref was named. `missing` lists only the data changes no path provides; it used to list every data change missing from the path `db migrate` takes. `required` lists only the data changes the database's contract signature does not record; `db migrate` used to list every one the ref requires. `spaceId` is always present; `db migrate` used to leave it out for the application space. The dry run used to give only `spaceId` and `missing`.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs}"
      matches: "NO_INVARIANT_PATH"
  - id: status-data-changes-pending
    summary: |
      `prisma migration status --to <ref>` marks pending the migrations `db migrate --to <ref>` would run. These include data-only migrations that provide data changes the ref requires and the database's contract signature does not record, even one the ledger records as applied. A database at the ref's contract whose signature lacks such a data change is now `pending`, not `Up to date` (`state: "pending"`, not `"up-to-date"`). The headline counts those migrations (`N pending, providing data changes <names>`), and the `MIGRATION.MISSING_INVARIANTS` diagnostic's next action is `db migrate --to <ref>`.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs}"
      matches: "MISSING_INVARIANTS|[\"']up-to-date[\"']|migration status[^\\n;&|`]*--to\\b"
---

# Messages about missing data changes

## `no-invariant-path-payload`

A ref names the contract a database must reach, and the data changes it must have had on the way. A data change is a `dataTransform` a migration runs, named by its `invariantId`. When no migration path from the database's contract to the ref's contract provides all of them, `db migrate`, its dry run and `migration status --to <ref>` now refuse with the same error. Only the last command of its fix differs. From `db migrate`, it is the `db migrate` that was run; from `migration status`, it is `db migrate --to <ref>`. The fix is to add one migration that provides the data changes. It no longer suggests changing the ref.

For code that reads the error's `meta`:

1. Read `missing` as the data changes no path provides. It no longer lists a data change that some path provides. Code that treated every entry in `missing` as unreachable needs no change. To get the data changes missing from the path `db migrate` takes, compute `required` minus the `invariants` of the edges in `structuralPath`.
2. Read `required` as the data changes the database's contract signature does not record. `db migrate` used to put every data change the ref lists there. For the full list, read the ref file's `invariants`.
3. Expect `spaceId` on every `NO_INVARIANT_PATH`, `app` for the application space. Code that took a missing `spaceId` to mean the application space should read the value instead.
4. Read `providedBy` (`[{ invariantId, migrations }]`) for the data changes a new migration must provide, each with the directory names of the migrations that provide it elsewhere. When `missing` is empty, `providedBy` names the data changes missing from the path `db migrate` takes.
5. The dry run's error now has the same fields as the run's. `meta.spaceId` and `meta.missing` are still there.

## `status-data-changes-pending`

Scripts that treat `Up to date` in `migration status` output as "nothing to deploy" keep working. For a database that still needs a data change, status no longer prints `Up to date`. Its pending count now matches what `db migrate --to <ref>` and its dry run would run. To act on it, run the command the status prints, `prisma db migrate --to <ref>`.

Code that reads `migration status --json` sees the same change. Where it used to see `spaces[].state: "up-to-date"` and no `pending` migrations, it now sees `state: "pending"`, and the data-only migrations are marked `status: "pending"`. A data-only migration the ledger records as applied can be `pending` again: `db migrate` runs it again when the ref requires a data change it provides and the database's contract signature does not record that data change. The `MIGRATION.MISSING_INVARIANTS` diagnostic names the data changes.
