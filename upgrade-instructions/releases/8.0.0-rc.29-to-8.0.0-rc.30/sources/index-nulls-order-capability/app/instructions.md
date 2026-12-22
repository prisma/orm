---
changes:
  - id: postgres-lists-gain-index-nulls-order
    summary: |
      Every PostgreSQL version's capability list (`postgres15` to `postgres18`, and the mixins `+postgres15` to `+postgres18`) now includes `db.indexNullsOrder`, which a nulls placement on an index column, such as `@@index([sort(createdAt, Desc, nulls: Last)])`, requires. A contract built from one of these lists emits a new profile hash, so each database signed with the old contract is signed again.
    detection:
      glob: "**/contract.json"
      matches:
        - '"target":\s*"postgres"'
  - id: index-nulls-needs-capability
    summary: |
      A nulls placement on an index column, `nulls: First` or `nulls: Last` in `sort(...)` in `@@index`, now requires the contract to require `db.indexNullsOrder`, and `prisma contract emit` refuses a schema that places nulls without it. Only the PostgreSQL lists have the key: MySQL, MariaDB and SQLite keep no nulls placement in an index.
    detection:
      glob: "**/*.prisma"
      matches:
        - 'sort\([^)]*\bnulls\s*:\s*(?:First|Last)'
---

## `postgres-lists-gain-index-nulls-order`

`detection` finds each PostgreSQL `contract.json`, whichever capabilities it lists. It also finds the ones that do not change: a contract whose keys are written out one by one. Detection also matches the snapshots under `migrations/snapshots/`. Those snapshots are the history of past migrations: leave them as they are, apart from the ones `prisma contract emit` rewrites itself.

For each contract the project emits:

1. Run `prisma contract emit`. These contracts now list `db.indexNullsOrder` and have a new profile hash:
   - a contract built from `postgres15` to `postgres18`, or from the matching mixins in a `capabilities` block;
   - a contract built from one of those lists with keys filtered out, such as `postgres18.filter((key) => key !== 'db.distinctOn')`;
   - a PostgreSQL contract that listed no capabilities, once you have added the list. Add it before you emit: see `postgres-schema-lists-capabilities` for a Prisma schema, `postgres-define-contract-lists-capabilities` for `defineContract`, `prisma7-schema-lists-capabilities` for a Prisma 7 schema, or `postgres-built-source-lists-capabilities` for a source the config builds with `prismaContract` or `prisma7Contract`. A source the config builds itself is not refused without the list, and emits an empty one.

   A contract whose keys are written out one by one does not change. Add `db.indexNullsOrder` to it only when one of its indexes places nulls, then run `prisma contract emit` again and follow steps 2 to 4. If the project uses an extension with its own contract, such as Supabase, steps 2 to 4 still apply, because that extension's contract changes.
2. Commit what `prisma contract emit` writes. That is the contract, the migration snapshot of the current contract if it rewrote one, and, in a project that uses an extension with its own contract (such as Supabase), that extension's current contract in the project's snapshot store, which `prisma contract emit` replaces because the installed extension's contract changed in the same way.
3. Deploy the new code to each environment.
4. Sign each database that existed before the deploy, because its signature records the old profile hash:
   - Run `prisma db sign --no-advance-ref` against the database once, after the new code is live against it. This signs the extensions' contract spaces for their new lists too.
   - If the database's change policy refuses it, run the same command with `--force`. Ask the user before running `--force` against production.
   - A deploy that runs `db migrate` still needs this `db sign`: `db migrate` signs for the new list only when it applies a migration.

If the release you upgrade across also adds `db.fullJoin` and `db.rightJoin` to the PostgreSQL lists, one emit, one deploy and one `db sign` cover both.

## `index-nulls-needs-capability`

`detection` finds each Prisma schema with a `sort(...)` that places nulls. For each one, run `prisma contract emit`. A schema whose contract lists its capabilities and lacks the key is refused at each such `sort(...)` with `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET`, whose message names the field and `db.indexNullsOrder`:

- **PostgreSQL, a contract built from `+postgres15` to `+postgres18`** (or from `postgres15` to `postgres18` in `requiredCapabilities`): the list has the key, and the schema emits as before, with the new profile hash of `postgres-lists-gain-index-nulls-order`.
- **PostgreSQL, a contract whose keys are written out one by one:** add `db.indexNullsOrder` to the `capabilities` block, or to `requiredCapabilities`, then emit, commit, deploy and sign as in `postgres-lists-gain-index-nulls-order`.
- **MySQL, MariaDB and SQLite:** no version of these databases provides `db.indexNullsOrder`. Remove the `nulls:` argument from the `sort(...)`, keeping its direction; a `sort(...)` left with neither a direction nor `nulls:` becomes the plain field. These databases cannot hold a nulls placement in an index, so removing it changes no database. Do not add the key to the contract: signing refuses a key no version of the database provides.
