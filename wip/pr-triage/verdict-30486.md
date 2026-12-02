# #30486 fix(sql-orm-client): select-only to-one include refinements stay non-null

Base `main`, author `bellstrand`, opened 2026-09-28, rebuilt on `main` and pushed 2026-11-22, signed off. Mergeable. CI never approved.

**What it changes.** A refined to-one include (`include('reviewer', (r) => r.select('id'))`) is typed `| null` again only when the refinement can drop the row: `where`, `variant`, or a new `Paged` marker set by `limit`, `offset` and `cursor`. A select-only or order-only refinement follows the relation's own nullability, as it did up to rc.9.

**Safety.** Type-level source, type tests, one reference doc, an empty upgrade-instructions declaration. Nothing addressed to a reviewer.

**Checks.**
1. No issue; refs #30231, which introduced the regression. The author reports 486 false type errors pinning them to rc.9.
2. Present on `main`: the refined include is always nullable for to-one (`packages/3-extensions/sql-orm-client/src/collection-internal-types.ts`, `RefinedIncludeRelationValue`).
3. Right layer: the type that decides nullability.
4. Type tests for select-only, order-only and paged refinements, including through a fragment. Not executed, needs CI.
6. Covers the fragment path too. The author documents one known gap (a conditional `cond ? r.where(...) : r` stays non-null).

**Direction.** `wmadden-electric` asked for exactly this on 2026-11-18 (same approach, a `Paged` marker beside `Filtered` and `Ordered`, ADR 265 untouched, rule in `docs/reference/model-and-result-types.md`). The contributor did all of it.

**Review notes.** `FragmentFacts.hasPaging` is an optional key; check it against the repository's rule on required keys typed `| undefined`. One new `blindCast` in `cursor()`.

**Overlap.** #31162 also edits `sql-orm-client/src/collection-types.ts` (include chain type performance); expect a small conflict with whichever lands second.

**Verdict: Approve CI and review.** Waiting on us since 2026-11-22. An agent can take it through review and merge.

**Draft reply:**
> Thank you for rebuilding this exactly as we asked. I'm approving CI now and will review it in the next few days.
