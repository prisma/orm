---
changes:
  - id: sqlite-prisma-tables-renamed
    summary: |
      On SQLite, Prisma's own tables `_prisma_marker` and `_prisma_ledger` are replaced by `prisma_signatures` (one row per contract space: `space`, `core_hash`, `profile_hash`, `invariants`, `signed_at`), `prisma_config` (at most one row, the database's policies in `policies`) and `prisma_ledger`. The first `db migrate`, `db update`, `db init` or `db sign` of this release moves the rows and drops the old tables. Queries, scripts and project docs that name `_prisma_marker` or `_prisma_ledger` name the new tables instead.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_(?:marker|ledger)\b'
---

# Prisma's own tables on SQLite have new names

## `sqlite-prisma-tables-renamed`

Every service and pipeline that changes a SQLite database must move to this release at the same time. Once this release has moved a database's tables, a release candidate's command-line tool no longer finds them, concludes the database was never migrated, and applies every migration again from the beginning.

Search the project for `_prisma_marker` and `_prisma_ledger`, outside `node_modules`, build output and planned migrations. Search planned migrations too, but only to read: a migration's hash covers its SQL, so this upgrade does not edit them. If a planned migration that names one of these tables will still run on a database that has not applied it, stop and tell the user that from this release it fails there, because the table no longer exists; the user decides how to replace it. In each other match:

- Where it reads which contract a space was signed with, its hashes or its invariants, name `prisma_signatures`. Use `signed_at` where it used `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone.
- Where it reads the policies from `meta` on the application's row (`json_extract(meta, '$.policies')`), read the `policies` column of `prisma_config`.
- Where it reads the ledger, name `prisma_ledger`. Its columns `contract_json_before` and `contract_json_after` are gone; no release wrote them.

`prisma_signatures` and `prisma_ledger` also have rows for the space `_prisma`, the contract space of Prisma's own tables. A query or a doc that lists every space should leave it out or say it is there. For example:

```sql
-- Before
SELECT space, core_hash FROM _prisma_marker ORDER BY space;

-- After
SELECT space, core_hash FROM prisma_signatures WHERE space <> '_prisma' ORDER BY space;
```

A view or trigger that names `_prisma_marker` or `_prisma_ledger` stops the first command before anything changes, and the message names the table. Drop it, run the command, then create it again over the new tables.

A project table named `prisma_signatures`, `prisma_config` or `prisma_ledger` also stops the first command, and the planner refuses a contract that declares one. Map the model to another table name in the contract, and rename the table in the database with `ALTER TABLE "<table>" RENAME TO <new name>` before running the command.
