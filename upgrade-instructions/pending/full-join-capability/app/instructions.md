---
changes:
  - id: capability-lists-gain-outer-joins
    summary: |
      Every PostgreSQL version's capability list (`postgres15` to `postgres18`, and the mixins `+postgres15` to `+postgres18`) now includes `db.fullJoin` and `db.rightJoin`, and the MySQL and MariaDB lists (`mysql8_4`, `mariadb10_11`) now include `db.rightJoin`. A contract built from one of these lists emits a new profile hash, so each database signed with the old contract is signed again.
    detection:
      glob: "**/contract.json"
      matches:
        - '"db\.(?:lateral|defaultInInsert)"'
  - id: outer-joins-need-capabilities
    summary: |
      `outerFullJoin()` now requires the contract to require `db.fullJoin`, and `outerRightJoin()` requires `db.rightJoin`. MySQL and MariaDB have no `FULL JOIN`, so `outerFullJoin()` is a type error there. SQLite added both joins in 3.39: the new list `sqlite3_39` (mixin `+sqlite3_39`) has both keys, and `sqlite3_38` has neither. Without the key, the method is a type error and, when called, `ORM.CAPABILITY_MISSING`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.outer(?:Full|Right)Join\('
---

## `capability-lists-gain-outer-joins`

`detection` finds each `contract.json` built from a version list: every PostgreSQL, MySQL and MariaDB version list includes `db.lateral` or `db.defaultInInsert`. A contract whose keys are written out one by one, without those keys, is not found, and it does not change either. Detection also matches the snapshots under `migrations/snapshots/`. Those snapshots are the history of past migrations: leave them as they are, apart from the ones `prisma contract emit` rewrites itself.

For each contract the project emits:

1. Run `prisma contract emit`. A contract built from `postgres15` to `postgres18`, `mysql8_4` or `mariadb10_11`, or from the matching mixins in a `capabilities` block, now lists the new keys and has a new profile hash. A contract whose keys are written out one by one does not change. If a PostgreSQL contract lists no capabilities, add the list before you emit: see `postgres-schema-lists-capabilities` for a Prisma schema, `postgres-define-contract-lists-capabilities` for `defineContract`, `prisma7-schema-lists-capabilities` for a Prisma 7 schema, or `postgres-built-source-lists-capabilities` for a source the config builds with `prismaContract` or `prisma7Contract`. Such a contract is now refused, except from a source the config builds itself: that one emits with an empty list and no error, so do not skip it.
2. Commit what `prisma contract emit` writes. That is the contract, the migration snapshot of the current contract if it rewrote one, and, in a project that uses an extension with its own contract (such as pgvector, PostGIS, citext or Supabase), that extension's current contract in the project's snapshot store, which `prisma contract emit` replaces because the installed extension's contract changed in the same way.
3. Deploy the new code to each environment.
4. Sign each database that existed before the deploy once, after the new code is live against it, with `prisma db sign --no-advance-ref`, because its signature records the old profile hash. This signs the extensions' contract spaces for their new lists too. If the database's change policy refuses it, run the same command with `--force`; ask the user before running `--force` against production. `db migrate` signs for the new list only when it applies a migration, so a deploy that runs `db migrate` still needs this one `db sign`.

## `outer-joins-need-capabilities`

Type-check the project, including its tests and its migrations, and find each `outerFullJoin()` or `outerRightJoin()` that is now an error. The error names the key the contract lacks.

- **PostgreSQL.** If the contract's `contract.json` lacks the key, its keys are written out one by one: add `db.fullJoin` or `db.rightJoin` to its `capabilities` block or its `requiredCapabilities`, then run `prisma contract emit`, and commit, deploy and sign as in `capability-lists-gain-outer-joins`.
- **MySQL and MariaDB, `outerRightJoin()`.** The same: a list written out one by one lacks `db.rightJoin`; add it.
- **MySQL and MariaDB, `outerFullJoin()`.** These databases have no `FULL JOIN`, and the query failed before when it was built. Rewrite it as a left join together with the rows of the other table that match nothing, for example with two queries, or as one statement through the raw lane, ``db.raw.sql`...` ``, with a `LEFT JOIN` and a `UNION ALL`. Do not add `db.fullJoin` to the contract: signing refuses a key no version of the database provides.
- **SQLite.** Find the SQLite version of every process that opens the database with `SELECT sqlite_version()`. Every Node.js 24 release bundles a SQLite newer than 3.39. If every one is 3.39 or newer, replace `+sqlite3_38` with `+sqlite3_39` in the `capabilities` block, or `...sqlite3_38` with `...sqlite3_39` in `requiredCapabilities` (and `sqlite3_38` with `sqlite3_39` in its import from `@prisma/orm-sqlite/contract-builder` or `@prisma/orm-sqlite/config`), then run `prisma contract emit`, and commit, deploy and sign as in `capability-lists-gain-outer-joins`. If any is older than 3.39, it cannot run these joins: rewrite the query as for `outerFullJoin()` on MySQL, or, for `outerRightJoin()`, as an `outerLeftJoin()` with the two tables swapped.
- **A contract typed too widely.** If the contract's `contract.json` already lists the key, the client's contract type does not name its keys. A contract typed wide, such as `Contract<SqlStorage>`, a type built from it, a contract made by a test helper, or `contractFromJson` given a broad type argument, names no capability. Give `contractFromJson` the emitted type: `contractFromJson<Contract>(contractJson)`, with `import type { Contract } from './contract.d.js'`, the path of the emitted `contract.d.ts`. For a contract built by hand, intersect its type with one whose `requiredCapabilities` lists every key the contract requires, `db.fullJoin` or `db.rightJoin` among them.
- **A data transform in an existing migration.** A `migration.ts` builds its queries over the snapshot of its end contract, which an earlier release wrote without these keys, so the call is a type error there. If the migration's end contract is the current contract, `prisma contract emit` has already rewritten that snapshot with the keys, and the error is gone after the step above. Otherwise the migration is history: `db migrate` reads its `ops.json`, which already holds the SQL the transform built, so it applies unchanged, also to a new database. Do not edit the snapshot and do not run the `migration.ts` again. Mark the call so the project type-checks, with a comment saying why: `// @ts-expect-error the end contract of this applied migration predates db.fullJoin; its SQL is in ops.json` (or `db.rightJoin`). Running the marked `migration.ts` would now fail with `ORM.CAPABILITY_MISSING`, which does not matter, because `db migrate` applies the migration's `ops.json` and never runs the file.
