# #29544 fix(query-engine): deduplicate IN clause values in relational queries (#29478)

Base `v7`, author `wahajahmed010`, opened 2026-05-10. Commits by the author and `tensordreams`, none signed off.

**What it changes.** In `pairFragmentsWithParams` (`packages/client-engine-runtime/src/interpreter/render-query.ts`), removes repeated values from a `parameterTuple` before placeholders are rendered and before chunking. Two unit tests.

**Safety.** Source and a unit test. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29478 is open, filed by someone else (`barbeque-squared`). #31122 (filed 2026-11-19) reports the same thing.
2. Bug present: `render-query.ts:222-231` on `v7` passes the tuple through unchanged.
3. Right layer: yes. In the query compiler `parameterTuple` only renders `IN` / `NOT IN` lists, where repeats never change the result.
4. Test: two unit tests, passed in CI in July. Not shown to fail without the fix.
5. Exactness: `Set` compares `bigint` by value and leaves `Date` and `Decimal` objects distinct, so no value is merged wrongly.

**Overlap.** #31160 (`utsxvrai`, 2026-11-21) makes the same change in the same function, is signed off, and adds a test that `parameterTupleList` (the `INSERT ... VALUES` rows) is left alone. This PR is older, but it is not signed off, and its author has not replied in 11 days. The same DCO problem as #29539 applies: `tensordreams`' commit `67073a6ec` would need our own sign-off.

**Verdict: Close in favour of #31160.** Waiting on the contributor since 2026-11-19.

**Draft reply:**
> Thank you for this, and for being first to find it. We haven't heard back about the sign-off, and #31160 makes the same change with sign-off already in place, so we're going ahead with that one and closing this. You found this bug first, and we'll say so when #31160 merges. If you'd like to pick this back up, reopening is welcome.
