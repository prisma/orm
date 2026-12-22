# Brief: D2 an operation method returns an expression at run time

## Carry-over from the review of dispatch 1

Fix these two findings first, in one commit of their own. The full text is in `reviews/code-review.md` § Findings log.

- **D1-1:** delete the sentence "The result is nullable unless both the receiver and the declared return are not." from the doc comment of `QueryOperationMethod` in `types.ts`, and write the directive in `extension-operations.test-d.ts` (the `.not()` test) as a bare `// @ts-expect-error`.
- **D1-2:** the `fns.and` assertion in `extension-operations.test-d.ts` does not depend on the nullability rule, because one operand is a node. Use two predicate results as operands, with a case asserted `nullable: true` (a nullable field) and a case asserted `nullable: false`.

The cast in `model-accessor.test.ts:131` is settled: the slice spec's second kind under "What stops compiling" now names a cast to a node class. This dispatch rewrites that test anyway.

## Task

Make an operation called as a method on an ORM field return an expression at run time, as the slice spec's section "Run time" states, such that the value agrees with the type dispatch 1 gave it, every position that accepts a callback's condition today still accepts a predicate result, and no comparison factory changes. Write the tests before the implementation.

The shape was approved by the operator: decisions 5, 17 and 18 of `projects/orm-update-expressions/spec.md` (2026-11-26), and the four points under "Open questions" of the slice spec (2026-12-02).

## Scope

**In:**

- `packages/3-extensions/sql-orm-client/src/model-accessor.ts`: `createExtensionMethodFactory`, and `createScalarFieldAccessor` as far as building a value result with the same code needs.
- Unit tests of the run-time result in the ORM client package, including the existing test at `test/model-accessor.test.ts:128-133`, which reads a predicate result as a node.
- One Postgres integration file under `test/integration/test/sql-orm-client/`: new tests in the existing `extension-operations.test.ts`, or a new file beside it.
- An existing test in `packages/`, `examples/` or `test/` that reads a predicate result as a node at run time, or a value result as an object without `buildAst`. Rewrite it and list it in the report.

**Out:**

- Every type in `types.ts`. If a type has to change for the run-time value to agree with it, stop and report.
- `COMPARISON_METHODS_META` and its factories, `filters.ts`, `callback-tools.ts`, `predicate-expression.ts`. If one of them does not accept an expression where it must, report the place; do not patch it.
- READMEs, upgrade instructions, `api.txt`, `api-breaks.json`: dispatch 3.
- Any operation declaration. `packages/1-framework`. Any `contract.d.ts`.

## Completed when

- [ ] Unit tests show, for a predicate operation and for a value operation, on a non-null and on a nullable field: `returnType.codecId` is the codec the implementation declared; `returnType.nullable` is `false` only when the field's and the declared one are; `buildAst()` returns the node the implementation built.
- [ ] Unit tests show that a predicate result has no comparison method, no `asc` or `desc`, and no node method such as `not`; that a value result has exactly the comparison methods the traits of its return codec give and the operations registered for its return codec; and that an operation called on a nullable result gives a nullable result.
- [ ] An operation a test registers is built with `buildOperation`, as a real one is (F33).
- [ ] Replacing the run-time nullability by the constant `false`, and then by `true`, each fails at least one unit test. Say in the report which.
- [ ] A Postgres integration test runs a query whose `where` calls an operation on an operation result, and one that passes a predicate result on a nullable field to `fns.and`. Each asserts the whole result with an explicit `select` (`.agents/rules/sql-orm-client-whole-shape-assertions.mdc`). The report quotes the SQL text each sends.
- [ ] The report lists, with file and line, every position in the ORM client that receives the result of a `where`, relation-filter, `having` or `orderBy` callback, or an operand of the exported `and`, `or` and `not` or of `fns.and` and `fns.or`, and says for each how an expression becomes its node there.
- [ ] The validation gates below pass.

## Standing instruction

Stay focused on the goal; control scope. A trivial fix that obviously serves the goal goes in the same dispatch with a one-line note in your report. Anything that pulls you off the goal halts and is reported, even if it looks useful.

## Rules that apply to every edit

The rules of the brief of dispatch 1 apply unchanged: work only inside this worktree; no code comments and no JSDoc on new declarations (a `// @ts-expect-error` directive carries no text after it); no metaphor about code; the repository's `CLAUDE.md`; nothing under `projects/` edited; small signed-off commits that name their paths; no push; no destructive git commands; never the whole integration or e2e suite, integration files by path from inside `test/integration`; no work of slices 2, 5, 6, 7 and 9.

## References

- Slice spec: `projects/orm-update-expressions/slices/operation-results/spec.md`, sections "Run time" and "Pre-investigated edge cases".
- Slice plan: `projects/orm-update-expressions/slices/operation-results/plan.md` § Dispatch 2.
- `packages/3-extensions/sql-orm-client/src/model-accessor.ts`, `src/filters.ts`, `src/callback-tools.ts`.
- `packages/2-sql-family/4-lanes/relational-core/src/expression.ts`: `isExpression`, `ExpressionImpl`, `buildOperation`.
- `drive/calibration/failure-modes.md`: F3, F13, F24, F25 as in dispatch 1; F33 (a registered test operation returns what a real one returns); F49 (no guard for an implementation that returns something other than an expression).

## Notes from the orchestrator's reading

These are observations, not instructions on how to write the code.

- `isExpression` in the relational core tests only for a `buildAst` function.
- A field's accessor is a plain object with `returnType: { codecId, nullable, codec }`, `buildAst`, the comparison methods and the operation methods. The operations of a codec are looked up in a map that is local to `createModelAccessorInScope`.
- Today the comparison methods of a value result bind their parameters with the codec reference `{ codecId: returnCodecId }`.
- `fns.and` and `fns.or` compute their run-time nullability from each operand's `returnType.nullable` since slice 1, so a predicate result's value is read there.
- `cursor()` and `distinctOn()` refuse an order by an operation result by reading the order item's node kind (`order-by-guards.ts`).
- pgvector's `nearest` collection method reads `asc()` and `lt()` from the result of `cosineDistance`.
- The integration fixture has a nullable text field, `UserTag.note`, which dispatch 1's type tests use.
- `pnpm fixtures:check` works since the orchestrator re-ran the install: the `prisma` bin links exist now. `prisma7-adoption#typecheck` still fails on this machine in its engine download, before `tsc` runs.

## Validation gates

```bash
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-orm-client lint
pnpm --filter @internal/sql-orm-client test --coverage
pnpm --filter @internal/extension-pgvector test
pnpm --filter @internal/extension-postgis test
pnpm fixtures:check
cd test/integration && pnpm lint
cd test/integration && pnpm test test/sql-orm-client/extension-operations.test.ts test/sql-orm-client/extension-operations.test-d.ts test/sql-orm-client/weighted-full-text-index-usage.test.ts test/sql-orm-client/model-accessor.pgvector.test.ts
```

Plus every integration and example test file your grep finds that calls an operation as a method on an ORM field and runs the query, run by path from inside its package; the tests of every other package you touched; and every test file you added or changed. Do not run two test suites at the same time: dispatch 1 had two timeouts that way.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 120 minutes of wall clock. If you pass it, stop and report where you are.
- **Heartbeat:** append one line to `wip/heartbeats/implementer.txt` at each change of phase (`reading`, `tests`, `implementation`, `gates`, `done`), with an ISO timestamp.
- **Halt conditions:** a type in `types.ts` would have to change; a position that receives a callback's condition does not accept an expression and the fix is outside `model-accessor.ts`; a test outside the Scope's list fails because of the change; a decision of the spec looks wrong or cannot be implemented as written. In each case stop, leave the work committed or clearly described, and report. Do not choose a different design.

## Return shape

1. What changed, in a few lines.
2. The final text of `createExtensionMethodFactory` and of each function you changed, verbatim.
3. The existing tests you rewrote, each with file, the reason, and the rewrite.
4. The list of positions the sixth "Completed when" item asks for.
5. The SQL text of the two integration queries.
6. Each gate command with its result. For a failure: the output, and whether it also fails on `0deb4904c360a`.
7. The two mutation checks and which tests failed.
8. `git log --oneline 0deb4904c360a..HEAD` and `git diff --shortstat 0deb4904c360a -- . ':!projects'`.
9. Anything you saw that the spec does not cover.
