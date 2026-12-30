## Dispatch plan

Slice spec: `projects/index-sort-order/slices/other-sql-targets/spec.md`. Branch: `index-sort-other-sql-targets`.

### Dispatch 1: MySQL and MariaDB create ordered index columns

- **Outcome:** MySQL's index column function replaces `unorderedIndexColumns`: it renders `direction` (`` `created_at` DESC ``, `` `created_at` ASC ``) and refuses `nulls` with `CONTRACT.INDEX_INVALID`, naming the index, the column and the target and saying to remove `nulls`. `CreateIndexCall` carries `IndexColumn[]`; the planner's `createTableCalls` and `mapIndexIssue` pass `index.columns` through; the migration-file `createIndex({ columns })` accepts `readonly IndexColumn[]` and the planner writes object columns into migration TypeScript. Unit tests cover rendering each form, the `nulls` refusal, and a planned migration's TypeScript.
- **Builds on:** the spec's chosen design; slice 1's `IndexColumn` and `indexColumnName`.
- **Hands to:** MySQL and MariaDB planning `CREATE INDEX` with ordered columns, with the MySQL target's tests, typecheck and lint green and the public API snapshots of `@prisma/orm-target-mysql` and `@prisma/orm-target-mariadb` refreshed.
- **Focus:** `packages/3-targets/mysql/1-mysql/1-target` (op-factory calls, operations, issue planner, migration base). Introspection is dispatch 2.

### Dispatch 2: MySQL and MariaDB read ordering back and verify it

- **Outcome:** both catalog queries select `STATISTICS.COLLATION`; `indexesOf` turns `'D'` into `{ name, direction: 'desc' }` and `'A'`/`NULL` into a bare string; a unique index with a descending column is reported as a unique index, not a unique constraint; the InnoDB foreign-key index rule matches bare-string columns only. Live tests on MySQL 8.4 and MariaDB 10.11 create `ASC`, `DESC` and mixed indexes from a contract and verify them with no drift, report a mismatch against a contract without the direction, report a hand-made `DESC` index (raw SQL) as different from an ascending one, and apply and verify a foreign key whose only index is descending with no drift. Expected orderings come from `SHOW CREATE TABLE`, not from the code under test (calibration F35).
- **Builds on:** dispatch 1's rendering.
- **Hands to:** MySQL and MariaDB meeting the slice DoD.
- **Focus:** `packages/3-targets/mysql/1-mysql/2-adapter` (introspection query and reader), `packages/3-targets/mysql/2-mariadb/2-adapter/src/core/migrations/catalog.ts` and its README, live tests in the MySQL and MariaDB facades or adapters, beside the existing `migrate.live.test.ts` and `introspection.live.test.ts`.

### Dispatch 3: SQLite creates ordered index columns

- **Outcome:** SQLite's index column function replaces `unorderedIndexColumns` with the same rule as MySQL (render `direction`, refuse `nulls`); `CreateIndexCall`, `buildCreateIndexSql`, the table recreation's `SqliteIndexSpec` and index replacement carry `IndexColumn[]` and render `"created_at" DESC`; the migration-file `createIndex({ columns })` accepts `readonly IndexColumn[]`; `indexDefinitionCheck` reads `pragma_index_xinfo` with `key = 1` and compares `desc` beside name and position. Unit tests cover rendering in create, recreate and replace, the `nulls` refusal, the postcheck SQL, and a planned migration's TypeScript.
- **Builds on:** the spec's chosen design; independent of dispatches 1 and 2.
- **Hands to:** SQLite planning and postchecking ordered columns, with the SQLite target's tests, typecheck and lint green and the `@prisma/orm-target-sqlite` API snapshot refreshed.
- **Focus:** `packages/3-targets/sqlite/1-target`. Introspection is dispatch 4.

### Dispatch 4: SQLite reads ordering back and verifies it

- **Outcome:** SQLite introspection reads index columns with `PRAGMA index_xinfo` (rows with `key = 1`), giving `{ name, direction: 'desc' }` for `desc = 1` on indexes of origin `'c'` and names only on origin `'u'`; expression index columns keep today's shape. Integration tests create `ASC`, `DESC` and mixed indexes from a contract, apply them (so the postcheck from dispatch 3 runs on a real database) and verify with no drift, report a mismatch against a contract without the direction, report a hand-made `DESC` index as different from an ascending one, and cover an ordered index kept through a table recreation. Expected orderings come from `sqlite_master.sql` (calibration F35). `D1-Support-Plan.md` names `index_xinfo`.
- **Builds on:** dispatch 3's rendering and postcheck.
- **Hands to:** SQLite meeting the slice DoD, and so the slice DoD.
- **Focus:** `packages/3-targets/sqlite/2-adapter/src/core/control-adapter.ts`, its integration tests, `D1-Support-Plan.md`.

## Validation gates

Every dispatch runs `typecheck` and `lint` for each package it touches and the tests of each package whose source or tests changed (`pnpm --filter <pkg> test`). In addition:

- D1 and D3: `pnpm build`, `pnpm lint:deps`, the public API snapshot check for the changed target, `pnpm fixtures:check` (no fixture change).
- D2: the MySQL and MariaDB live tests with `MYSQL_URL` and `MARIADB_URL` pointed at this session's own MySQL 8.4 and MariaDB 10.11 containers.
- D4: the SQLite adapter tests.

## Notes

- Dispatches 1–2 and 3–4 are two independent pairs; they run in sequence only to keep one implementer at a time.
- Upgrade instructions: the migration-file `createIndex` parameter widens from `string[]` to `IndexColumn[]`, which existing callers keep compiling against. The coverage check (`pnpm check:upgrade-coverage`) decides whether a fragment is needed; dispatch 1 and 3 run it.
- `pnpm api:compat` cannot run in this worktree (the pnpm trust policy refuses a downgrade while installing the last release; not bypassed). Decided at D1: break records in `api-breaks.json` for the widened `createIndex` / `CreateIndexCall` columns are added once from CI's `api:compat` report after the PR opens, for MySQL and SQLite together.
