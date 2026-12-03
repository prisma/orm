# Brief: D1 conditions are typed with the contract's boolean codec

## Task

Make the type of every condition that `fns` returns name the contract's boolean codec and the nullability of its operands, and make every place that accepts such a condition accept it, so that after this dispatch the slice spec's sections "The condition type", "Nullability of each function's result", "Operands of `and` and `or`", "The SQL query builder's callbacks" and "The ORM's `fns`" describe the types in the code. Write the type tests before the type changes.

## Scope

**In:**

- `packages/2-sql-family/4-lanes/relational-core`: `BooleanCodecType<CT, N>`, `BooleanCodecId<CT>`, the signatures in `BuiltinFunctions`.
- `packages/2-sql-family/4-lanes/sql-builder`: `ExpressionBuilder`, `having`, and what must follow in its types and exports.
- `packages/3-extensions/sql-orm-client`: `FunctionCondition<CT, N>`, `WhereCallbackResult<CT>`, `Condition`, `OrmLogicalFunction<CT>`, and the `where` signatures that pass the contract's codec types.
- Type tests against a Postgres, a MySQL and a SQLite contract, in the query builder and in the ORM. Existing contracts to use: the Postgres fixtures of the two packages; `test/integration/test/sql-orm-client/fixtures/boolean-sqlite` for SQLite; `packages/3-targets/mysql/3-live-tests/test/fixtures/mysql` for MySQL, where the package's `typecheck` script compiles test files.
- One SQLite integration test that runs, through the query builder, `where` on a boolean column and `fns.and` with a boolean column as an operand.
- Hand-written codec type maps in existing tests that declare a boolean codec without the `boolean` trait.

**Out:**

- The signatures and the run-time values of `createFunctions` and `createAggregateFunctions`, `BuilderContext`, `callback-tools.ts`: dispatch 2. A condition's run-time `returnType` stays `pg/bool@1` with `nullable: false` after this dispatch.
- `test/integration/test/sql-builder/sqlite-comparison-projections.test.ts`: dispatch 2.
- READMEs, upgrade instructions, `api.txt`, `api-breaks.json`: dispatch 3.
- Field comparisons, operations called on a field, relation conditions and the bodies of the exported `and`, `or`, `not` in the ORM client: other slices.
- `packages/1-framework`, any target or adapter source, any `contract.d.ts`.

## Completed when

- [ ] On each of the three contracts, in the query builder and in the ORM, type tests show: `where` accepts a boolean column and rejects a non-boolean column; `fns.and` accepts a boolean column; each row of the spec's nullability table has a case typed `nullable: false` and a case typed `nullable: true`. Replacing a computed nullability with `boolean` fails at least one test.
- [ ] The new SQLite integration test passes.
- [ ] The validation gates below pass, with no change to the source of `@prisma/orm-better-auth` and no existing call site in `examples/`, `test/` or `packages/` edited to make it compile, other than the hand-written codec type maps named above. If such an edit seems needed, stop and report it.

## Standing instruction

Stay focused on the goal; control scope. A trivial fix that obviously serves the goal goes in the same dispatch with a one-line note in your report. Anything that pulls you off the goal halts and is reported, even if it looks useful.

## Rules that apply to every edit

- Work only inside this git worktree (`/Users/sevinf/projects/prisma-next/.claude/worktrees/update-expressions-fns-conditions`). Do not read, write or execute anything outside it. Use the scratchpad only if you must, and prefer `wip/` in the worktree, which is gitignored.
- Write no code comments, in source or tests, and no JSDoc on new declarations. If an existing comment becomes false because of your change, correct it with the smallest edit or delete it.
- Never describe code with a metaphor, in commit messages, test names or the report.
- The repository's `CLAUDE.md` applies: no `any`, no bare `as` in production code (`blindCast` / `castAs` from `@internal/utils/casts`), no `@ts-expect-error` outside negative type tests, no suppressed lints, no file extensions in imports, no re-exports outside `exports/`, `pnpm` only, never `npx`, test names without "should".
- Do not edit `projects/orm-update-expressions/spec.md`, `plan.md`, the slice `spec.md` or the slice `plan.md`. `reviews/code-review.md` is read-only for you.
- Commit your work on the current branch in small commits with conventional-commit messages, signed off (`git commit -s`; the DCO check requires it). Do not push. No `git stash`, no `git reset --hard`, no `git clean`, no `git checkout -- .`, no `--no-verify`.
- Two other sessions work on slices `update-all-callback` and `numeric-fns` in other worktrees. Do not do their work: no update callback, no numeric operations.

## References

- Slice spec: `projects/orm-update-expressions/slices/fns-conditions/spec.md`. The edge-case table applies to this dispatch.
- Slice plan: `projects/orm-update-expressions/slices/fns-conditions/plan.md` § Dispatch 1.
- Project spec: `projects/orm-update-expressions/spec.md`, decisions 15, 16 and 17.
- `packages/2-sql-family/4-lanes/relational-core/src/functions.ts` and `src/expression.ts` (`CodecIdsWithTrait`, `ComparisonOperand`, `CodecExpression`).
- `packages/3-extensions/sql-orm-client/src/types.ts` (`FunctionCondition`, `OrmLogicalFunction`, `OrmFunctionsOf`).
- `drive/calibration/failure-modes.md`: F3 (list the uses of each changed type by grep before changing it), F13 (each nullability test discriminates), F24 (run `pnpm build` before judging a red typecheck in a dependent package), F25 (a red that looks unrelated is run on commit `98075ccaf94ba` before it is called pre-existing).

## Notes from the orchestrator's reading

These are observations, not instructions on how to write the types.

- A single type parameter `N` shared by both operands of a comparison infers `boolean` when one operand is nullable and the other is not, so the result can be computed as "`true` is assignable to `N`".
- `eq` and `ne` take `null` today through `| null` on each operand, and a raw operand typed `T | null` compiles. The literal-`null` case, which is never nullable, has to be told apart from that.
- `fns.and(x, null)` and `fns.in(f.id, [1, null])` compile today and must keep compiling, typed nullable.
- With codec types that carry no `traits`, `BooleanCodecId` is `never`. The run-time implementation in `functions.ts` is checked with `satisfies BuiltinFunctions<CodecTypes>` against such a map.
- `packages/9-public/@prisma/orm-better-auth/src/orm.ts` derives its own `Condition` from `Parameters<typeof and>[number]`.

## Validation gates

```bash
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-relational-core lint && pnpm --filter @internal/sql-relational-core test --coverage
pnpm --filter @internal/sql-builder lint && pnpm --filter @internal/sql-builder test --coverage
pnpm --filter @internal/sql-orm-client lint && pnpm --filter @internal/sql-orm-client test --coverage
pnpm --filter @internal/mysql-live-tests typecheck && pnpm --filter @internal/mysql-live-tests lint
```

Plus the lint of every other package you touched, and the integration test files you added or changed, run by path with the integration package's own test script (read `test/integration/package.json` for the invocation; a filter after `--` at the workspace root is dropped).

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 120 minutes of wall clock. If you pass it, stop and report where you are.
- **Heartbeat:** append one line to `wip/heartbeats/implementer.txt` at each change of phase (`reading`, `tests`, `types`, `gates`, `done`), with an ISO timestamp.
- **Halt conditions:** a row of the nullability table cannot be typed while every call that compiles on the base still compiles; a dependent package stops compiling and the fix is not in this dispatch's scope; `packages/1-framework` or a target package would have to change; a decision of the spec looks wrong or cannot be implemented as written. In each case stop, leave the work committed or clearly described, and report. Do not choose a different design.

## Return shape

1. What changed, by package, in a few lines each.
2. The final signatures of the types named in the Task, verbatim.
3. Each gate command with its result. For a failure: the output, and whether it also fails on `98075ccaf94ba`.
4. Anything you decided that the spec did not state.
5. Anything you stopped on or want the orchestrator to decide.
6. `git log --oneline 98075ccaf94ba..HEAD` and `git diff --shortstat 98075ccaf94ba..HEAD -- . ':(exclude)projects'`.
