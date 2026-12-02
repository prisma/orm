# #31177 fix(sql-orm-client): distinctOn reads run includes once per kept row

Author: Inf1mum. Base: `main`. Opened 2026-11-22, last push 2026-11-23. No reply from the team yet.

## What it changes

For a `distinctOn()` read with includes and no `limit`, the ORM now does the `DISTINCT ON` in a derived table aliased back to the root alias and attaches the include subqueries outside it, so they run once per kept row instead of once per candidate row. The same is done one level down, for an include that itself uses `distinctOn` with nested includes. Reads without includes, or with `limit`, compile as before.

## Evidence

- **Issue real, open, matching.** #31172, opened by `wmadden-electric` (team) 2026-11-22, open. It shows the plan (300 posts of 500 comments: the author subquery runs 150,000 times to return 300 rows) and proposes this shape.
- **Bug in current source.** `packages/3-extensions/sql-orm-client/src/query-plan-select.ts` on `main`: `buildSelectAst` puts the include projection into the same `SELECT … DISTINCT ON` (around line 1647-1665), and `buildIncludeChildRowsSelect` does the same for children (around line 657-665).
- **Right layer.** Yes, the select planner.
- **Tests.** Two new tests in `query-plan-select.test.ts` that the author says fail on `main`, plus many shape assertions. The change is about 250 lines of planner code with several re-binding cases (polymorphism joins moved inside the derived table, forced join columns, hidden order columns). Correctness rests on CI and on the integration suite (`include-distinct-on.test.ts`), which runs only in the merge queue. Not executed.
- **Step 6.** The author covered the root and the child level, and says aggregates, scalar reducers and `combine()` carry no include subqueries. The one-query-per-relation path (#31058) loads includes separately, so it is not affected.
- **Direction.** Aligned: a performance fix the team filed and described, and still one statement per query (ADR 003).
- **Safety.** Planner code and unit tests.

## Verdict: Approve CI and review

Wanted, well tested, and following the issue's design. The risk is in the planner rewrite, so it needs a careful code review and the integration suite.

## Draft reply

Thank you for this, and for following the shape in the issue so closely. We will approve CI now and review the planner changes in detail; given how many columns the derived table has to re-bind, we will also run the integration suite on it before merging.
