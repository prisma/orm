# Brief: D5 a field comparison as an update value is tested

## Task

Add tests that show a field comparison used as the value of a boolean field in the callback of `updateAll`, such that the type rule of decision 16 of the project spec (`popular: p.views.gt(100)` fits a boolean column that is not nullable; a nullable comparison there is a compile error) and the stored value are both shown. The operator decided on 2026-12-03 that this slice tests it. No source change is expected.

## Scope

**In:**

- Type tests, next to main's existing type tests of the `updateAll` callback: a comparison typed not nullable is accepted by a boolean field that is not nullable; a nullable comparison (a nullable field, or a nullable operand) is rejected there; if a fixture has a nullable boolean field, a nullable comparison is accepted by it. One case for `and` or `not` of comparisons as the value.
- Integration tests, next to main's existing integration tests of `updateAll` with an expression value, on each target whose tests of that kind run locally: the update runs and the rows read back hold the comparison's value, asserted as a whole result shape with an explicit `select`. Include rows on both sides of the comparison.
- One sentence in the README of the ORM client, in main's section on updating with expressions, that a field comparison is a value for a boolean field. Run the fact check of the `doc-review` skill on it.

**Out:**

- A relation condition as an update value (`hasPosts: u.posts.some()`): slice 8. An operation result as an update value: slice 3.
- Any source change. If a test fails because of source, stop and report; do not fix it.
- The upgrade instructions: nothing stops compiling.
- MySQL tests that need a running server this machine does not have: say so in the report; a type test on the MySQL contract is enough there.

## Completed when

- [ ] The type tests fail when the comparison's nullability is replaced by a constant (state how you checked).
- [ ] Each integration test asserts rows that differ by the comparison's value, and passes.
- [ ] The gates below pass.

## Rules

As in the brief of dispatch 1 (no code comments, no metaphors, `git commit -s`, pnpm only, no edits to the project or slice spec, plan or code-review, temporary files under `wip/`, no rebase, no push). Tests concise: the slice is at 806 hand-written lines against `origin/main` and must stay under 1,000.

## Validation gates

```bash
pnpm build
pnpm typecheck
pnpm --filter @internal/sql-orm-client lint && pnpm --filter @internal/sql-orm-client test --coverage
pnpm lint:docs && pnpm lint:doc-links
```

Plus the lint of every package touched, and the changed integration test files run by path with the integration package's own script. Do not run the whole integration suite.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 60 minutes of wall clock.
- **Heartbeat:** as before, with `d5` in each line.
- **Halt conditions:** a test of this brief fails because of source (a compile error where the spec says it compiles, a wrong stored value, a database error on a target); the hand-written diff of this dispatch passes 80 lines. Stop and report. Do not choose a different design.

## Return shape

1. The tests added, by file, with the statement each shows.
2. Per target: whether the integration test ran, and the SQL sent if the test output shows it.
3. Each gate with its result.
4. Anything you stopped on.
5. `git log --oneline origin/main..HEAD | head -5` and `git diff --shortstat origin/main..HEAD -- . ':(exclude)projects' ':(exclude)**/api.txt' ':(exclude)**/api-breaks.json'`.
