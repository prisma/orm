# Brief: D1 a comparison on a field returns a typed condition

## Task

Make every comparison method on a field of the ORM's model accessor (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `in`, `notIn`, `isNull`, `isNotNull`) return a typed condition, in the types and at run time, such that the value a callback holds agrees with its type and every existing query compiles to the same syntax tree. After this dispatch the slice spec's sections "What a field comparison returns", "The type of the comparison methods" and "What does not change" describe the code. Write the tests before the implementation.

## Scope

**In:**

- `packages/3-extensions/sql-orm-client`: the comparison method types (`ComparisonMethodFns`, `ComparisonMethods`) and their uses in `ModelAccessor`, `CodecField` and `CodecListField`; the scalar field accessor in `model-accessor.ts`; the shorthand relation filter in `model-accessor.ts`, which calls a field's `eq` and `isNull` and needs their nodes.
- Unit tests of the run-time `returnType` for each row of the spec's nullability table.
- Type tests: each row of the table once, on one contract, with a case on both sides of each rule; the codec id of a field comparison on a Postgres, a MySQL and a SQLite contract. Existing places: `test/integration/test/sql-orm-client/conditions.test-d.ts` (Postgres), `test/integration/test/sql-orm-client/boolean-sqlite.test-d.ts` (SQLite), `packages/3-targets/mysql/3-live-tests/test/mysql/conditions.test-d.ts` (MySQL).
- The existing tests, in any package, that compare the result of a field comparison with a node or call a node method on it. They compare the result's `buildAst()`.

**Out:**

- `Condition`, `WhereCallbackResult`, the callback positions that return them, and `and`, `or`, `not` in `filters.ts`: dispatch 2. After this dispatch `and(p.id.eq(1))` still returns `AndExpr`, and `where` accepts a typed comparison because it accepts an expression of any codec.
- `QueryOperationMethod` in `types.ts` and `createExtensionMethodFactory` in `model-accessor.ts`. Another session changes them for slice 3. Do not edit either. A comparison on the result of an operation keeps returning a node.
- The `having` builder (`HavingComparisonMethods`, `createHavingComparisonMethods`): its comparisons keep returning nodes.
- A relation's `some`, `every`, `none` and `count`: they keep returning what they return.
- READMEs, upgrade instructions, `api.txt`, `api-breaks.json`: dispatch 3.
- `packages/1-framework`, `relational-core`, `sql-builder`, any target or adapter source, any `contract.d.ts`.
- The two tests in `test/integration/test/contract-builder.test.ts` that fail with `InvariantError: The stack registers no codec with the boolean trait`. They fail on the base, and another session fixes them.

## Completed when

- [ ] Unit tests show, for each row of the nullability table, a comparison whose `returnType.nullable` is `false` and one whose is `true`, and that `returnType.codecId` is the context's boolean codec id. Type tests show the same rows once, and the codec id on each of the three contracts. Replacing a computed nullability with a constant fails at least one type test and one unit test.
- [ ] `ComparisonMethods` used without the two new type parameters has the signatures it has on the base, and `git diff 0deb4904c360a -- packages/3-extensions/sql-orm-client/src` shows no change inside `QueryOperationMethod`, `createExtensionMethodFactory` or `grouped-collection.ts`.
- [ ] The validation gates below pass. No source file of `@prisma/orm-better-auth` or `examples/` is edited, and no existing call is edited to make it compile other than tests that read a comparison as a node. If another edit seems needed, stop and report it.

## Standing instruction

Stay focused on the goal; control scope. A trivial fix that obviously serves the goal goes in the same dispatch with a one-line note in your report. Anything that pulls you off the goal halts and is reported, even if it looks useful.

## Rules that apply to every edit

- Work only inside this git worktree (`/Users/sevinf/projects/prisma-next/.claude/worktrees/update-expressions-field-conditions`). Do not read, write or execute anything outside it. Put temporary files in `wip/` in the worktree, which is gitignored.
- Write no code comments, in source or tests, and no JSDoc on new declarations. If an existing comment becomes false because of your change, correct it with the smallest edit or delete it.
- Never describe code with a metaphor, in commit messages, test names or the report.
- The repository's `CLAUDE.md` applies: no `any`, no bare `as` in production code (`blindCast` / `castAs` from `@internal/utils/casts`), no `@ts-expect-error` outside negative type tests, no suppressed lints, no file extensions in imports, no re-exports outside `exports/`, `pnpm` only, never `npx`, test names without "should".
- Do not edit `projects/orm-update-expressions/spec.md`, `plan.md`, the slice `spec.md`, the slice `plan.md` or the slice `code-review.md`.
- Commit your work on the current branch in small commits with conventional-commit messages, signed off (`git commit -s`; the DCO check requires it). Do not push. No `git stash`, no `git reset --hard`, no `git clean`, no `git checkout -- .`, no `--no-verify`, no rebase.
- The slice must stay under 1,000 hand-written changed lines for three dispatches, and this dispatch carries the largest part. Keep tests concise: one case per rule and side, shared helpers for the rewritten assertions, no test for an input the public API cannot produce.
- Other sessions work on slices 3, 5, 6, 7 and 9 in other worktrees. Do not do their work: no operation results, no update callback, no numeric operations, no relation conditions.

## References

- Slice spec: `projects/orm-update-expressions/slices/field-conditions/spec.md`. The edge-case table applies to this dispatch.
- Slice plan: `projects/orm-update-expressions/slices/field-conditions/plan.md` § Dispatch 1.
- Project spec: `projects/orm-update-expressions/spec.md`, decisions 16 and 17.
- Slice 1's spec, for the condition type this builds on: `projects/orm-update-expressions/slices/fns-conditions/spec.md`.
- `packages/2-sql-family/4-lanes/relational-core/src/functions.ts`: `FunctionCondition`, `BooleanCodecId`, `booleanCodecIdOf`, and how the built-in functions compute a condition's nullability at run time. `src/expression-impl.ts`: `ExpressionImpl`.
- `packages/3-extensions/sql-orm-client/src/types.ts`: `ComparisonMethodFns`, `ComparisonMethods`, `COMPARISON_METHODS_META`, `NullableColumnOperand`, `HasComparisonMethods`, `CodecField`, `CodecListField`, `ScalarModelAccessor`. `src/model-accessor.ts`: `createScalarFieldAccessor`, `toRelationWhereExpr`.
- `drive/calibration/failure-modes.md`: F3 (list by grep, before changing anything, the tests that read a comparison as a node), F13 (each nullability test discriminates), F24 (run `pnpm build` before judging a red typecheck in a dependent package), F25 (a red that looks unrelated is run on commit `0deb4904c360a` before it is called pre-existing), F33 (a test context gets a boolean codec of the shape a real stack registers; no fallback id in source), F49 (no guard or test for an input the public API cannot produce).

## Notes from the orchestrator's reading

These are observations, not instructions on how to write the code.

- `COMPARISON_METHODS_META` is read in two places: `createScalarFieldAccessor`, and `createExtensionMethodFactory`, which must keep getting node-returning methods without being edited.
- `ComparisonMethods<T, Traits>` is used with two type arguments in `QueryOperationMethod` and with three in `HavingComparisonMethods`. Both must keep meaning "returns a node".
- `NullableColumnOperand` requires an operand to have `isNull` through `Pick<ComparisonMethodFns<never>, 'isNull'>`. A field whose `isNull` returns a typed condition must still be accepted as the operand of `gt`, `lt`, `gte` and `lte`.
- A field's `T` includes `null` when the field is nullable, but a codec's input type may include `null` by itself, so the field's nullability is better passed than derived from `T`.
- A prepared parameter is an expression with a `returnType`; a nullable one as the operand of `eq` compiles to `IS NOT DISTINCT FROM`. The spec's disposition: typed and built nullable, no special case.
- A node passed as the operand of a comparison was bound as a parameter value on the base, because it has no `buildAst`. A typed comparison passed as an operand now contributes its syntax tree. That follows from the change and needs no code.
- In code generic over the contract, the boolean codec id is a deferred type. `examples/prisma-8-demo/test/fixtures/declaration-library.ts` and `test/fragments.types.test-d.ts` are such code and must compile unchanged.

## Validation gates

```bash
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-orm-client lint && pnpm --filter @internal/sql-orm-client test --coverage
pnpm --filter @internal/mysql-live-tests typecheck && pnpm --filter @internal/mysql-live-tests lint
```

Plus the lint and the tests of every other package you touched, and the integration test files under `test/integration/test/sql-orm-client/` that you changed or that exercise field comparisons in a way your change could affect, run by path with the integration package's own test script (read `test/integration/package.json` for the invocation; a filter after `--` at the workspace root is dropped).

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 120 minutes of wall clock. If you pass it, stop and report where you are.
- **Heartbeat:** append one line to `wip/heartbeats/implementer.txt` at each change of phase (`reading`, `tests`, `types`, `runtime`, `rewrites`, `gates`, `done`), with an ISO timestamp.
- **Halt conditions:** a row of the nullability table cannot be typed while every call that compiles on the base still compiles; the change cannot be made without editing `QueryOperationMethod`, `createExtensionMethodFactory` or the `having` builder; a dependent package stops compiling and the fix is not a test that reads a comparison as a node; the syntax tree or SQL of an existing query would change; the hand-written diff of this dispatch passes 550 lines; a decision of the spec looks wrong or cannot be implemented as written. In each case stop, leave the work committed or clearly described, and report. Do not choose a different design.

## Return shape

1. What changed, by file, in a few lines each.
2. The final signatures of `ComparisonMethodFns` and `ComparisonMethods`, verbatim, and how the scalar field accessor builds a condition.
3. Each gate command with its result. For a failure: the output, and whether it also fails on `0deb4904c360a`.
4. Anything you decided that the spec did not state.
5. Anything you stopped on or want the orchestrator to decide.
6. `git log --oneline 0deb4904c360a..HEAD`, and `git diff --shortstat 0deb4904c360a..HEAD -- . ':(exclude)projects' ':(exclude)**/api.txt' ':(exclude)**/api-breaks.json'`, split into source, new tests and rewritten tests as well as you can.
