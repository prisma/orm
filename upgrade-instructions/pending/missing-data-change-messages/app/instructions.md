---
changes:
  - id: no-invariant-path-payload
    summary: |
      `MIGRATION.NO_INVARIANT_PATH` has one payload from `prisma db migrate`, `prisma db migrate --dry-run` and `prisma migration status --to <ref>`: `spaceId`, `fromHash`, `targetHash`, `required`, `missing`, `providedBy`, `structuralPath` and, when a ref was named, `ref`. `missing` now lists only the data changes no route to the target provides; it used to list every one the route `db migrate` would take lacked. `required` lists only those the database has not had; from `db migrate` it used to list every id the ref requires. `spaceId` is now always present; `db migrate` used to leave it out for the application space. The dry run used to give only `spaceId` and `missing`.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs}"
      matches: "NO_INVARIANT_PATH"
  - id: status-data-changes-pending
    summary: |
      `prisma migration status --to <ref>` marks pending the migrations `db migrate --to <ref>` runs, including the data-only migrations that provide data changes the ref requires and the database has not had, even one the ledger records as applied. A database at the ref's contract that lacks such a data change is now `pending` with those migrations counted (`N pending, with data changes <ids>`), not `Up to date` and `state: "up-to-date"`. The `MIGRATION.MISSING_INVARIANTS` diagnostic's next action is `db migrate --to <ref>`.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs}"
      matches: "MISSING_INVARIANTS|[\"']up-to-date[\"']|migration status[^\\n;&|`]*--to\\b"
---

# Messages about missing data changes

## `no-invariant-path-payload`

A ref names the contract a database must reach and the data changes (the `invariantId`s of `dataTransform`s) it must have had on the way. When no route from the database's contract to the ref's contract passes through the migrations that provide them, `db migrate`, its dry run and `migration status --to <ref>` now refuse with the same error; only the last command of its fix differs, the `db migrate` that was run or, from `migration status`, `db migrate --to <ref>`. Its advice is to add a migration on the route that provides each missing data change; it no longer suggests changing the ref.

For code that reads the error's `meta`:

1. Read `missing` as the data changes no route provides. A data change a migration on the route provides is no longer listed there, so code that treated every id in `missing` as unreachable needs no change; code that compared `missing` with the ids the route lacks should compare with `required` minus the `invariants` of the edges in `structuralPath`.
2. Read `required` as the data changes the database has not had, not every id the ref lists, which `db migrate` used to put there. For the ref's full list, read the ref file's `invariants`.
3. Expect `spaceId` on every `NO_INVARIANT_PATH`, the application space's included (`app`); code that took a missing `spaceId` to mean the application space can read the value instead.
4. Read `providedBy` (`[{ invariantId, migrations }]`, by migration directory name) for the ids a migration added on every route must provide, and the migrations that provide each. When `missing` is empty, each id is on some route but no one route provides them all, and `providedBy` names the ones the route `db migrate` takes lacks.
5. If you read the dry run's error, it now has the same fields as the run's; `meta.spaceId` and `meta.missing` are still there.

## `status-data-changes-pending`

Scripts that read `migration status` output and treat `Up to date` as "nothing to deploy" keep working: a database that still needs a data change no longer prints it, and its pending count now matches what `db migrate --to <ref>` and its dry run run. To act on it, run the command the status prints, `prisma db migrate --to <ref>`.

Code that reads `migration status --json` and treats `spaces[].state: "up-to-date"` or an empty set of `pending` migrations as nothing to deploy now sees `state: "pending"` and the data-only migrations marked `status: "pending"` in that case. A data-only migration the ledger records as applied can be `pending` again when the ref requires a data change it provides and the database's signature does not record it, because `db migrate` runs it again. The `MIGRATION.MISSING_INVARIANTS` diagnostic names the data changes.
