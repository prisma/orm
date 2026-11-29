---
changes:
  - id: code-reads-required-capabilities
    summary: |
      A contract of every database, MongoDB included, stores what it requires as `requiredCapabilities` in place of `capabilities`, with each key prefixed by who provides it: `conn.interactiveTransactions` for the connection, and `db.` for every other key. Code that reads `contract.capabilities` reads `contract.requiredCapabilities`: `contract.capabilities.sql.returning` becomes `contract.requiredCapabilities.db.returning`, and `contract.capabilities.postgres.distinctOn` becomes `contract.requiredCapabilities.db.distinctOn`. A contract built by hand, such as one in a test, renames its field and keys the same way. `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` group their flags under `db` and `conn` too.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bcontract\s*(?:\?\.|\.)\s*capabilities\b'
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
        - '\b(?:mysql|mariadb|sqlite)AdapterCapabilities\s*(?:\?\.|\.)\s*sql\b'
  - id: stored-contract-needs-the-upgrade-script
    summary: |
      This release refuses to read a `contract.json` that a release candidate wrote, for every database, with `CONTRACT.VALIDATION_FAILED`, because it stores `capabilities`. A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. Run the `contract-hash-inputs` script of this release, which rewrites both, and then `prisma contract emit`, as the `contract-hash-inputs` instructions say. For PostgreSQL, see also `postgres-emitted-contract-is-emitted-again` in the `capabilities-by-database-version` instructions.
    detection:
      glob: "**/contract.json"
      matches:
        - '(?<![\s\S])(?![\s\S]*"requiredCapabilities")(?![\s\S]*"target"\s*:\s*"postgres")(?=[\s\S]*"targetFamily")[\s\S]*"capabilities"\s*:'
---

# A contract stores what it requires as `requiredCapabilities`

These changes apply to a project on any database. The `capabilities-by-database-version` instructions of this release cover what else changes for PostgreSQL.

## `code-reads-required-capabilities`

A contract used to store the capabilities it requires as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL databases share and `postgres.` for PostgreSQL's own. It now stores them as `requiredCapabilities`, each key in the namespace of who provides it: `conn.` for the connection, whose only key is `conn.interactiveTransactions`, and `db.` for every other key, which the database provides. A MongoDB contract's list stays empty, under its new name.

Change code that reads the list:

| Before | After |
| --- | --- |
| `contract.capabilities` | `contract.requiredCapabilities` |
| `contract.capabilities.sql.returning` | `contract.requiredCapabilities.db.returning` |
| `contract.capabilities.postgres.distinctOn` | `contract.requiredCapabilities.db.distinctOn` |
| `contract.capabilities.sql.interactiveTransactions` | `contract.requiredCapabilities.conn.interactiveTransactions` |

A contract built by hand, not emitted, such as a JSON object in a test, renames its field and its keys the same way:

```json
"requiredCapabilities": {
  "db": { "returning": true, "jsonAgg": true },
  "conn": { "interactiveTransactions": true }
}
```

A namespace other than `db` and `conn` is refused when the contract is read, with `CONTRACT.VALIDATION_FAILED`.

`mysqlAdapterCapabilities` from `@prisma/orm-target-mysql/adapter`, `mariadbAdapterCapabilities` from `@prisma/orm-target-mariadb/adapter` and `sqliteAdapterCapabilities` from `@prisma/orm-target-sqlite/adapter` group their flags the same way: `mysqlAdapterCapabilities.sql.enums` becomes `mysqlAdapterCapabilities.db.enums`. Each now also lists `conn.interactiveTransactions`.

## `stored-contract-needs-the-upgrade-script`

The emitted `contract.json` and each migration snapshot under `migrations/snapshots/<hash>/` that a release candidate wrote store `capabilities`. This release refuses to read such a `contract.json`, for every database, with `CONTRACT.VALIDATION_FAILED`:

> This contract was written by an earlier release of Prisma, whose list of the capabilities a contract requires this release cannot read. This release stores it as `requiredCapabilities`, with each key prefixed by who provides it, `db.` for the database or `conn.` for the connection. Run the `contract-hash-inputs` upgrade script on the project, which rewrites the emitted contract and every migration snapshot, then emit the contract again with `prisma contract emit`.

The client, `prisma db sign`, `prisma db verify` and the migration commands all read these files. Follow the `contract-hash-inputs` instructions of this release: their script renames the field and the keys in every contract and snapshot, and in the type of the list in the `contract.d.ts` beside each, and they then have you run `prisma contract emit`.
