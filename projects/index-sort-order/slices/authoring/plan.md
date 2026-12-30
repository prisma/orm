## Dispatch plan

Slice spec: `projects/index-sort-order/slices/authoring/spec.md`. Branch: `index-sort-authoring`.

### Dispatch 1: Index types declare whether they are ordered

- **Outcome:** `IndexTypeEntry` and the `defineIndexTypes().add(...)` declaration carry `ordered?: boolean`; Postgres's `btree` sets it; `validateIndexTypes` refuses an index of a registered type without `ordered` that has a column with `direction` or `nulls`, with `CONTRACT.INDEX_INVALID` naming the index, the type and the column, and the fix. The Postgres Prisma 7 binding computes `orderedIndexTypes` from the entries that set `ordered`. Tests: the family check (ordered type accepted, unordered type refused, no type accepted), a PSL `@@index([sort(a, Desc)], type: "gin")` and a TS contract with an ordered column on `gin` refused at build, and the Prisma 7 binding's list still `['btree']`. ADR 210 describes the flag.
- **Builds on:** the spec's chosen design.
- **Hands to:** the build refusing ordering on unordered index types, for PSL and for any contract built through `buildSqlContractFromDefinition`.
- **Focus:** `2-sql-family/1-core/contract` (index types and validation), `3-targets/postgres/1-target` (`index-types.ts`, `prisma7-binding.ts`), ADR 210. No capability, no TS `sort`.

### Dispatch 2: Postgres versions provide `db.indexNullsOrder`

- **Outcome:** `db.indexNullsOrder` is in `postgres15Capabilities`, so `postgres15` to `postgres18` and their mixins provide it, and the hand-written list in `capabilities-by-version.unchanged-within-a-major.test.ts` has it. Every contract, `contract.d.ts`, migration snapshot and pinned hash in the repository that changes because of it is emitted again with the repository's scripts, in a commit of its own, as #31496 did; older extension migration snapshots keep their hash. `docs/reference/capabilities.md` lists the key. An `app` and an `extension` upgrade fragment, shaped like #31496's `full-join-capability`, say to emit again, commit, deploy and run `prisma db sign --no-advance-ref` once on each database signed before.
- **Builds on:** the spec's chosen design; independent of dispatch 1.
- **Hands to:** a repository where every Postgres contract built from a version list requires `db.indexNullsOrder`, `pnpm fixtures:check` is clean, and every package's tests pass with the new profile hashes.
- **Focus:** `3-targets/postgres/1-target/src/core/server-version.ts`, the regeneration (find the scripts #31496 used from its commits), `docs/reference/capabilities.md`, `upgrade-instructions/pending/`. No authoring check.

### Dispatch 3: PSL refuses what the database cannot hold

- **Outcome:** the PSL interpreter refuses `sort(..., nulls: ...)` in `@@index` when the known capability list lacks `db.indexNullsOrder`, with a located `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET` and `capabilityUnavailableMessage`; it skips the check when the list is unknown. `@@unique([sort(...)])`, `@@id([sort(...)])`, `@unique(sort: ...)` and `@id(sort: ...)` report `PSL_CONSTRAINT_SORT_UNSUPPORTED` pointing to `@@index([sort(field, Desc)], unique: true)` with the attribute's fields. Tests for each, including a MySQL- and a SQLite-shaped capability list refusing `nulls` and accepting `direction`. The `contract-psl` README and the error reference document the codes.
- **Builds on:** dispatch 2's capability in the Postgres lists (Postgres test schemas spreading a version list keep `nulls`).
- **Hands to:** PSL meeting the project's refusal requirements.
- **Focus:** `2-sql-family/2-authoring/contract-psl` (`interpreter.ts`, `sql-attribute-specs.ts`, tests, README), `docs/reference/error-reference.md`.

### Dispatch 4: TS `sort` builds ordered index columns

- **Outcome:** `sort(column, { direction?, nulls? })` is exported next to `check` from `@internal/sql-contract-ts/contract-builder` and from the Postgres, MySQL, MariaDB and SQLite facades' `contract-builder` entries; it returns a sorted column reference and throws `CONTRACT.INDEX_INVALID` without either key. `constraints.index`'s fields form accepts it per position; lowering writes `{ name: <column>, direction?, nulls? }` and default names use column names only; a field listed twice is refused. `id`, `unique` and `foreignKey` refuse a sorted column reference at run time with the spec's messages, and their types do not accept one. TS lowering refuses `nulls` when `requiredCapabilities` lacks `db.indexNullsOrder`. Tests: lowering, each refusal, and `ts-psl-parity.test.ts` showing PSL and TS build the spec's example to the same contract with pinned wire names. Public API snapshots refreshed; the `contract-ts` README's Indexes section documents `sort`.
- **Builds on:** dispatch 2's capability (the nulls check); dispatch 3's PSL refusals (the parity test's messages and codes).
- **Hands to:** TS authoring producing the same contract as PSL at run time; the built contract's type still describes a sorted column as a string.
- **Focus:** `2-sql-family/2-authoring/contract-ts` (`contract-dsl.ts`, `contract-lowering.ts`, exports), the four SQL facades' `contract-builder` exports, API snapshots. Type-level `IndexColumns` is dispatch 5.

### Dispatch 5: The built contract's type carries ordering

- **Outcome:** the type of a TS-built contract describes a sorted index column as the emitted `contract.d.ts` does: `{ readonly name: <column>; readonly direction: ...; readonly nulls: ... }` with only the keys written, a plain one as its column name. The default prefix joins column names, and `BackingIndexIsRedundant` compares names, so a sorted index on exactly a foreign key's columns removes the derived backing index in the type as in the build. Type tests (`*.test-d.ts`) cover these, and a test compares a TS-built contract's type with the type emitted for the same contract.
- **Builds on:** dispatch 4's `IndexConstraint.fields` shape and `sort` signature.
- **Hands to:** TS `sort` complete in run time and in types.
- **Focus:** `2-sql-family/2-authoring/contract-ts/src/contract-types.ts` and its type tests.

### Dispatch 6: The spec's example round-trips on every SQL target

- **Outcome:** the project spec's At-a-glance schema and its TS equivalent run through emit, plan, apply and verify with no drift on Postgres, MySQL 8.4, MariaDB 10.11 and SQLite (without `nulls` on the last three), and emit on MySQL, MariaDB and SQLite refuses `nulls`, naming `db.indexNullsOrder`. `skills/prisma-8/references/contract.md` shows `sort` where it shows indexes. The project-DoD items this slice closes are checked against what the tests show.
- **Builds on:** dispatches 1–5.
- **Hands to:** the slice DoD.
- **Focus:** integration or live tests beside the existing index round-trip tests of each target (slice 2's live tests for MySQL and MariaDB), the user skill reference.

## Validation gates

Every dispatch runs `typecheck` and `lint` for each package it touches and the tests of each package whose source or tests changed. In addition:

- D1, D4, D5: `pnpm build`, `pnpm lint:deps`, the public API snapshot check for changed packages.
- D2: `pnpm build`, `pnpm fixtures:check`, `pnpm test:packages`, `pnpm test:integration`, `pnpm check:upgrade-coverage`.
- D6: the MySQL and MariaDB live tests against this session's own MySQL 8.4 and MariaDB 10.11 containers; the Postgres and SQLite integration tests.

## Notes

- Dispatch 2 is a mechanical fan-out kept apart from the authoring checks so its regenerated files sit in their own commit.
- Upgrade instructions: the capability needs fragments (dispatch 2). TS `sort` is additive; `pnpm check:upgrade-coverage` decides whether anything else needs one.
