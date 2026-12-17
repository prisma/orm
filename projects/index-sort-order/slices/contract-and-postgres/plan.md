## Dispatch plan

Slice spec: `projects/index-sort-order/slices/contract-and-postgres/spec.md`. Branch: `index-sort-dir`.

### Dispatch 1: expression-index regression test

- **Outcome:** a Postgres integration test pins how expression indexes written as a plain column with a sort order (`"price" DESC`) introspect, compare and verify today: the wire-named one matches its live index, and the `map:` one reports a mismatch. The test passes on the current code.
- **Builds on:** the spec's pre-investigated edge cases.
- **Hands to:** a passing regression test whose verify outcomes (wire-named: no issues; `map:`: apply refused and one issue) every later dispatch keeps. The assertions on the introspected columns (`['price']`) change in dispatch 6, because the live index then introspects with `direction: 'desc'`.
- **Focus:** test only, in `packages/3-targets/postgres/2-adapter/test/migrations/`. No source change.

### Dispatch 2: column shape in the contract and schema IR

- **Outcome:** the contract `Index`, `SerializedIndex`, `IndexSchema`, `isAuthoredIndexInput`, hydration and `SqlIndexIR` accept `IndexColumn[]`; a helper returns a column's name; `{ name }` with no ordering is refused; `SqlIndexIR.contentEquals` compares ordering position by position with `asc` counted as no direction; a test with a fixed expected hash shows an index of bare-string columns keeps its wire name.
- **Builds on:** the spec's chosen design (column shape, comparison, hash).
- **Hands to:** the `IndexColumn` type, the name helper and the ordering-aware `contentEquals`, exported from `@internal/sql-contract` and `@internal/sql-schema-ir`, with those two packages' tests and typecheck green. Downstream packages may not compile yet.
- **Focus:** `packages/2-sql-family/1-core/contract` and `packages/2-sql-family/1-core/schema-ir` only.

### Dispatch 3: every reader of index columns uses names

- **Outcome:** every source reader of index columns outside the two core packages compiles against `IndexColumn[]` and uses the name helper where it needs names; `contract.d.ts` emission writes object columns as object literal types; MySQL and SQLite CREATE INDEX refuse a column with ordering; an `extension` upgrade-instructions fragment describes the `index.columns` type change. `pnpm build`, `pnpm typecheck` and `pnpm fixtures:check` (no fixture change) pass.
- **Builds on:** dispatch 2's `IndexColumn` type and name helper.
- **Hands to:** a workspace that compiles with the new shape and behaves exactly as before for every index without ordering.
- **Focus:** mechanical fan-out across `2-sql-family/2-authoring`, `3-tooling/emitter`, `4-lanes/relational-core`, `9-family`, `3-extensions/sql-orm-client`, `3-targets/{postgres,sqlite,mysql}`. The MySQL/SQLite refusal is the one judgment site; it lives in one helper per target. Foreign-key rules and Postgres rendering are dispatches 4 and 5.

### Dispatch 4: foreign-key serving and deduplication rules

- **Outcome:** `namedBackingObject`, `foreignKeyBackingError` and `leadingBackingObjectName` compare leading column names only; `deduplicateIndexes` drops the derived backing index when a declared index has exactly the foreign key's columns by name with any ordering; other identity groups stay strict. Tests cover a `DESC` index named with `index: "<name>"`, a single-column `DESC` index next to a foreign key producing one index, and a `DESC` index not merging with an `ASC` index on the same columns.
- **Builds on:** dispatch 3's compiling workspace (and dispatch 2's ordering-aware `contentEquals`).
- **Hands to:** the spec's decisions 9 and 10 implemented in `@internal/sql-contract`.
- **Focus:** `index-equivalence.ts`, `index-deduplication.ts`, `foreign-key-materialization.ts`, `validators.ts`.

### Dispatch 5: Postgres renders and plans ordered columns

- **Outcome:** a Postgres default-nulls function exists; the contract-to-schema conversion drops a default `nulls` through it; `PostgresCreateIndex` and `pgRenderCreateIndex` render `"col" DESC NULLS FIRST`; the migration-file `createIndex({ columns })` accepts `IndexColumn[]` and the planner writes them into migration TypeScript. Tests cover rendering every combination and a planned migration that round-trips through its TypeScript.
- **Builds on:** dispatch 3's compiling workspace.
- **Hands to:** Postgres creating an ordered index from a contract that states one.
- **Focus:** `packages/3-targets/postgres/1-target` (DDL nodes, op-factory calls, migration API, schema conversion) and the renderer in `2-adapter`. Introspection is dispatch 6.

### Dispatch 6: Postgres reads ordering back and verifies it

- **Outcome:** introspection selects `ix.indoption` and turns its bits into `direction` and `nulls` for plain columns, dropping a default `nulls` through dispatch 5's function; the postcheck `indexDefinitionAst` checks ordering; expression indexes are introspected exactly as before. The slice's integration test passes: `ASC`, `DESC`, `DESC NULLS LAST` and `ASC NULLS FIRST` columns agree with a contract that states them and report a mismatch against one that does not, with expected values taken from `pg_get_indexdef` (calibration F35).
- **Builds on:** dispatch 5's rendering and default-nulls function; dispatch 1's regression test, whose assertions on the introspected columns become `[{ name: 'price', direction: 'desc' }]` while its verify assertions stay unchanged.
- **Hands to:** the slice DoD.
- **Focus:** `packages/3-targets/postgres/2-adapter/src/core/control-adapter.ts`, `packages/3-targets/postgres/1-target/src/contract-free/checks.ts`, integration tests.

## Validation gates

Every dispatch runs `pnpm typecheck`-equivalent and `lint` for each package it touches, and the tests of each package whose source or tests changed (`pnpm --filter <pkg> test`). In addition:

- D1: `pnpm --filter @internal/adapter-postgres test <new-file>`.
- D2: `pnpm --filter @internal/sql-contract test`, `pnpm --filter @internal/sql-schema-ir test`.
- D3: `pnpm build`, `pnpm typecheck`, `pnpm fixtures:check` (no fixture change), `pnpm lint:deps`, `pnpm check:upgrade-coverage --mode pr --prev $(git merge-base origin/main HEAD) --head HEAD`.
- D4: `pnpm --filter @internal/sql-contract test` and the PSL/TS authoring packages' foreign-key backing tests.
- D5: Postgres target and adapter tests, including migration rendering tests.
- D6: Postgres adapter integration tests (index introspection, D1's regression test with only its introspected-columns assertions updated), the slice's new integration test.

## Notes

- Amended at D3 dispatch: Postgres CREATE INDEX also refuses an ordered column in dispatch 3, like MySQL and SQLite, so the workspace compiles without silently dropping ordering; dispatch 5 replaces the Postgres refusal with rendering. Dispatch 3 also refreshes the public API snapshot for dispatch 2's new exports.

- Dispatch 4 and dispatch 5 both build on dispatch 3 and not on each other; they run in sequence only to keep one implementer at a time.
- Dispatch 6 depends on dispatch 1 as well as dispatch 5.
