# Brief: D6 changes the operator asked for in the walkthrough

## Task

Make the four changes the operator asked for while walking through pull request 31353, such that the branch has them with their tests, records and documents consistent, and every gate passes. Tests before implementation where behaviour changes.

## The four changes

1. **Names and comments.** In `packages/3-extensions/sql-orm-client/src/types.ts`, rename `NodeMethodFns` to `UntypedComparisonMethodFns` and `ConditionMethodFns` to `TypedComparisonMethodFns`, at every use. Rename nothing else. Put one comment beside each of the two types; the operator asked for these comments explicitly, so the rule against comments does not apply to them. Text:
   - `UntypedComparisonMethodFns`: `/** The comparison methods that return a syntax-tree node, which has no codec and no nullability and is accepted only as a filter. The result of an operation on a field and the comparisons of `having` use these. */`
   - `TypedComparisonMethodFns`: `/** The comparison methods that return an expression of the contract's boolean codec, nullable when the field or an operand is. A field of the model accessor uses these, so its comparison is accepted as a filter and wherever an expression of that codec is. */`
   Correct a statement in them only if the code shows it false, and say so in the report.

2. **The boolean codec id is kept per execution context.** `conditionMethod` in `model-accessor.ts` calls `booleanCodecIdOf(context)` on every comparison call, and that function searches the stack's codec descriptors each time. Make `booleanCodecIdOf` in `packages/2-sql-family/4-lanes/relational-core/src/functions.ts` keep the id it found for a context (the repository's practice is a `WeakMap` keyed by the context, as `tablesByContext` in `collection-methods.ts`). A context with no boolean codec keeps failing with the invariant error on every call; the failure is not kept. Test first: two calls with one context read the descriptors once, and two contexts get their own ids.

3. **`in` and `notIn` at run time have the field's nullability.** In `model-accessor.ts`, `membershipNullable` no longer reads the list: no `Array.isArray`, no look at the elements. The operator's rule: the runtime does not handle what the types do not allow. The types are not changed. No test for a `null` element is added. The existing unit tests of `in` and `notIn`, including the prepared list parameter, keep passing.

4. **`@prisma/orm-better-auth` and the third signature.** In `packages/9-public/@prisma/orm-better-auth/src/orm.ts`, replace `export type Condition = Parameters<typeof and>[number];` with the ORM client's exported `Condition` over a generic contract (`Condition<Contract<SqlStorage>>`), imported through published paths only. The operator waived, for this declaration, the rule that better-auth compiles without a change to its source. Then delete the third declared signature of `and` and of `or` in `filters.ts` (`(...exprs: AnyCondition[]): AndExpr | TypedOperand` and its `OrExpr` twin as a declared overload; the implementation signature stays). Search the whole repository, examples and docs included, for other uses of `Parameters<typeof and>` or `Parameters<typeof or>`.

## What follows from them

- `pnpm api:update`: the two renamed private types and the removed signatures change `api.txt`.
- Upgrade instructions, both files kept byte-identical: one sentence in `and-or-not-return-conditions` that `Parameters<typeof and>[number]` is `unknown` now and `Condition<Contract>` is written instead. Fact-check it with the `doc-review` skill.
- README of the ORM client: change a sentence only if one of the four changes makes it false; say which.
- `api-breaks.json`: do not edit. If the fingerprints no longer match after `pnpm api:update`, say so; the pull request's `API compatibility` job will name the new ones.

## Scope out

Anything of slices 3, 8, 12 or 13. `QueryOperationMethod`, `createExtensionMethodFactory`, the `having` builder. The typing of the keys of `conditionNullability` (raised in the walkthrough, not requested). The project and slice spec, plan and code-review.

## Completed when

- [ ] The four changes are made, each in its own commit, signed off.
- [ ] Every gate passes, or a failure is shown to fail on `origin/main` as well.
- [ ] `git status` is clean and nothing is pushed.

## Rules

As in the brief of dispatch 1, with the one exception on comments named above. No rebase, no fetch, no push, no `git stash`, no `--no-verify`.

## Validation gates

```bash
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-relational-core lint && pnpm --filter @internal/sql-relational-core test
pnpm --filter @internal/sql-orm-client lint && pnpm --filter @internal/sql-orm-client test --coverage
pnpm --filter @internal/mysql-live-tests typecheck && pnpm --filter @internal/mysql-live-tests lint
pnpm --filter prisma-8-demo test test/declaration-emit.test.ts
pnpm api:update && pnpm api:check && pnpm api:break-reasons
pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD
pnpm lint:docs && pnpm lint:doc-links
```

Plus the lint, typecheck and tests of `@prisma/orm-better-auth` with its own scripts, the cast ratchet (`pnpm lint:ratchets`), and with the integration package's own script and by path: `test/sql-orm-client`, `test/sql-builder`. Do not run the whole integration suite or `pnpm api:compat`.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 90 minutes of wall clock.
- **Heartbeat:** as before, with `d6` in each line.
- **Halt conditions:** better-auth cannot reach `Contract` or `SqlStorage` through published paths, or stops compiling elsewhere after the change; a call that compiles on the current head stops compiling, other than a read of `Parameters<typeof and>`; the hand-written diff of this dispatch passes 70 lines (the slice is at 880 against `origin/main` and must stay under 1,000); a change cannot be made as written. Stop and report. Do not choose a different design.

## Return shape

1. Each change: files, and what was done, in a few lines.
2. The final declared signatures of `and`, `or` and `not`, and of `booleanCodecIdOf`, verbatim.
3. Each gate with its result.
4. Whether `api.txt` changed lines that an existing `api-breaks.json` record's fingerprint covers.
5. Anything you stopped on or decided that the brief did not state.
6. `git log --oneline 82444a7d4d669..HEAD` and `git diff --shortstat origin/main...HEAD -- . ':(exclude)projects' ':(exclude)**/api.txt' ':(exclude)**/api-breaks.json'`.
