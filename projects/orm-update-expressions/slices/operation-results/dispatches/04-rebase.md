# Brief: D4 the branch is on main and agrees with slice 2

## Task

Rebase this branch onto `origin/main` and make the slice's source and tests state on main's code what the slice spec states, such that an operation method returns the results the spec describes, a comparison on a value result is a typed condition as a field's comparison is since slice 2, and every gate passes on the rebased branch.

The operator asked for the rebase on 2026-12-08. Pull request 31296 (slice 1) has merged. So have slice 2 (`field-conditions`, 31353), slices 4 and 5 (the callback form of `updateAll`, `updateAndCount` and `updateFirst`), slice 9 (`fns.add` and its siblings) and 31320 (query operations looked up by codec). Slice 2 changed `types.ts` and `model-accessor.ts`, the two files this slice changes.

## What to read first

- The slice spec, which changed today: `projects/orm-update-expressions/slices/operation-results/spec.md`. Read "The type of an operation method", "What stops compiling", "`where` and a value result" and "After the rebase onto main".
- Slice 2's spec on main: `projects/orm-update-expressions/slices/field-conditions/spec.md` (`git show origin/main:<path>` before the rebase). Its section "The type of the comparison methods" says what it left for this slice.
- On main: `TypedComparisonMethodFns`, `UntypedComparisonMethodFns`, `ComparisonMethods`, `QueryOperationMethod`, `CodecOperations`, `CodecField`, `Condition` in `packages/3-extensions/sql-orm-client/src/types.ts`; `conditionMethod`, `createScalarFieldAccessor`, `createExtensionMethodFactory` in `src/model-accessor.ts`.

## The rebase

- `origin` is fetched; `origin/main` is `1ba442848abb6`. The head of this branch is the commit that adds this brief, on top of `04ee116bb5465`.
- The command the operator named: `git rebase --onto origin/main 0deb4904c360a`. The orchestrator tried it: it stops at the fourth commit, `8b3b4d2a573a3`, with a conflict in `types.ts`, and was aborted. Expect more conflicts in `model-accessor.ts`, `api.txt`, the README and the tests.
- The pull request is squash-merged, so the commits of dispatches 1 to 3 need not survive one by one. You may fold source and test commits together where that avoids resolving the same conflict several times. Keep the `docs(projects)` commits as commits that touch only `projects/`, with their content unchanged.
- For `api.txt`, take main's file in the conflict and regenerate it at the end with `pnpm build` and `pnpm api:update`.
- The state before the rebase stays reachable as `04ee116bb5465`; `git diff 0deb4904c360a 04ee116bb5465 -- <path>` shows what this slice changed in a file. Do not push. Do not use `git stash`.
- After the rebase: `CI=true pnpm install`, then `pnpm build`, before any other gate. Main changed dependencies.

## Scope

**In:**

- `types.ts`: `QueryOperationMethod`, `OperationResult`, `OperationResultNullable`, `CodecOperations`, `FieldOperations` on main's declarations. The result for a declared return codec that is not among the contract's codecs must not use the node form of the comparison methods: after this dispatch `HavingComparisonMethods` is the only user of `UntypedComparisonMethodFns`. Correct the existing comment on `UntypedComparisonMethodFns`, which names the result of an operation as a user.
- `model-accessor.ts`: `createExtensionMethodFactory` and, as far as the reuse needs, `createScalarFieldAccessor`, on main's code. A value result is built by the function that builds a scalar field's accessor, so its comparisons are built by main's `conditionMethod` with the result's nullability.
- Tests: the tests of dispatches 1 and 2 on main's helpers and fixtures. New type tests and unit tests, written before the source change where the rebase allows it: a comparison on a value result is `Expression<{ codecId: 'pg/bool@1'; nullable: N }>` with `N` by slice 2's table, on a nullable and on a non-null receiver, and its run-time `returnType` agrees; `where` refuses a value result (one negative type test).
- Any test or example on main that reads the result of an operation method as a node or as an object without `buildAst`. Rewrite it and list it.
- `api.txt`, regenerated.

**Out:**

- Slice 2's declarations and factories: `TypedComparisonMethodFns`, `ComparisonMethodFns`, `ComparisonMethods`, `COMPARISON_METHODS_META`, `conditionMethod`, `filters.ts`, `Condition`, `WhereCallbackResult`. If one has to change, stop and report.
- The README and the files under `upgrade-instructions/`. Carry them through the rebase with the content they have; resolve a README conflict by placing this slice's two edits in main's text. Dispatch 5 rewrites them. Report every sentence you notice that is false after the rebase.
- `having`, relation filters, `OrmOperation`, the numeric operations, any operation declaration, `packages/1-framework`, any `contract.d.ts`.
- `api-breaks.json`.
- New tests of an operation result as an update value. See the probes.

## Probes, reported and not committed

Write each as a scratch file, run it, report the result, and remove the file.

1. Does `db.Post.updateAll((p) => ({ title: p.title.fullTextHeadline(q) }))`, or the nearest call the integration fixture allows, compile on the rebased branch, and what SQL does it send on Postgres? The operator decides whether this slice tests it.
2. Does a value result still compile where it is annotated with the type it has in `v8.0.0-rc.28`, such as `ComparisonMethods<number, 'equality' | 'order' | 'numeric'>` for `fullTextRank`? Read the exact old type from `git show v8.0.0-rc.28:packages/3-extensions/sql-orm-client/src/types.ts`. Before the rebase it compiled; the comparison methods now return typed conditions where the annotation names nodes.
3. The eight cases of an inferred variable or array type from the review of dispatch 3 (`reviews/code-review.md`, the table the reviewer wrote for the orchestrator), run again on the rebased branch, with `Condition<Contract>` in the annotated case. Add: an array inferred from a predicate result that then receives a relation filter such as `p.posts.some()`. Report a table: the code, compiles or the error.
4. In `v8.0.0-rc.28`, what is the type of `fns.and(p.title.ilike('%a%'), p.title.ilike('%b%'))` on fields that are not nullable? Read `OrmLogicalFunction` and `OrmLogicalOperandNullable` at that tag and say which line decides it. On the rebased branch the type test of dispatch 1 says `nullable: false`.
5. Is any numeric operation of slice 9 (`add`, `subtract`, `multiply`, `divide`, `integerDivide`) a method on an ORM field on the rebased branch, on any target, in the types or at run time? The spec expects none until slice 10.

## Completed when

- [ ] `git merge-base HEAD origin/main` is `1ba442848abb6`, or the newer head of `origin/main` if you fetched again, and the working tree is clean.
- [ ] `git diff origin/main --stat -- . ':!projects'` shows only files this slice is meant to change. No change of main is reverted: for each file in that list, the diff against `origin/main` contains only this slice's change.
- [ ] The type tests and unit tests named under "In" exist and pass, and each nullability test fails when the rule is replaced by a constant. Say which test fails for which constant.
- [ ] `grep -n 'UntypedComparisonMethodFns\|ComparisonMethods<' packages/3-extensions/sql-orm-client/src/types.ts` shows no use by an operation result without a condition codec id.
- [ ] The two Postgres integration tests of dispatch 2 pass and send the SQL they sent before the rebase, or you report the difference and its cause.
- [ ] Every gate below passes, or fails in the same way on `origin/main`, shown by running it there.
- [ ] The report has the list of everything that compiles in `v8.0.0-rc.28` and does not compile on the rebased branch, with the place you met it.

## Standing instruction

Stay focused on the goal; control scope. A trivial fix that obviously serves the goal goes in the same dispatch with a one-line note in your report. Anything that pulls you off the goal halts and is reported, even if it looks useful.

## Rules that apply to every edit

The rules of the brief of dispatch 1 apply unchanged: work only inside this worktree; no code comments and no JSDoc on new declarations; no metaphor about code; the repository's `CLAUDE.md`; nothing under `projects/` edited; signed-off commits that name their paths; no push; never the whole integration or e2e suite, integration files by path from inside `test/integration`; one test suite at a time. Slices 5, 6, 7, 8, 10, 11, 12 and 13 are other sessions' work.

## Validation gates

```bash
CI=true pnpm install
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-orm-client lint
pnpm --filter @internal/sql-orm-client test --coverage
pnpm --filter @internal/extension-pgvector test
pnpm --filter @internal/extension-postgis test
pnpm fixtures:check
pnpm api:update
pnpm api:check
cd test/integration && pnpm lint
cd test/integration && pnpm test test/sql-orm-client/extension-operations.test.ts test/sql-orm-client/extension-operations.test-d.ts test/sql-orm-client/weighted-full-text-index-usage.test.ts test/sql-orm-client/model-accessor.pgvector.test.ts test/contract-builder.test.ts
```

Plus the lint and tests of every other package you touched, every integration and example test file that calls an operation as a method on an ORM field, by path, and the typecheck and tests of `@prisma/orm-better-auth` if its package depends on the ORM client's condition types. `prisma7-adoption#typecheck` failed on this machine before the rebase in its engine download; if it still does, say so and show that `tsc` did not run. `contract-builder.test.ts` had two failures on the old base; report whether they are gone.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 150 minutes of wall clock. If you pass it, stop and report where you are.
- **Heartbeat:** append one line to `wip/heartbeats/implementer.txt` at each change of phase (`reading`, `rebase`, `tests`, `source`, `probes`, `gates`, `done`), with an ISO timestamp.
- **Halt conditions:** a declaration or factory of slice 2 has to change; a decision of slice 2's spec and one of this slice's spec cannot both hold; something stops compiling that the four kinds of the slice spec do not cover; TypeScript reports an instantiation that is too deep, or the typecheck of the ORM client or of a dependent package takes noticeably longer than on `origin/main`; the rebase would drop or rewrite a commit of main. In each case stop, leave the branch in a state you describe exactly (finish or abort the rebase; never leave it in progress), and report. Do not choose a different design.

## Return shape

1. What the rebase did: the commits before and after (`git log --oneline origin/main..HEAD`), each conflict and how it was resolved.
2. The final text of `OperationResult`, `OperationResultNullable`, `QueryOperationMethod`, `createExtensionMethodFactory` and each other function you changed, verbatim.
3. What changed in this slice's behaviour or types because of main, beyond the conflicts.
4. The tests you added or rewrote, each with file and reason, and the two constants check.
5. The five probes, each with its result.
6. The list of what compiles in `v8.0.0-rc.28` and not on this branch.
7. Every sentence in the README or under `upgrade-instructions/` that you noticed is false after the rebase.
8. Each gate command with its result. For a failure: the output, and whether it also fails on `origin/main`.
9. `git diff --shortstat origin/main -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'` and the same without the last exclusion. The time and peak memory of the ORM client's typecheck if you measured them.
10. Anything you saw that the spec does not cover.
