# Slice: contract-and-postgres

Parent project: `projects/index-sort-order/`. Outcome for the project: a SQL contract can hold per-column index ordering, and Postgres creates, reads back and verifies it.

## At a glance

An index column in `contract.json` and in `SqlIndexIR` can carry `direction` and `nulls`. Postgres renders them in `CREATE INDEX`, reads them back from `pg_index.indoption`, and the differ reports a change when they differ. No authoring surface produces them yet; tests build contracts as JSON or IR. This unblocks the other SQL targets, the authoring surfaces and the Prisma 7 source.

## Chosen design

### Column shape

```ts
type IndexColumn =
  | string
  | { readonly name: string; readonly direction?: 'asc' | 'desc'; readonly nulls?: 'first' | 'last' };
```

- The contract `Index` (`packages/2-sql-family/1-core/contract/src/ir/sql-index.ts`), `SerializedIndex`, the arktype `IndexSchema` (`ir/storage-entry-schemas.ts:99`), `isAuthoredIndexInput` (`index-naming.ts:56`) and `SqlIndexIR` (`schema-ir/src/ir/sql-index-ir.ts`) take `readonly IndexColumn[]`.
- An object column has at least one of `direction` and `nulls`; `{ name }` alone is refused by the validator, so a column without ordering is always a bare string.
- The contract keeps the column exactly as written, `{ name, direction: 'asc' }` included.
- One helper in the contract package returns a column's name; every reader that needs names uses it.
- `contract.d.ts` emission (`3-tooling/emitter/src/index.ts:456`) writes a string column as today and an object column as its object literal type.

### Comparison

- `SqlIndexIR.contentEquals` compares columns position by position: same name, and same ordering after defaults are removed. In the family node, `direction: 'asc'` counts as no direction.
- Nulls defaults are target-specific. One function in the Postgres target gives the default nulls placement for a direction (`asc` → `last`, `desc` → `first`). Postgres's contract-to-schema conversion (`contract-to-postgres-database-schema-node.ts:234`) and its introspection both use it to drop a `nulls` equal to the default before building `SqlIndexIR`. The family node then compares what remains.
- `identicalIndexes`, rename pairing and the differ all go through `contentEquals`, so they compare ordering.

### Hash and names

- `computeIndexContentHash` hashes the columns as written. Because a column without ordering stays a bare string, an existing index's hash is unchanged; `{ name, direction: 'asc' }` hashes differently from `name`, as decided.
- `defaultIndexName` and every default prefix use column names only.

### Foreign-key backing

- Whether an index can back a foreign key (`index: "<name>"` in `namedBackingObject`, `foreignKeyBackingError`, `leadingBackingObjectName`) compares leading column **names** only.
- `deduplicateIndexes` drops the derived backing index when a declared index has exactly the foreign key's columns by name, with any ordering. Other identity groups stay strict.

### Postgres

- DDL: `PostgresCreateIndex` elements carry `IndexColumn[]`; `pgRenderCreateIndex` (`2-adapter/src/core/control-adapter.ts:2271`) renders `"col" DESC NULLS FIRST`, writing each keyword only when set.
- The migration-file API `createIndex({ columns })` (`postgres-migration.ts:929`) and the planner's rendering of migration TypeScript (`op-factory-call.ts:1711`) accept and write `IndexColumn[]`.
- Introspection (`control-adapter.ts:1197`): the query also selects `ix.indoption`. For a plain column, bit 1 (`INDOPTION_DESC`) gives `direction: 'desc'`, and bit 2 (`INDOPTION_NULLS_FIRST`) gives `nulls: 'first'`; a nulls value equal to the default for its direction is dropped, and a column with neither becomes a bare string.
- The postcheck `indexDefinitionAst` (`contract-free/checks.ts:722`) checks column ordering from `indoption` as well as names.
- Expression indexes keep today's behavior everywhere: an index with an expression element is still introspected as one `expression` string, and comparison of an expression node with a columns node is unchanged.

### MySQL and SQLite in this slice

They compile against `IndexColumn[]` by reading names. Their CREATE INDEX renderers refuse a column with ordering, with an error saying the target does not support index column ordering yet, so a hand-written contract cannot have its ordering dropped silently. Slice `other-sql-targets` replaces the refusal.

### Example

```json
{ "name": "post_user_id_created_at_idx_3f2a9c1e", "prefix": "post_user_id_created_at_idx",
  "columns": ["user_id", { "name": "created_at", "direction": "desc" }], "unique": false }
```

renders `CREATE INDEX "post_user_id_created_at_idx_3f2a9c1e" ON "public"."post" ("user_id", "created_at" DESC)`, introspects to the same columns, and verifies with no drift. The same contract with `"created_at"` against that database reports an index mismatch.

## Coherence rationale

The slice changes one shape, an index column, and every place that reads it; the Postgres renderer and introspection are the first target that honours the new data. A reviewer can check each reader against one rule: names where names are needed, ordering where identity is compared. Splitting the shape change from Postgres would leave a slice whose only effect is that a contract can hold data no target uses.

## Scope

**In:**

- Contract index type, serialized form, validator, hydration and `contract.d.ts` emission.
- `SqlIndexIR` shape and `contentEquals`.
- Every reader of index columns (about 40 source files across `2-sql-family/1-core`, `2-sql-family/2-authoring`, `2-sql-family/3-tooling/emitter`, `2-sql-family/4-lanes/relational-core`, `2-sql-family/9-family`, `3-extensions/sql-orm-client`, `3-targets/postgres`, `3-targets/sqlite`, `3-targets/mysql`), including `table.indexes.<name>` references, unique-key inference and ORM conflict keys, which use names.
- Foreign-key serving and deduplication rules.
- Postgres default-nulls function, DDL rendering, migration-file `createIndex`, introspection, postcheck.
- MySQL and SQLite: compile with names, refuse ordered columns in CREATE INDEX.
- An `extension` upgrade-instructions fragment for the `index.columns` type change.

**Out:**

- PSL and TS `sort(...)`, `db.indexNullsOrder`, the `ordered` flag on index types, refusals on constraint attributes (slice `authoring`).
- PSL printing and `contract infer` writing `sort(...)` (slice `authoring`); in this slice they print an ordered column by its name.
- MySQL, MariaDB and SQLite rendering and introspection of ordering (slice `other-sql-targets`).
- Prisma 7 source (slice `prisma7-sort`).

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
| --- | --- | --- |
| A wire-named contract index with `expression: '"price" DESC'` against its live index | Must keep matching | Postgres stores it as a plain column with `indoption` set, so introspection returns columns, not an expression. Today `contentEquals` skips columns when one side has none, and a wire-named receiver ignores bodies, so it matches. A regression test pins this before introspection changes. |
| The same index with `map:` (exact name) | Keeps today's result | It already reports a mismatch today (`'"price" DESC'` compared with an empty body). Out of scope; the regression test records current behavior. |
| Parsing `indoption` | Calibration [F35](../../../../drive/calibration/failure-modes.md#f35-code-that-parses-database-reported-text-passes-review-by-reading-it-only-a-comparison-with-what-the-database-returns-finds-wrong-values) | Each combination of direction and nulls is created on a real database and read back; the expected values come from `pg_get_indexdef`, not from the code under test. |

## Slice-specific done conditions

- [ ] `pnpm fixtures:check` shows no change to any existing fixture, and an index without ordering keeps its wire name (a test with a fixed expected hash).
- [ ] An integration test creates `ASC`, `DESC`, `DESC NULLS LAST` and `ASC NULLS FIRST` columns on Postgres and shows introspection, planning and verification agree with a contract that states them, and report a mismatch against one that does not.

## Open Questions

None. Decided with the operator: `contract infer` on a Postgres database with a `DESC` index prints the index without ordering until slice `authoring` adds `sort(...)` to PSL, so `db verify` against the inferred contract reports that index as different. This is accepted for the time between the two slices; the report is correct, and today's silent match is the bug this project fixes.

## References

- Parent project: `projects/index-sort-order/spec.md` (decisions 1, 5, 6, 9, 10, 11, 13, 14)
- Linear: none
- ADRs: 161, 234, 243, 270, 332
