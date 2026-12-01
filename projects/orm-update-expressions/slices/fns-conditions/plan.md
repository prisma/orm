# Dispatch plan — fns-conditions

**Slice spec:** [`spec.md`](./spec.md)
**Linear:** none, by the operator's choice.
**Branch:** `worktree/update-expressions-fns-conditions`, based on `worktree/orm-update-expressions` at `98075ccaf94ba` (pull request 31237). Rebase onto `origin/main` once 31237 has merged.

**Status:** dispatches 1 to 3 are done. Two more followed on 2026-12-01 and are not described below: dispatch 4 (the two functions are no longer published; the break records) and dispatch 5 (rebase onto `origin/main`; the changes from the operator's walkthrough). Where the text below differs from the spec, the spec is current: the boolean codec id is a `string`, there is no error code `RUNTIME.BOOLEAN_CODEC_MISSING`, and the base is `origin/main`.

## Validation gate

Every dispatch runs this gate before it reports.

```bash
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter <each touched package> lint
pnpm --filter <each touched package> test
pnpm --filter <each touched package> test --coverage
```

- `pnpm build` comes first whenever an exported type changed: a stale `dist` makes a later gate red ([F24](../../../../drive/calibration/failure-modes.md#f24-stale-dist-makes-a-red-gate-look-like-a-broken-base)).
- `lint` is its own CI job and is not covered by typecheck ([F14](../../../../drive/calibration/failure-modes.md#f14-dispatch-reports-validation-green-but-ci-is-red-dispatch-gates-didnt-mirror-ci)).
- Standing floor whatever the diff touches: `@internal/sql-relational-core`, `@internal/sql-builder`, `@internal/sql-orm-client`, `@internal/postgres` (its tests call `createFunctions`), `@internal/mysql-live-tests` (typecheck), and the `test/integration` files under `test/sql-builder/` and `test/sql-orm-client/` that the dispatch changes or that cover a changed behaviour.
- A red that looks unrelated is run on the base commit before it is called pre-existing ([F25](../../../../drive/calibration/failure-modes.md#f25-pre-existing-failure-claim-accepted-without-running-the-suspect-file-on-pristine-main)).
- A test filter is passed as `pnpm --filter <pkg> test <path>`, not after `--` at the workspace root ([F40](../../../../drive/calibration/failure-modes.md#f40-test-filters-after----are-dropped-so-a-targeted-run-executes-the-whole-suite)).

## Calibration references

- [F3](../../../../drive/calibration/failure-modes.md#f3-discovery-via-test-suite-instead-of-grep): the call sites of `createFunctions` and `createAggregateFunctions`, and the uses of `BooleanCodecType`, `FunctionCondition`, `WhereCallbackResult` and `Condition`, are listed by grep, not by what fails to compile.
- [F13](../../../../drive/calibration/failure-modes.md#f13-regression-test-for-a-boundary--scoping-property-doesnt-discriminate): each nullability test has a case on both sides of the rule, and fails when the computation is replaced by a constant.
- [F33](../../../../drive/calibration/failure-modes.md#f33-a-test-double-returns-what-the-real-dependency-never-returns-so-the-test-covers-a-path-production-cannot-reach): a stub descriptor registry in a test returns descriptors of the shape a real stack registers.
- [F36](../../../../drive/calibration/failure-modes.md#f36-stacked-pr-fails-upgrade-coverage-because-the-fragment-lives-on-its-base-branch): upgrade coverage is checked against `98075ccaf94ba`, not `origin/main`.
- [F49](../../../../drive/calibration/failure-modes.md#f49-guards-helpers-and-tests-are-written-for-inputs-the-public-api-cannot-produce-then-removed): no guard for a registry with two boolean codecs; the project spec assumes one.
- Grep library: [test-literal hygiene](../../../../drive/calibration/grep-library.md#test-literal-hygiene) for codec id literals in the new tests.

## Shape

The types first, because the judgment is there and a signature that cannot be typed has to be known before anything else is built. Then the run-time values, a uniform change at every call site of `createFunctions`. Then the record. After each dispatch the workspace compiles and every package's tests pass. Between dispatches 1 and 2 a condition's type names the contract's boolean codec while its run-time `returnType` still says `pg/bool@1`, as it does on the base for every target but Postgres.

### Dispatch 1: Conditions are typed with the contract's boolean codec

- **Outcome:** `BooleanCodecType<CT, N>` replaces the fixed type. Each built-in function's return type follows the spec's nullability table. `ExpressionBuilder` and `having` return the contract's condition type. In the ORM client, `FunctionCondition<CT, N>`, `WhereCallbackResult`, `Condition` and `OrmLogicalFunction` are as the spec states. Type tests against a Postgres, a MySQL and a SQLite contract, in the query builder and the ORM, show: a boolean column accepted by `where` and by `fns.and`; a non-boolean column rejected by the query builder's `where`; the nullability of each row of the table. A SQLite integration test runs `where` on a boolean column and `fns.and` with one through the query builder.
- **Builds on:** The spec's sections "The condition type", "Nullability of each function's result", "Operands of `and` and `or`", "The SQL query builder's callbacks" and "The ORM's `fns`".
- **Hands to:** The exported condition type that slices 2, 3 and 8 import; the project-DoD item on MySQL and SQLite `where` and `fns.and`; the nullability rules written once as types, which dispatch 2 mirrors at run time.
- **Focus:** Types and their tests. The signatures and run-time values of `createFunctions` and `createAggregateFunctions` do not change. Every call that compiles on the base still compiles; if a signature cannot be typed that way, stop and report (spec, edge cases). The typecheck of every dependent package is part of the gate, `@prisma/orm-better-auth` included. No README, no upgrade instructions, no `api.txt`.

### Dispatch 2: Conditions are built with the stack's boolean codec

- **Outcome:** `createFunctions` and `createAggregateFunctions` take `booleanCodecId: string | undefined`. Every built-in condition has `returnType.codecId` equal to it and `returnType.nullable` computed from its operands by the spec's table; with `undefined`, building a condition throws the structured error `RUNTIME.BOOLEAN_CODEC_MISSING`, documented in `docs/reference/error-reference.md`. One function in `relational-core` finds the id by the `boolean` trait in a `CodecDescriptorRegistry`; `sql()` stores it on `BuilderContext`, and the ORM's `createOrmFunctions` reads it from `context.codecDescriptors` and uses it, with `nullable: true`, when it wraps a node operand of `fns.and` or `fns.or`. Every call site in source and tests passes the id. The SQLite projection test expects `true` and `false`.
- **Builds on:** Dispatch 1's types, which the run-time values now agree with; the spec's "Run time" and "A projected condition on MySQL and SQLite" sections.
- **Hands to:** Run-time conditions whose `returnType` names the target's boolean codec and the operands' nullability, on every target.
- **Focus:** Run time only; no exported type changes other than the two function signatures and the new lookup function. Tests first: unit tests of `returnType` for each row of the nullability table and for the `undefined` case, then the implementation. The MySQL boolean codec's decoding of a projected comparison is checked (spec, edge cases).

### Dispatch 3: The record

- **Outcome:** The README sentences of `sql-builder` and `sql-orm-client` that describe a condition match the code. `upgrade-instructions/pending/<name>/app/instructions.md` and `.../extension/instructions.md` describe the changed types, the new parameter and the projected condition on MySQL and SQLite. `api.txt` is regenerated. `api-breaks.json` holds a record for each type break that `pnpm api:compat --only @prisma/orm-family-sql` prints, and none for `createFunctions` or `createAggregateFunctions`; if the check prints those two as breaks, the dispatch reports it and adds no record. The report states the count of hand-written changed lines against `98075ccaf94ba`.
- **Builds on:** Dispatches 1 and 2 complete.
- **Hands to:** The slice-DoD: `pnpm api:check`, `pnpm api:compat --only @prisma/orm-family-sql` and `pnpm check:upgrade-coverage --mode pr --prev 98075ccaf94ba --head HEAD` pass, and the diff is under 1,000 hand-written lines.
- **Focus:** Documents and records. The upgrade instructions follow the `record-upgrade-instructions` skill, including validation by execution; prose names `@prisma/orm-*` packages only. README changes go through the `doc-review` skill. No source change; a gap found in dispatch 1 or 2 is reported, not patched here.

## Model and effort

Implementer dispatches run on Opus at medium effort, the reviewer on Opus at high effort ([`model-tier.md`](../../../../drive/calibration/model-tier.md), operator override).
