# Brief: D1 an operation method is typed as returning an expression

## Task

Change the type of an operation called as a method on an ORM field so that it returns an expression: for a predicate operation an expression of the codec the operation declares, for any other operation the exported `CodecField` of the declared return codec, each nullable when the receiver or the declared return type is. After this dispatch the slice spec's section "The type of an operation method" describes the types in the code, such that every call that compiles on the base still compiles except the three kinds the spec lists under "What stops compiling", and no operation's declaration changes. Write the type tests before the type changes.

The shape was approved by the operator: decisions 5, 17 and 18 of `projects/orm-update-expressions/spec.md` (2026-11-26), and the four points under "Open questions" of the slice spec (2026-12-02).

## Scope

**In:**

- `packages/3-extensions/sql-orm-client/src/types.ts`: `QueryOperationMethod`, `FieldOperations`, `CodecOperations`, and the helper types only they use.
- Type tests on a Postgres contract, in the ORM client package or beside the existing ones in `test/integration/test/sql-orm-client/`, wherever a contract with the needed fields and operations already exists.
- The existing assertions that name `ComparisonMethods<...>` or `AnyExpression` as the result of an operation method (`test/integration/test/sql-orm-client/extension-operations.test-d.ts` has four).
- A call site in `packages/`, `examples/` or `test/` that stops compiling for one of the three reasons the spec names. Rewrite it the way the spec says a user would, and list it in the report.

**Out:**

- `createExtensionMethodFactory`, `createScalarFieldAccessor` and every other run-time value: dispatch 2. After this dispatch a result is typed as an expression and is still a node or a comparison-methods object at run time, so do not add a test that runs one as an expression.
- `ComparisonMethodFns`, `ComparisonMethods`, `COMPARISON_METHODS_META` and their factories: another session changes them in another worktree. Do not edit them.
- `OrmOperation`, `OrmFunctionResult`, `OrmLogicalFunction`, `Condition`, `WhereCallbackResult`.
- READMEs, upgrade instructions, `api.txt`, `api-breaks.json`: dispatch 3.
- Any operation declaration in the Postgres target, pgvector or postgis. `packages/1-framework`. Any `contract.d.ts`.

## Completed when

- [ ] Type tests on a Postgres contract show: a predicate operation on a non-null field is exactly `Expression<{ codecId: 'pg/bool@1'; nullable: false }>` and on a nullable field the same with `nullable: true`; a value operation is exactly the `CodecField` of its return codec, with `false` on a non-null field and `true` on a nullable one; an operation called on a result compiles and has the type the same rule gives; a predicate result is accepted by `where`, by the exported `and`, `or` and `not`, and by `fns.and`; `.not()` on a predicate result is a compile error (a negative type test).
- [ ] Replacing the nullability rule by the constant `false`, and then by the constant `true`, each fails at least one test. Say in the report which.
- [ ] The validation gates below pass. No source of `@prisma/orm-better-auth` changed, and no call site was edited to make it compile other than those the Scope allows.

## Standing instruction

Stay focused on the goal; control scope. A trivial fix that obviously serves the goal goes in the same dispatch with a one-line note in your report. Anything that pulls you off the goal halts and is reported, even if it looks useful.

## Rules that apply to every edit

- Work only inside this git worktree (`/Users/sevinf/projects/prisma-next/.claude/worktrees/update-expressions-operation-results`). Do not read, write or execute anything outside it. For scratch files use `wip/` in the worktree, which is gitignored.
- Write no code comments, in source or tests, and no JSDoc on new declarations. If an existing comment becomes false because of your change, correct it with the smallest edit or delete it.
- Never describe code with a metaphor, in commit messages, test names or the report.
- The repository's `CLAUDE.md` applies: no `any`, no bare `as` in production code (`blindCast` / `castAs` from `@internal/utils/casts`), no `@ts-expect-error` outside negative type tests, no suppressed lints, no file extensions in imports, no re-exports outside `exports/`, `pnpm` only, never `npx`, test names without "should".
- Do not edit anything under `projects/`. `reviews/code-review.md` is read-only for you.
- Commit on the current branch in small commits with conventional-commit messages, signed off (`git commit -s`), and name the paths you commit (`git commit -s -m '...' -- <paths>`). Do not push. No `git stash`, no `git reset --hard`, no `git clean`, no `git checkout -- .`, no `git rm -r --force`, no `rm -rf` on the worktree, no `--no-verify`.
- Never run the whole integration or e2e suite. A hook refuses it. Run integration test files by path from inside the package: `cd test/integration && pnpm test <paths>`.
- Other sessions work on slices 2, 5, 6, 7 and 9 of this project in other worktrees. Do not do their work: no change to field comparisons, no update callback, no numeric operations.

## References

- Slice spec: `projects/orm-update-expressions/slices/operation-results/spec.md`. Its edge-case table applies to this dispatch.
- Slice plan: `projects/orm-update-expressions/slices/operation-results/plan.md` § Dispatch 1.
- Project spec: `projects/orm-update-expressions/spec.md`, decisions 5, 17 and 18.
- `packages/3-extensions/sql-orm-client/src/types.ts`: `QueryOperationMethod` and the types around it, `CodecField`, `CodecListField`, `ScalarModelAccessor`.
- `packages/2-sql-family/4-lanes/relational-core/src/functions.ts`: `FunctionCondition`, `BooleanCodecId`, which slice 1 added.
- `drive/calibration/failure-modes.md`: F3 (list the uses of an operation method's result by grep before changing the type), F13 (each nullability test discriminates), F24 (run `pnpm build` before judging a red typecheck in a dependent package), F25 (a red that looks unrelated is run on commit `0deb4904c360a` before it is called pre-existing).

## Notes from the orchestrator's reading

These are observations, not instructions on how to write the types.

- `CodecField` constrains its codec id to a key of the contract's codec types, and a declared return codec is not known to be one.
- The result type refers to itself: `fullTextHeadline` on a text field returns a text field, which has `fullTextHeadline`.
- `fullTextMatches` and `fullTextRank` are declared with two overloads; the method reads the last one today.
- `fullTextRank` and `fullTextHeadline` declare a non-nullable receiver, and the ORM puts the method on nullable fields too, because it drops the first parameter.
- In the integration fixture the type test uses, `Post.embedding` is nullable, so `cosineDistance` on it becomes a nullable result.
- `packages/3-extensions/pgvector/src/core/nearest-collection-method.ts` reads `asc()` and `lt()` from the result of `cosineDistance` through its own interface.
- The ORM's `where` and the exported `and`, `or` and `not` accept an expression of any codec since slice 1, so a value result is accepted there too. The spec accepts this until slice 2.
- Known failures on the base, not to be fixed here: two tests in `test/integration/test/contract-builder.test.ts` fail with `InvariantError: The stack registers no codec with the boolean trait`.

## Validation gates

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

Plus the lint and the tests of every other package you touched, and every test file you added or changed, run by path with its package's own test script. Find out how each package runs its `*.test-d.ts` files and run them that way; a type test that no command runs is not a test. `pnpm fixtures:check` is expected to change nothing.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 120 minutes of wall clock. If you pass it, stop and report where you are.
- **Heartbeat:** append one line to `wip/heartbeats/implementer.txt` at each change of phase (`reading`, `tests`, `types`, `gates`, `done`), with an ISO timestamp.
- **Halt conditions:** TypeScript reports "Type instantiation is excessively deep" or a dependent package's typecheck becomes noticeably slower; a call site stops compiling for a reason other than the three the spec names; a completed-when item cannot be met with the types as the spec states them; `packages/1-framework`, a target or an extension's operation declaration would have to change; a decision of the spec looks wrong. In each case stop, leave the work committed or clearly described, and report. Do not choose a different design.

## Return shape

1. What changed, in a few lines.
2. The final text of `QueryOperationMethod` and of each helper type you added or changed, verbatim.
3. The call sites that stopped compiling, each with file, the reason, and the rewrite. "None" if none.
4. Each gate command with its result. For a failure: the output, and whether it also fails on `0deb4904c360a`.
5. The two mutation checks of the nullability rule and which tests failed.
6. `git log --oneline 0deb4904c360a..HEAD` and `git diff --shortstat 0deb4904c360a -- . ':!projects'`.
7. Anything you saw that the spec does not cover.
