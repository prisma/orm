# Dispatch plan — operation-results

**Slice spec:** [`spec.md`](./spec.md)
**Linear:** none, by the operator's choice.
**Branch:** `worktree/update-expressions-operation-results`. Dispatches 1 to 3 were built on slice 1 (`fns-conditions`, pull request 31296) at `0deb4904c360a`, and their diff was measured against that commit. 31296 merged on 2026-12-02. Dispatch 4 rebases the branch with `git rebase --onto origin/main 0deb4904c360a`; from then on the base of every measurement and of the upgrade coverage check is `origin/main`. The head before the rebase is `04ee116bb5465`.

## Validation gate

Every dispatch runs this gate before it reports.

```bash
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-orm-client lint
pnpm --filter @internal/sql-orm-client test --coverage
pnpm --filter @internal/extension-pgvector test
pnpm fixtures:check
cd test/integration && pnpm lint
cd test/integration && pnpm test test/sql-orm-client/extension-operations.test.ts test/sql-orm-client/weighted-full-text-index-usage.test.ts test/sql-orm-client/model-accessor.pgvector.test.ts
```

Plus the lint and the tests of every other package the dispatch touched, and every integration file it added or changed, run by path.

From dispatch 6 on the gate also has, because the relational core's types change and every condition's type does:

```bash
pnpm --filter @internal/sql-relational-core lint
pnpm --filter @internal/sql-relational-core test
pnpm --filter @internal/sql-builder lint
pnpm --filter @internal/sql-builder test
pnpm typecheck:examples
pnpm api:update
pnpm api:check
cd test/integration && pnpm test test/sql-orm-client
```

`pnpm api:update` regenerates `api.txt` in the dispatch that changed an exported type, so `pnpm api:check` passes after each dispatch. The last line runs the ORM client's integration tests by path (108 files); it is not the whole integration suite.

- `pnpm build` comes first whenever an exported type changed: a stale `dist` makes a later gate red ([F24](../../../../drive/calibration/failure-modes.md#f24-stale-dist-makes-a-red-gate-look-like-a-broken-base)).
- `lint` is its own CI job and is not covered by typecheck ([F14](../../../../drive/calibration/failure-modes.md#f14-dispatch-reports-validation-green-but-ci-is-red-dispatch-gates-didnt-mirror-ci)).
- A red that looks unrelated is run on `0deb4904c360a` before it is called pre-existing ([F25](../../../../drive/calibration/failure-modes.md#f25-pre-existing-failure-claim-accepted-without-running-the-suspect-file-on-pristine-main)). Known on the base: two tests in `test/integration/test/contract-builder.test.ts` fail with `InvariantError: The stack registers no codec with the boolean trait`. They are not fixed here.
- A hook in this worktree refuses a command that looks like a run of the whole integration or e2e suite. Integration files are run by path from inside the package.
- A test filter is passed as `pnpm --filter <pkg> test <path>`, not after `--` at the workspace root ([F40](../../../../drive/calibration/failure-modes.md#f40-test-filters-after----are-dropped-so-a-targeted-run-executes-the-whole-suite)).
- `pnpm fixtures:check` is expected to change nothing: no contract is emitted differently.

After each dispatch the orchestrator measures `git diff --shortstat 0deb4904c360a -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'` and the same with the `api-breaks.json` files, and reports both numbers to the operator. From dispatch 4 on the base of both commands is `origin/main`, and a red gate that looks unrelated is run on `origin/main` before it is called pre-existing. If the first is likely to pass 1,000 by the end of the slice, the orchestrator tells the operator before the next dispatch starts.

## Calibration references

- [F3](../../../../drive/calibration/failure-modes.md#f3-discovery-via-test-suite-instead-of-grep): the uses of an operation method's result in `packages/`, `examples/` and `test/` are listed by grep before the type changes, not by what fails to compile.
- [F13](../../../../drive/calibration/failure-modes.md#f13-regression-test-for-a-boundary--scoping-property-doesnt-discriminate): each nullability test has a nullable and a non-null case, and fails when the rule is replaced by a constant.
- [F33](../../../../drive/calibration/failure-modes.md#f33-a-test-double-returns-what-the-real-dependency-never-returns-so-the-test-covers-a-path-production-cannot-reach): an operation registered in a unit test returns what `buildOperation` returns, not `undefined`.
- [F34](../../../../drive/calibration/failure-modes.md#f34-the-in-loop-reviewer-passes-sql-lowering-by-reading-it-a-review-that-runs-the-code-finds-injection-and-invalid-sql): the reviewer of dispatch 2 runs the chained operation against Postgres and reads the SQL it sends.
- [F36](../../../../drive/calibration/failure-modes.md#f36-stacked-pr-fails-upgrade-coverage-because-the-fragment-lives-on-its-base-branch): upgrade coverage is checked against `0deb4904c360a`, not `origin/main`, until the rebase.
- [F37](../../../../drive/calibration/failure-modes.md#f37-stacked-prs-that-ship-in-one-release-each-write-an-upgrade-entry-relative-to-the-previous-slice-so-the-release-guide-describes-states-users-never-had): the upgrade instructions describe the change from the last release, in which a predicate result is a node and a value result is a comparison-methods object.
- [F44](../../../../drive/calibration/failure-modes.md#f44-a-change-in-what-a-command-does-passes-pr-ci-and-fails-in-the-merge-queue-in-integration-tests-the-slice-never-touched): integration tests run only in the merge queue. The brief that started this slice asked for a local run of the whole integration suite; the operator withdrew that on 2026-12-08. The ORM client's integration tests are run by path instead.
- [F49](../../../../drive/calibration/failure-modes.md#f49-guards-helpers-and-tests-are-written-for-inputs-the-public-api-cannot-produce-then-removed): no guard for an operation that returns something other than an expression, and none for a contract with two boolean codecs.
- [F10](../../../../drive/calibration/failure-modes.md#f10-parallel-slices-collide-on-a-shared-non-source-artefact-reviewer-trusts-the-scope-claim-over-git-show---stat): slice 2 changes the same `api.txt` and `api-breaks.json` files in another worktree. The reviewer reads `git show --stat` of each commit and checks that no comparison declaration changed.
- Grep library: [test-literal hygiene](../../../../drive/calibration/grep-library.md#test-literal-hygiene) for codec id literals in the new tests.

## Shape

The types first: the type of a result refers to itself through `CodecField`, and whether TypeScript accepts that in every dependent package has to be known before the run time is built. Then the run-time values. Then the record. After each dispatch the workspace compiles and every package's tests pass. Between dispatches 1 and 2 a result is typed as an expression while it is still a node or a comparison-methods object at run time; no pull request is opened in that state.

### Dispatch 1: An operation method is typed as returning an expression

- **Outcome:** `QueryOperationMethod` returns, for a predicate operation, `Expression<{ codecId: <declared return codec>; nullable: N }>`, and for any other operation `CodecField<TContract, <declared return codec>, N>`, where `N` follows the spec's rule. `FieldOperations` and `CodecOperations` pass the receiver's nullability. Type tests on a Postgres contract show both result kinds on a nullable and a non-null field, an operation called on a result, a predicate result accepted by `where`, the exported `and`, `or` and `not`, and `fns.and`, and `.not()` on a predicate result refused. The existing assertions that name `ComparisonMethods<...>` or `AnyExpression` for an operation's result are changed. Every package and example in the workspace compiles.
- **Builds on:** The spec's sections "The type of an operation method" and "What stops compiling"; slice 1's `FunctionCondition` and `BooleanCodecId`, which `fns.and` reads.
- **Hands to:** The type the run-time values of dispatch 2 must agree with, and the list of call sites in `packages/`, `examples/` and `test/` that stopped compiling and how each was rewritten, which dispatch 3 turns into upgrade instructions.
- **Focus:** Types and their tests. `createExtensionMethodFactory` does not change. `ComparisonMethodFns`, `COMPARISON_METHODS_META`, `OrmOperation` and `OrmFunctionResult` do not change. If a call site stops compiling for a reason other than the kinds the spec names, or TypeScript reports an instantiation that is too deep, stop and report. No README, no upgrade instructions, no `api.txt`.

### Dispatch 2: An operation method returns an expression at run time

- **Outcome:** `createExtensionMethodFactory` returns an expression whose `buildAst()` gives the node the implementation built and whose `returnType` has the declared codec id and `nullable` true when the receiver's or the declared one is. A predicate result has nothing else. A value result is built by the function that builds a scalar field's accessor and has the comparison methods of its return codec and the operations registered for it. Unit tests show this on a nullable and a non-null field. A Postgres integration file runs a query whose `where` calls an operation on an operation result, and one that passes a predicate result on a nullable field to `fns.and`.
- **Builds on:** Dispatch 1's types; the spec's "Run time" section.
- **Hands to:** Results that agree with their types at run time, in `where` and `orderBy`.
- **Focus:** Run time and its tests, written first. No exported type changes. The edit of `createScalarFieldAccessor` is as small as the reuse allows, and no comparison factory changes. Every position that receives a callback's condition is checked by grep to turn an expression into its node; a position that does not is reported, not patched outside `model-accessor.ts`.

### Dispatch 3: The record

- **Outcome:** The sentences of the ORM client's README that describe what an operation on a field returns match the code. `upgrade-instructions/pending/<name>/app/instructions.md` and `.../extension/instructions.md` describe what stops compiling, as the spec's section of that name lists it, relative to the last release. `api.txt` is regenerated. `api-breaks.json` holds a record for each break `pnpm api:compat` prints for this slice's change, if the check can run on this machine. The report lists each changed export for the pull request's `## API changes` section and states the count of changed lines against `0deb4904c360a`, with and without the `api-breaks.json` files.
- **Builds on:** Dispatches 1 and 2 complete; dispatch 1's list of rewritten call sites.
- **Hands to:** The slice's done conditions on `pnpm api:check` and `pnpm check:upgrade-coverage --mode pr --prev 0deb4904c360a --head HEAD`.
- **Focus:** Documents and records. The upgrade instructions follow the `record-upgrade-instructions` skill, including validation by execution; prose names `@prisma/orm-*` packages only. README changes go through the `doc-review` skill. No source change; a gap found in dispatch 1 or 2 is reported, not patched here. A record whose fingerprint slice 1 wrote and this slice's `api.txt` changes is recomputed, not duplicated.

### Dispatch 4: The branch is on main and agrees with slice 2

- **Added:** 2026-12-08, when the operator asked for the rebase. Slices 2, 4, 5 and 9 merged after dispatch 3 was written, and slice 2 changed the same two source files.
- **Outcome:** The branch is `origin/main` plus this slice's commits. An operation method on main's code returns what the slice spec states: a predicate result with nothing but the expression protocol, a value result built by the function that builds a scalar field's accessor, so a comparison on it is a typed condition of the contract's boolean codec, nullable when the result is. No operation result is typed with the node form of the comparison methods. Type tests and unit tests show the comparison on a value result on a nullable and a non-null receiver, and that `where` refuses a value result. Type tests and one Postgres integration test show a value result as an update value in the `updateAll` callback (operator, 2026-12-08, sent to the implementer as an addition to the brief while the dispatch ran). `api.txt` is regenerated. Every gate passes on the rebased branch.
- **Builds on:** Dispatches 1 to 3; slice 2's `TypedComparisonMethodFns`, `conditionMethod` and `Condition<Contract>` on main; the slice spec's section "After the rebase onto main".
- **Hands to:** A branch on which the documents of dispatch 5 can be checked against the code that will merge, and the list of everything that compiled in `v8.0.0-rc.28` and stopped compiling.
- **Focus:** The rebase, the source and the tests. No declaration or factory of slice 2's comparison methods changes, except the comment on `UntypedComparisonMethodFns`. The README and the upgrade instructions are carried through the rebase unchanged and are dispatch 5's. If something stops compiling that the spec's four kinds do not cover, or a decision of slice 2 and one of this slice cannot both hold, stop and report.

### Dispatch 5: The record agrees with main and the last release

- **Added:** 2026-12-08. It is round 2 of dispatch 3 with the reviewer's open findings, widened by what the rebase changed.
- **Outcome:** The upgrade instructions describe the change from `v8.0.0-rc.28`: the reviewer's findings D3-1 and D3-2 are fixed, the two new kinds of code that stop compiling and the entry for `fns.and` and `fns.or` are written, and every sample names `Condition<Contract>`. The sentence in slice 2's pending upgrade instructions that says a predicate operation still returns a node is corrected. Every README sentence about the result of an operation on a field, slice 2's among them, is true of the rebased code. `pnpm api:compat` was tried again.
- **Builds on:** Dispatch 4's branch and its list; the slice spec's sections "What stops compiling" and "`fns.and` and `fns.or` with predicate results"; `reviews/code-review.md` findings D3-1 and D3-2.
- **Hands to:** The slice's done conditions on `pnpm api:check` and `pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD`, and the `## API changes` list for the pull request.
- **Focus:** Documents and records. Each sample is type-checked on the rebased branch. No source change.

## The widening: every condition is a Boolean field

Added on 2026-12-11. The operator widened the slice on 2026-12-10 (slice spec, section "Every condition is a Boolean field"). Dispatches 6 to 9 are built on the head of pull request 31404, `7c7a68bd71b12` plus the commits under `projects/`. Nothing is pushed until dispatch 9 is accepted, so the open pull request does not show a half-changed design. The spike branch `spike/conditions-as-boolean-fields` is read, not merged: its commits have no tests.

After each dispatch the workspace compiles, every gate passes, and the orchestrator reports the size of the diff against `origin/main` to the operator. No limit applies.

### Dispatch 6: A predicate operation and a comparison return a Boolean field

- **Outcome:** `OperationResult` has no case for the `boolean` trait and `createExtensionMethodFactory` builds every result with the function that builds a scalar field's accessor. `conditionMethod` builds a comparison's result with the same function. `ComparisonMethods`, `ComparisonMethodFns` and the types between them take the contract in the place of the condition codec id, and with a contract a comparison method returns `CodecField<TContract, B, N>`. Type tests and unit tests show the Boolean field for a predicate operation, a field comparison, `isNull()`, a comparison on an operation result and a comparison on a condition, each for a nullable and a non-null case, and that a relation's `some()` and a comparison in `having` are still nodes. Every existing test that asserts an exact type, an exact `returnType` or the exact keys of such a condition states the new one in full. `api.txt` is regenerated.
- **Builds on:** The pull request's head; the slice spec's sections "The type of an operation method", "Run time" and "Every condition is a Boolean field"; the first two commits of the spike.
- **Hands to:** Conditions built from a field that are fields at run time and in their types, and the function that builds a field from a node, which dispatches 7 and 8 call.
- **Focus:** `types.ts` and `model-accessor.ts` of the ORM client and their tests, written first. `fns`, `callback-tools.ts`, `filters.ts` and the relational core do not change; a condition from `fns` or from the exported `and`, `or`, `not` is still an expression without methods after this dispatch, and tests that mix the two kinds in one inferred array are left to the dispatch that makes them agree, if they cannot pass yet the implementer reports which. If a package or an example stops compiling, or TypeScript reports an instantiation that is too deep, stop and report.

### Dispatch 7: A condition from `fns` in an ORM callback is a Boolean field

- **Outcome:** `BuiltinFunctions` in the relational core takes a second type parameter that names the condition type for each of the two nullabilities, with today's types as the default; `Equality`, `Comparison`, `MembershipTest`, `exists` and `notExists` return the member their computed nullability selects. In the ORM, `OrmFunctionsOf` and `OrmLogicalFunction` take the contract, and `fns.eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `exists`, `notExists`, `fns.and`, `fns.or` and a registered operation with a boolean result return the Boolean field, and `fns.raw` with the boolean codec returns the Boolean field with `asc()` and `desc()` kept (operator, 2026-12-11, sent to the implementer as an addition to the brief while the dispatch ran), in their types and at run time. Type tests and unit tests show it for a nullable and a non-null case. A type test shows that the SQL query builder's `fns.eq`, `fns.in` and `fns.exists` return exactly `FunctionCondition<CT, N>`, and no existing test under `packages/2-sql-family` is changed. `api.txt` is regenerated.
- **Builds on:** Dispatch 6's function that builds a field from a node; the third commit of the spike; the slice spec's paragraph "`fns` in an ORM callback".
- **Hands to:** Every condition an ORM callback can build, except through the exported `and`, `or`, `not`, a relation filter and `having`, is a Boolean field.
- **Focus:** `relational-core/src/functions.ts` (types only), the ORM's `types.ts` and `callback-tools.ts`, and their tests, written first. Nothing the relational core does at run time changes. A result of `fns` whose codec is not the boolean codec is unchanged. If the SQL query builder's types change in any way a test or `api.txt` shows, stop and report.

### Dispatch 8: The exported `and`, `or` and `not` are left as they are

- **History:** Rounds 1 and 2 built the result from the first operand that is a field. Round 1's type mechanism broke the declarations of `examples/prisma-8-demo`, round 2's resolved to `never`. The operator withdrew the design on 2026-12-22.
- **Outcome:** `filters.ts` and the types and the run-time value of the exported `and`, `or` and `not` are what they are on `7c7a68bd71b12`. No field has a hidden property or a type-only member that names the contract. Type tests and unit tests show that the three functions accept Boolean fields and return an expression of the boolean codec without methods. Kept from round 1: the fixes of D7-1, D7-2 and D7-3, `scalar-field.ts` and the absence of an import cycle between `callback-tools.ts` and `model-accessor.ts`, and the Postgres integration test with three `where` calls. `examples/prisma-8-demo` compiles. `api.txt` is regenerated.
- **Builds on:** Dispatch 7; the slice spec's paragraph "The exported `and`, `or` and `not`".
- **Hands to:** The source and the tests of the widened slice, complete.
- **Focus:** Removal. No new design.

### Dispatch 9: The record of the widened slice

- **Outcome:** The ORM client's README, the four pending upgrade instruction files (`typed-operation-results` and `field-conditions`, `app` and `extension`) and the comments in the changed source describe a condition as a Boolean field and are true of the code. Every sample in them is type-checked on the branch. The upgrade instructions describe the change from the last release and name no state that was never released. `api.txt` is current. The report lists every changed export for the pull request's `## API changes` section, and what the pull request description (`wip/pr-operation-results-body.md`) says that is no longer true.
- **Changed on 2026-12-22:** `8.0.0-rc.29` was released with slice 2, so only the two `typed-operation-results` files are pending, and they describe the change from rc.29, field comparisons and `fns` conditions included. The break records against rc.28 no longer apply. See the brief.
- **Builds on:** Dispatches 6 to 8 accepted.
- **Hands to:** A branch the orchestrator pushes. The break records are updated from the `API compatibility` job after the push, as on 2026-12-09.
- **Focus:** Documents and records; no source change except comments. README and upgrade instruction changes go through the `doc-review` skill. A gap found in dispatches 6 to 8 is reported, not patched here.

### Close of the widened slice

1. Manual QA of the widened design: the script `manual-qa.md` gains scenarios for a comparison on a condition and for the upgrade instructions followed on code written for the last release; one `drive-qa-run` report.
2. The slice spec's done conditions walked one by one.
3. Push; the pull request description is rewritten; the break records follow the `API compatibility` job.
4. The operator is told, and the code walkthrough resumes at chunk 4 on the new code.

## Slice close (before the widening)

Done by the orchestrator after dispatch 5 is accepted, in this order:

1. The ORM client's integration tests, run locally by path: `cd test/integration && pnpm test test/sql-orm-client`. Every failure in them must also fail on `origin/main`. The whole integration suite is left to the merge queue (operator, 2026-12-08).
2. Manual QA: a `drive-qa-plan` script under this slice's folder and one `drive-qa-run` report, for an application author (a query that calls an operation on an operation result, and the upgrade instructions followed on code that calls `.not()` on a predicate result) and for an extension author (an extension's operation called as a method returns an expression without a change to the extension).
3. The spec's done conditions walked one by one.
4. The operator is told the slice is finished. 31296 has merged and dispatch 4 rebased the branch, so the pull request is opened then.

## Model and effort

Implementer dispatches run on Opus at medium effort, the reviewer on Opus at high effort ([`model-tier.md`](../../../../drive/calibration/model-tier.md), operator override).
