---
changes:
  - id: postgres-capability-lists-gain-full-join
    summary: |
      Every PostgreSQL version's capability list (`postgres15` to `postgres18`, and the mixins `+postgres15` to `+postgres18`) now includes `db.fullJoin`, the capability `outerFullJoin()` requires. A PostgreSQL contract built from one of these lists, or from the default list a contract gets when it lists none, emits a new profile hash, so each database signed with the old contract is signed again.
    detection:
      glob: "**/contract.json"
      matches:
        - '"db\.lateral"'
  - id: outer-full-join-needs-db-full-join
    summary: |
      `outerFullJoin()` now requires the contract to require `db.fullJoin`. MySQL and MariaDB have no `FULL JOIN`, and SQLite added it in 3.39, after the oldest version Prisma supports, so no MySQL, MariaDB or SQLite list has the key: there `outerFullJoin()` is a type error and, when called, `ORM.CAPABILITY_MISSING`. Before, it compiled and failed when the query was built (MySQL, MariaDB) or run (SQLite 3.38).
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.outerFullJoin\('
---

## `postgres-capability-lists-gain-full-join`

For each PostgreSQL contract in an extension, its example projects or its test projects whose `contract.json` is matched by `detection`, including a contract space the extension ships:

1. Run `prisma contract emit`. A contract built from `postgres15` to `postgres18`, or from `+postgres15` to `+postgres18` in a `capabilities` block, or that lists no capabilities and so gets the default list, now lists `db.fullJoin` and has a new profile hash. A contract whose keys are written out one by one does not change; leave it.
2. Commit what `prisma contract emit` writes, including the migration snapshot of the current contract if it rewrote one.
3. Deploy the new code to each environment.
4. Sign each database that existed before the deploy once, after the new code is live against it, with `prisma db sign --no-advance-ref`, because its signature records the old profile hash. If the database's change policy refuses it, run the same command with `--force`; ask the user before running `--force` against production. `db migrate` signs for the new list only when it applies a migration, so a deploy that runs `db migrate` still needs this one `db sign`.

## `outer-full-join-needs-db-full-join`

Type-check the project and find each `outerFullJoin()` that is now an error.

- On PostgreSQL, the contract's list lacks `db.fullJoin` because its keys are written out. Add `db.fullJoin` to its `capabilities` block or its `requiredCapabilities`, then run `prisma contract emit`.
- On MySQL, MariaDB or SQLite, the database cannot run the query as written. Rewrite it as the union of a left join and the rows of the other table that match nothing, for example with two queries, or as one statement through the raw lane, ``db.raw.sql`...` ``, with a `LEFT JOIN` and a `UNION ALL`. Do not add `db.fullJoin` to the contract: signing refuses a key no version of the database provides.
