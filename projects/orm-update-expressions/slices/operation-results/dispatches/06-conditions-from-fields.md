# Brief: D6 a predicate operation and a comparison return a Boolean field

## Task

Make a predicate operation called on a field and every comparison method of a field return the field of the boolean codec, in their types and at run time, such that `p.views.gt(10).isNull()` and `p.title.ilike('%x%').eq(false)` compile and build the nodes they describe, and every gate passes.

The operator widened this slice on 2026-12-10, after pull request 31404 was opened: a condition is a Boolean field, `CodecField<TContract, B, N>` with `B` the contract's boolean codec. This dispatch does the conditions that are built from a field. `fns` is dispatch 7, the exported `and`, `or`, `not` are dispatch 8, documents are dispatch 9. Nothing is pushed until dispatch 9 is accepted.

## What to read first

- The slice spec, rewritten today: `projects/orm-update-expressions/slices/operation-results/spec.md`. Read the note under the title, "The type of an operation method", "Run time", "Every condition is a Boolean field" and "What stops compiling".
- Project spec, decision 17, amended today: `projects/orm-update-expressions/spec.md`.
- The spike: `git diff 7c7a68bd71b12 spike/conditions-as-boolean-fields -- packages`. Its first two commits (`1b1e1cd4094ac`, `14ef38e754d53`) are this dispatch without tests. Read them; do not cherry-pick them. The spike added the contract as a seventh type parameter and kept the condition codec id. This dispatch replaces the fifth parameter instead (below).
- The spike's logs of what failed: `wip/spike-p1*`, `wip/spike-p2*`.

## Scope

**In:**

- `packages/3-extensions/sql-orm-client/src/types.ts`:
  - `OperationResult` loses its case for the `boolean` trait, and `IsBooleanReturn` is removed if nothing else uses it.
  - `ComparisonMethods`, `ComparisonMethodFns`, `TypedComparisonMethodFns`, `EqualityCondition`, `OrderCondition`, `MembershipCondition` and `FieldCondition` take the contract where they take the condition codec id today. With a contract, a method returns `CodecField<TContract, BooleanCodecId<ExtractCodecTypes<TContract>>, N>`. Without one (`never`, the default) `ComparisonMethodFns` is the node form, which only `having` uses. Every caller in `src/` passes the contract; `HavingComparisonMethods` passes none.
  - The doc comments on the types you change, where they say what a comparison returns.
- `packages/3-extensions/sql-orm-client/src/model-accessor.ts`: `createExtensionMethodFactory` has no case for the `boolean` trait. `conditionMethod` builds its result with `createScalarFieldAccessor`, given the comparison's node, the context's boolean codec and the nullability it computes today.
- Tests, written before the source change:
  - Type tests: the exact type `CodecField<Contract, 'pg/bool@1', N>` of a predicate operation, a field comparison (`eq`, `gt`, `like`, `in`), `isNull()`, a comparison on an operation result and a comparison on a condition, each for a nullable and a non-null case. A relation's `some()` and a comparison in `having` are still nodes. Where the ORM client has a type-test contract for SQLite or MySQL, a field comparison there has that target's boolean codec.
  - Unit tests: each of those at run time has `buildAst`, the comparison methods and the operations of the boolean codec, and the `returnType` it had; `p.views.gt(10).isNull()` and `p.title.ilike('%x%').eq(false)` build the nodes they describe.
  - Every existing test, in any package, that asserts an exact type, an exact `returnType` or the exact keys of such a condition is rewritten to state the new one in full. None is weakened to a looser matcher, and none is deleted. List each in the report.
- `api.txt`, regenerated with `pnpm api:update` after `pnpm build`.

**Out:**

- `callback-tools.ts`, `filters.ts`, `OrmFunctionsOf`, `OrmFunctionResult`, `OrmLogicalFunction`, the relational core. After this dispatch a condition from `fns` or from the exported `and`, `or`, `not` is still an expression without methods. If an existing test cannot pass until those agree with a field's condition, report which test and why; do not change those files to make it pass.
- `COMPARISON_METHODS_META`: which methods exist, their traits and the nodes they build.
- Relation filters, `having`, any operation declaration, `packages/1-framework`, any `contract.d.ts`.
- README, `upgrade-instructions/`, `api-breaks.json`.

## Stop and report, without choosing another design

- A package or an example stops compiling for a reason other than a test's exact-type assertion.
- TypeScript reports "Type instantiation is excessively deep", or a typecheck takes noticeably longer. Report the time of `pnpm --filter @internal/sql-orm-client typecheck` before and after either way.
- Replacing the fifth parameter of `ComparisonMethods` by the contract cannot be done without keeping the condition codec id as well.
- The spec and the code disagree.

## Completed when

- [ ] The type tests and unit tests named under "In" exist and pass. Each nullability test fails when the rule is replaced by a constant; say which test fails for which constant.
- [ ] `grep -n "IsBooleanReturn\|hasTrait(context, codecId, 'boolean')" packages/3-extensions/sql-orm-client/src` shows no branch that gives a predicate result fewer members than a field.
- [ ] `grep -n "ConditionCodecId" packages/3-extensions/sql-orm-client/src/types.ts` shows nothing.
- [ ] The Postgres integration files of the gate pass and send the SQL they sent before.
- [ ] Every gate of the plan (`plan.md`, "Validation gate", with the lines added for dispatch 6 on) passes, or fails in the same way on `7c7a68bd71b12`, shown by running it there. Save each gate's output to a file under `wip/` once and read the file.
- [ ] The report lists every rewritten test, everything that stopped compiling outside tests (expected: nothing), and the changed lines of `git diff --shortstat origin/main -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'`.

## Standing rules

Repository rules as before: tests first, no code comments except doc comments that already exist and are now false, no `any`, no bare `as` in source, no `@ts-expect-error` outside negative type tests, no suppressed lints, `pnpm` only, never the whole integration or e2e suite, never bare `git stash`. Commit with sign-off, source and tests separately from `projects/`. Do not push. Do not edit `spec.md` or `plan.md`.
