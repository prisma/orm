---
changes:
  - id: postgres-lists-gain-index-nulls-order
    summary: |
      Every PostgreSQL version's capability list (`postgres15` to `postgres18`, and the mixins `+postgres15` to `+postgres18`) now includes `db.indexNullsOrder`, which a nulls placement on an index column, such as `@@index([sort(createdAt, Desc, nulls: Last)])`, requires. A contract built from one of these lists, or a PostgreSQL contract that lists none and gets the default list, emits a new profile hash, so each database signed with the old contract is signed again.
    detection:
      glob: "**/contract.json"
      matches:
        - '"db\.distinctOn"'
  - id: index-nulls-needs-capability
    summary: |
      A nulls placement on an index column, `nulls: First` or `nulls: Last` in `sort(...)` in `@@index`, now requires the contract to require `db.indexNullsOrder`, and `prisma contract emit` refuses a schema that places nulls without it. Only the PostgreSQL lists have the key: MySQL, MariaDB and SQLite keep no nulls placement in an index.
    detection:
      glob: "**/*.prisma"
      matches:
        - 'sort\([^)]*\bnulls\s*:\s*(?:First|Last)'
---

## `postgres-lists-gain-index-nulls-order`

`detection` finds each `contract.json` built from a PostgreSQL version list: every one of them includes `db.distinctOn`, and no MySQL, MariaDB or SQLite list does. A contract whose keys are written out one by one, without that key, is not found, and it does not change either. Detection also matches the snapshots under `migrations/snapshots/`. Those snapshots are the history of past migrations: leave them as they are, apart from the ones `prisma contract emit` rewrites itself.

For each contract an extension emits, including the contract space it ships, and each contract of its example projects and test projects:

1. Run `prisma contract emit`. A contract built from `postgres15` to `postgres18`, or from the matching mixins in a `capabilities` block, or a PostgreSQL contract that lists no capabilities and so gets the default list, now lists `db.indexNullsOrder` and has a new profile hash. A contract whose keys are written out one by one does not change; add `db.indexNullsOrder` to it only when one of its indexes places nulls.
2. Commit what `prisma contract emit` writes. That is the contract, the migration snapshot of the current contract if it rewrote one, and, in a project that installs another extension with its own contract (such as Supabase), that extension's current contract in the project's snapshot store, which `prisma contract emit` replaces because the installed extension's contract changed in the same way.
3. Deploy the new code to each environment.
4. Sign each database that existed before the deploy once, after the new code is live against it, with `prisma db sign --no-advance-ref`, because its signature records the old profile hash. This signs the extensions' contract spaces for their new lists too. If the database's change policy refuses it, run the same command with `--force`; ask the user before running `--force` against production. `db migrate` signs for the new list only when it applies a migration, so a deploy that runs `db migrate` still needs this one `db sign`.

If the release you upgrade across also adds `db.fullJoin` and `db.rightJoin` to the PostgreSQL lists, one emit, one deploy and one `db sign` cover both.

## `index-nulls-needs-capability`

`detection` finds each Prisma schema with a `sort(...)` that places nulls. For each one, run `prisma contract emit`. A schema whose contract lists its capabilities and lacks the key is refused at each such `sort(...)` with `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET`, whose message names the field and `db.indexNullsOrder`:

- **PostgreSQL, a contract built from `+postgres15` to `+postgres18`** (or from `postgres15` to `postgres18` in `requiredCapabilities`), or one that lists no capabilities: the list has the key, and the schema emits as before, with the new profile hash of `postgres-lists-gain-index-nulls-order`.
- **PostgreSQL, a contract whose keys are written out one by one:** add `db.indexNullsOrder` to the `capabilities` block, or to `requiredCapabilities`, then emit, commit, deploy and sign as in `postgres-lists-gain-index-nulls-order`.
- **MySQL, MariaDB and SQLite:** no version of these databases provides `db.indexNullsOrder`. Remove the `nulls:` argument from the `sort(...)`, keeping its direction; a `sort(...)` left with neither a direction nor `nulls:` becomes the plain field. These databases cannot hold a nulls placement in an index, so removing it changes no database. Do not add the key to the contract: signing refuses a key no version of the database provides.
