# Slice: other-sql-targets

Parent project: `projects/index-sort-order/`. Outcome for the project: MySQL, MariaDB and SQLite create, read back and verify an index column's `direction`, so every SQL target honours what PSL `sort(...)` already lets a user write.

## At a glance

Slice 1 left MySQL, MariaDB and SQLite refusing any ordered index column when they plan `CREATE INDEX`. This slice replaces that refusal: the three targets render `DESC` and `ASC`, introspect them from `information_schema.STATISTICS.COLLATION` and `PRAGMA index_xinfo`, and the differ reports a change when the declared and live directions differ. `nulls` stays refused on these targets, because none of them can order nulls in an index.

## Chosen design

### One rule per target for a column

Each target replaces `unorderedIndexColumns` (`1-mysql/1-target/src/core/migrations/index-column-ordering.ts`, `sqlite/1-target/src/core/migrations/index-column-ordering.ts`) with a function that accepts `direction` and refuses `nulls`:

- `direction` is rendered as written: `"created_at" DESC`, `"created_at" ASC`. A bare string renders the name only, as today.
- A column with `nulls` is refused with `CONTRACT.INDEX_INVALID`, naming the index, the column and the target, and saying to remove `nulls`. Slice `authoring` adds the `db.indexNullsOrder` check at `contract emit`; this refusal stays as the check for a contract written by hand.

The planner calls carry `IndexColumn[]` instead of `string[]`, and the function runs where they are rendered:

- MySQL: `CreateIndexCall` (`op-factory-call.ts:338`) and `columnList` in `operations.ts`. `createTableCalls` and `mapIndexIssue` in `issue-planner.ts` pass `index.columns` through. MariaDB uses MySQL's calls and migration base, so it follows.
- SQLite: `CreateIndexCall` (`op-factory-call.ts:979`), `buildCreateIndexSql` (`planner-ddl-builders.ts:24`), `SqliteIndexSpec` in the table recreation (`planner-strategies.ts:353`, `operations/tables.ts:236`), and index replacement (`index-replacements.ts:102`).
- The migration-file `createIndex({ columns })` of both targets (`mysql-migration.ts:82`, `sqlite-migration.ts:438`) accepts `readonly IndexColumn[]`, and `renderTypeScript` writes object columns as they are, as Postgres's does since slice 1.

### Introspection

**MySQL and MariaDB** (`2-adapter/src/core/migrations/introspection-queries.ts`, `2-mariadb/2-adapter/src/core/migrations/catalog.ts`): the `STATISTICS` query also selects `COLLATION`. In `indexesOf` (`introspection.ts:198`), a column part with `COLLATION = 'D'` becomes `{ name, direction: 'desc' }`; `'A'` and `NULL` give a bare string. Expression parts keep today's handling: the expression text, without direction.

Two consequences in the same file:

- **A unique index with a descending column is reported as a unique index, not a unique constraint.** MySQL reports every unique index as a `UNIQUE` constraint, and a unique constraint carries no ordering (project non-goal), so reporting it as a constraint would drop the `DESC`. This is the rule an expression unique index already follows (`expressionIndexNames`, `introspection.ts:288`).
- **The index InnoDB creates for a foreign key** (`isForeignKeyIndex`, `introspection.ts:254`) is always ascending, so only an index of bare-string columns equal to the key's columns can be it. An ordered index with the key's name is a user's index and is kept.

The primary key keeps its column names only, as the IR's primary key has no ordering.

**SQLite** (`2-adapter/src/core/control-adapter.ts:780`): index columns are read with `PRAGMA index_xinfo` instead of `PRAGMA index_info`, keeping the rows with `key = 1`. A row with `desc = 1` becomes `{ name, direction: 'desc' }`. An index of origin `'c'` carries the ordering. An index of origin `'u'` (a `UNIQUE` table constraint) keeps names only, as a unique constraint has no ordering.

### Postcheck

The SQLite `indexDefinitionCheck` (`operations/structure-checks.ts:64`) already compares each column's name and position; it reads `pragma_index_xinfo` with `key = 1` and compares `desc` too. MySQL's `createIndex` postcheck checks only that an index of that name exists and stays as it is.

### Comparison

Nothing changes in comparison. Both targets build the contract side through the family `contract-to-schema-ir.ts`, which already carries `IndexColumn[]`, and `SqlIndexIR.contentEquals` treats `direction: 'asc'` as no direction. An index changing direction is planned as each target plans any changed index today: a wire-named index is renamed, so it is dropped and created; an exact-named index is refused as `indexIncompatible` on both, as on Postgres.

### Example

The contract column `["user_id", { "name": "created_at", "direction": "desc" }]` renders

- MySQL and MariaDB: ``CREATE INDEX `post_user_id_created_at_idx_3f2a9c1e` ON `post` (`user_id`, `created_at` DESC)``
- SQLite: `CREATE INDEX "post_user_id_created_at_idx_3f2a9c1e" ON "post" ("user_id", "created_at" DESC)`

introspects to the same columns, and verifies with no drift. The same contract with `"created_at"` against that database reports an index mismatch.

## Coherence rationale

The slice does one thing in three targets: replace the slice 1 refusal with rendering and introspection of `direction`. MariaDB shares MySQL's planner and introspection code and differs only in its catalog query, so MySQL and MariaDB are one change. A reviewer checks each target against the same three questions: does `CREATE INDEX` write the direction, does introspection read it back, and is `nulls` refused.

## Scope

**In:**

- MySQL and MariaDB: index column rendering, the migration-file `createIndex`, `STATISTICS.COLLATION` introspection in both catalog queries, unique indexes with descending columns reported as indexes, the InnoDB foreign-key index rule.
- SQLite: index column rendering in create, recreate and replace, the migration-file `createIndex`, `PRAGMA index_xinfo` introspection, the `indexDefinitionCheck` postcheck.
- The `nulls` refusal on all three.
- Live tests on MySQL 8.4, MariaDB 10.11 and SQLite.
- Public API snapshots for the widened `createIndex` parameters, and docs that describe these catalog readers (`2-mariadb/2-adapter/README.md`, `sqlite/2-adapter/D1-Support-Plan.md`).

**Out:**

- Ordering on primary keys and unique constraints, including a SQLite `UNIQUE (a DESC)` table constraint and a MySQL `PRIMARY KEY (a DESC)`: they keep column names only (project non-goal).
- Expression indexes: unchanged on every target. On SQLite, "unchanged" turned out to be a crash (found in D4): since slice 1 added an `isIndexColumn` check to the `SqlIndexIR` constructor, introspecting a database with an expression index throws, because the reader passes the expression part's `NULL` name as a column. The operator decided the fix is a separate PR (#31477), which reads such an index as an `expression` index. It merged first, so this slice removed the test that pinned the throw and reads the expression check from the `PRAGMA index_xinfo` key columns.
- `contract infer` and the PSL printer: neither exists for MySQL or SQLite.
- The `db.indexNullsOrder` capability, the `ordered` flag, TS `sort(...)`, refusals on constraint attributes (slice `authoring`).
- MySQL's `createIndex` postcheck checking columns: it checks no columns today.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
| --- | --- | --- |
| Reading `COLLATION` and `index_xinfo.desc` | Calibration [F35](../../../../drive/calibration/failure-modes.md#f35-code-that-parses-database-reported-text-passes-review-by-reading-it-only-a-comparison-with-what-the-database-returns-finds-wrong-values) | Each test creates indexes on a real database with raw SQL and takes the expected ordering from what the database reports (`SHOW CREATE TABLE` on MySQL and MariaDB, `sqlite_master.sql` on SQLite), not from the code under test. MariaDB reports `'D'` only from 10.8; the test runs on 10.11. |
| A foreign key whose only index is descending on MySQL and MariaDB | Verify on the live database | Slice 1 drops the derived backing index when a declared index has the key's columns in any order. Whether InnoDB accepts the `DESC` index for the key or adds its own, `db verify` after `migration apply` must show no drift. |
| SQLite introspection through D1 | Keep D1 working | `D1-Support-Plan.md` lists the PRAGMAs introspection uses. `index_xinfo` replaces `index_info`, and the doc is updated. |

## Slice-specific done conditions

- [ ] On MySQL 8.4, MariaDB 10.11 and SQLite, a live test creates an index with `ASC`, `DESC` and mixed columns from a contract, introspects and verifies it with no drift, and reports a mismatch against a contract that does not state the direction; a `DESC` index created by hand is reported as different from an ascending one in the contract.

## Open Questions

None.

## References

- Parent project: `projects/index-sort-order/spec.md` (decisions 3, 9, 10, 13)
- Slice 1 spec: `projects/index-sort-order/slices/contract-and-postgres/spec.md`
- Linear: none
- ADRs: 161, 243, 325
