# #30975 fix(sql-builder): preserve projected column output types

Base `main`, author `wh1teee`, opened 2026-11-08, last push 2026-11-08, signed off. Conflicts with `main`. CI never approved.

**What it changes.** SQL builder result types keep each column's generated output type through aliases, joins, derived and lateral queries and `RETURNING`, instead of re-resolving the projected name against the base table. Also removes a `NonNullable` on required JSON outputs and types raw descriptors from their full `CodecRef`.

**Safety.** Type-level source and one type test file. Nothing addressed to a reviewer.

**Checks.**
1. No issue. The PR shows the cases in its type test.
2. Not re-verified on `main`; `main` has since changed the same types (`packages/2-sql-family/4-lanes/sql-builder/src/scope.ts` now carries a type-only `input`).
3. Right layer.
4. Type tests. Not executed, needs CI.

**Review history.** `wmadden-electric` wrote on 2026-11-18 that we want this, that #30973 goes in first, and asked the author to merge `main`, put the output type next to the new `input`, and move the JSON `NonNullable` change into its own test or pull request. #30973 merged the same day. The author has not replied or pushed since: 12 days.

**Verdict: Blocked on contributor.** Waiting on them since 2026-11-18, past the week the triage guide allows. Next: close warmly, say what was outstanding, and open an issue so the wanted fix is not lost.

**Draft reply:**
> Hi, checking in on this. We still want it, and #30973 has merged. What's left is the request from 18 November: merge `main`, put the output type next to the `input` that scope fields now carry, and move the JSON `NonNullable` change to its own test or pull request. I'm closing this for now so it doesn't sit stale, and I've opened an issue for the fix. Please reopen it, or open a new one, whenever you have time; we'd be glad to review it.
