---
changes:
  - id: code-reads-required-capabilities
    summary: |
      A contract of every database, MongoDB included, stores what it requires as `requiredCapabilities` in place of `capabilities`, with each key prefixed by who provides it: `conn.interactiveTransactions` for the connection, and `db.` for every other key. Code that reads `contract.capabilities` reads `contract.requiredCapabilities`: the list is sorted capability keys, so `contract.capabilities.sql.returning` becomes `contract.requiredCapabilities.includes('db.returning')`, and `contract.capabilities.postgres.distinctOn` becomes `contract.requiredCapabilities.includes('db.distinctOn')`. A contract built by hand, such as one in a test, renames its field and keys the same way. `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are lists of keys too, such as `['conn.interactiveTransactions', 'db.enums', …]`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bcontract\s*(?:\?\.|\.)\s*capabilities\b'
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
        - '\b(?:mysql|mariadb|sqlite)AdapterCapabilities\s*(?:\?\.|\.)\s*sql\b'
        - 'Object\.(?:entries|keys|values)\(\s*[\w.?]*\.(?:required)?[cC]apabilities\b'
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

A contract used to store the capabilities it requires as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL databases share and `postgres.` for PostgreSQL's own. It now stores them as `requiredCapabilities`, each key in the namespace of who provides it: `conn.` for the connection, whose only key is `conn.interactiveTransactions`, and `db.` for every other key, which the database provides. The field holds the keys as a list, sorted and without duplicates. A MongoDB contract's list stays empty, under its new name.

Change code that reads the list:

| Before | After |
| --- | --- |
| `contract.capabilities` | `contract.requiredCapabilities` |
| `contract.capabilities.sql.returning` | `contract.requiredCapabilities.includes('db.returning')` |
| `contract.capabilities.postgres.distinctOn` | `contract.requiredCapabilities.includes('db.distinctOn')` |
| `contract.capabilities.sql.interactiveTransactions` | `contract.requiredCapabilities.includes('conn.interactiveTransactions')` |
| Code that walks the groups and their flags, such as `Object.entries(contract.capabilities).flatMap(([namespace, flags]) => Object.entries(flags)…)` | Iterate `contract.requiredCapabilities` directly: each entry is a key such as `db.returning`. Renaming the field alone still compiles, because `Object.entries` accepts an array, but walks the characters of each key. |

A contract built by hand, not emitted, such as a JSON object in a test, renames its field and its keys the same way:

```json
"requiredCapabilities": ["conn.interactiveTransactions", "db.jsonAgg", "db.returning"]
```

A key whose prefix is neither `db.` nor `conn.` is read as written, and neither signing nor the client's connection check selects it.

`mysqlAdapterCapabilities` from `@prisma/orm-target-mysql/adapter`, `mariadbAdapterCapabilities` from `@prisma/orm-target-mariadb/adapter` and `sqliteAdapterCapabilities` from `@prisma/orm-target-sqlite/adapter` are lists of keys the same way: `mysqlAdapterCapabilities.sql.enums` becomes `mysqlAdapterCapabilities.includes('db.enums')`. Each now also lists `conn.interactiveTransactions`.

## `stored-contract-needs-the-upgrade-script`

The emitted `contract.json` and each migration snapshot under `migrations/snapshots/<hash>/` that a release candidate wrote store `capabilities`. This release refuses to read such a `contract.json`, for every database, with `CONTRACT.VALIDATION_FAILED`:

> This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED

The client, `prisma db sign`, `prisma db verify` and the migration commands all read these files. Follow the `contract-hash-inputs` instructions of this release: their script renames the field, writes the keys as a sorted list in every contract and snapshot, and in the type of the list in the `contract.d.ts` beside each, and they then have you run `prisma contract emit`.
