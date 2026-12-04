# Dispatch plan — field-conditions

**Slice spec:** [`spec.md`](./spec.md)
**Linear:** none, by the operator's choice.
**Branch:** `worktree/update-expressions-field-conditions`, stacked on slice 1 (pull request 31296) at `0deb4904c360a`. Once 31296 has merged: `git fetch`, then `git rebase --onto origin/main 0deb4904c360a`. No pull request for this slice before that.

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
- Standing floor whatever the diff touches: `@internal/sql-orm-client`; the workspace typecheck, which covers `@prisma/orm-better-auth`, `examples/prisma-8-demo`, `@internal/mysql-live-tests` and the extensions that use the model accessor; and the `test/integration` files under `test/sql-orm-client/` that the dispatch changes or that cover a changed behaviour.
- A red that looks unrelated is run on `0deb4904c360a` before it is called pre-existing ([F25](../../../../drive/calibration/failure-modes.md#f25-pre-existing-failure-claim-accepted-without-running-the-suspect-file-on-pristine-main)). Two failures are known on the base: the two tests in `test/integration/test/contract-builder.test.ts` that fail with `InvariantError: The stack registers no codec with the boolean trait`. They are not fixed here.
- A test filter is passed as `pnpm --filter <pkg> test <path>`, not after `--` at the workspace root ([F40](../../../../drive/calibration/failure-modes.md#f40-test-filters-after----are-dropped-so-a-targeted-run-executes-the-whole-suite)).
- Each report states the count of hand-written changed lines against `0deb4904c360a`, outside `projects/`, `api.txt` and `api-breaks.json`, and the `api-breaks.json` count on its own.

## Calibration references

- [F3](../../../../drive/calibration/failure-modes.md#f3-discovery-via-test-suite-instead-of-grep): the tests that compare a comparison with a node, and the uses of `Condition`, `WhereCallbackResult`, `and`, `or` and `not`, are listed by grep, not by what fails to compile.
- [F13](../../../../drive/calibration/failure-modes.md#f13-regression-test-for-a-boundary--scoping-property-doesnt-discriminate): each nullability test has a case on both sides of the rule, and fails when the computation is replaced by a constant.
- [F33](../../../../drive/calibration/failure-modes.md#f33-a-test-double-returns-what-the-real-dependency-never-returns-so-the-test-covers-a-path-production-cannot-reach): a test context gets a boolean codec of the shape a real stack registers.
- [F36](../../../../drive/calibration/failure-modes.md#f36-stacked-pr-fails-upgrade-coverage-because-the-fragment-lives-on-its-base-branch): upgrade coverage is checked against `0deb4904c360a` while the branch is stacked.
- [F44](../../../../drive/calibration/failure-modes.md#f44-a-change-in-what-a-command-does-passes-pr-ci-and-fails-in-the-merge-queue-in-integration-tests-the-slice-never-touched): integration tests run only in the merge queue, so the last dispatch runs the whole integration suite locally.
- [F49](../../../../drive/calibration/failure-modes.md#f49-guards-helpers-and-tests-are-written-for-inputs-the-public-api-cannot-produce-then-removed): no guard for operands of `and` or `or` with different codec ids; `where` rejects the result in the types.
- Grep library: [test-literal hygiene](../../../../drive/calibration/grep-library.md#test-literal-hygiene) for codec id literals in the new tests.

## Shape

The field comparisons first: they carry the nullability rules and the largest part of the diff, the rewritten tests, so the size of the slice is known after the first dispatch. Then the three helpers and what `where` accepts, which depend on comparisons being typed. Then the record. After each dispatch the workspace compiles and every touched package's tests pass, and an application sees a consistent state: after dispatch 1 a comparison is a typed condition, `and(...)` of two comparisons is still a node, and `where` accepts both.

### Dispatch 1: A comparison on a field returns a typed condition

- **Outcome:** A comparison method on a field of the model accessor returns `FunctionCondition<CT, N>` in the types and an expression with the matching `returnType` at run time, with the nullability of the spec's table. `ComparisonMethods` has the two optional type parameters of the spec, and without them returns nodes. Unit tests show the `returnType` of each row of the table; type tests show each row once, and the codec id on a Postgres, a MySQL and a SQLite contract. The existing tests that compare a comparison with a node compare its `buildAst()`. The syntax tree and the SQL of every existing query are unchanged.
- **Builds on:** Slice 1's `FunctionCondition`, `BooleanCodecId` and `booleanCodecIdOf`; the spec's sections "What a field comparison returns", "The type of the comparison methods" and "What does not change".
- **Hands to:** Field comparisons that are typed expressions, which dispatch 2's helpers read the codec id and nullability from; the measured size of the rewritten tests.
- **Focus:** The comparison method types and the scalar field accessor, and their tests. `QueryOperationMethod` and `createExtensionMethodFactory` are not edited; the `having` builder keeps returning nodes. `Condition`, `WhereCallbackResult`, `and`, `or` and `not` do not change in this dispatch. Every call that compiles on the base still compiles; if one cannot, stop and report. No README, no upgrade instructions, no `api.txt`.

### Dispatch 2: `and`, `or` and `not` return typed conditions, and `where` accepts only the contract's boolean codec

- **Outcome:** The exported `and`, `or` and `not` return a typed condition when every operand is a typed expression and a node otherwise, as the spec's table states, in the types and at run time. `Condition` and `WhereCallbackResult` take the contract, and each callback position that returned them returns the type for its contract, so `where((p) => p.title)` is a compile error and a node is still accepted. Type tests show the helpers' results, that a callback annotated as returning `Condition<Contract>` is accepted by `where`, `some`, `every` and `none`, and that `where` rejects a field that is not boolean on each of the three contracts. Unit tests show the helpers' `returnType`.
- **Builds on:** Dispatch 1's typed comparisons; the spec's sections "`and`, `or`, `not`" and "`Condition` and what `where` accepts".
- **Hands to:** The final types of every export this slice changes, which dispatch 3 records.
- **Focus:** `filters.ts`, the two condition types and the callback positions that use them, and their tests. `@prisma/orm-better-auth` and `examples/prisma-8-demo` compile without a change to their source; if one does not, stop and report (spec, edge cases). No README, no upgrade instructions, no `api.txt`.

### Dispatch 3: The record

- **Outcome:** The README sentences of `sql-orm-client` that describe a condition match the code. `upgrade-instructions/pending/<name>/app/instructions.md` and `.../extension/instructions.md` describe what a field comparison and the three helpers return, the node methods and annotations that stop compiling, and `Condition<Contract>` and `WhereCallbackResult<Contract>`. `api.txt` is regenerated. `api-breaks.json` holds a record for each break `pnpm api:compat` prints; if the check cannot run on this machine, the report says so and adds no record. The whole integration suite has been run, with no failure other than the two known ones.
- **Builds on:** Dispatches 1 and 2 complete.
- **Hands to:** The slice-DoD: `pnpm api:check` and `pnpm check:upgrade-coverage --mode pr --prev 0deb4904c360a --head HEAD` pass, the integration suite is run, and the diff is under 1,000 hand-written lines.
- **Focus:** Documents and records. The upgrade instructions follow the `record-upgrade-instructions` skill, including validation by execution; prose names `@prisma/orm-*` packages only. README changes go through the `doc-review` skill. No source change; a gap found in dispatch 1 or 2 is reported, not patched here.

## Model and effort

Implementer dispatches run on Opus at medium effort, the reviewer on Opus at high effort ([`model-tier.md`](../../../../drive/calibration/model-tier.md), operator override).
