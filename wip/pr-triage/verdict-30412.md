# #30412 fix(adapter-pg): prepend + to expanded years in timestamps to prevent invalid date

Base `v7` (moved from `7.9.x` at our request), author `AbhilashG12`, opened 2026-09-25, last push 2026-11-21, signed off.

**What it changes.** In `packages/adapter-pg/src/conversion.ts`, `normalize_timestamp` and `normalize_timestamptz` rewrite a year of five or more digits as a signed six-digit year (`10000-01-01` becomes `+010000-01-01`), which `new Date()` can parse. Unit tests.

**Safety.** Source and unit tests. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30151 is open, filed by someone else (`ChamPro`).
2. Bug present: `conversion.ts:310-316` on `v7` passes the year through unchanged, and JavaScript gives `Invalid Date` for an unsigned year above 9999.
3. Right layer: yes, the adapter's text-to-ISO conversion.
4. Tests: present and they assert that `new Date()` parses the result. Not executed; CI never approved.
5. Same mistake elsewhere, not yet fixed: `normalize_date` (`conversion.ts:301`, returns the date unchanged), and the same normalizers in `adapter-neon/src/conversion.ts:288-305` and `adapter-ppg/src/conversion.ts:394-415`. On 2026-11-19 `wmadden-electric` listed these and said we would do them.

**Other points.** JavaScript dates end at year 275760, and PostgreSQL timestamps go to 294276. Years between the two stay invalid; worth one test that shows what happens. #31159 (2026-11-20) changes the same functions for BC dates. Land one, then rebase the other, or combine them.

**Verdict: Blocked on us.** The author did what we asked on 2026-11-21. We said we would add `normalize_date`, neon and ppg.

**Next step.** Push the `normalize_date`, neon and ppg changes with tests to the branch, then approve CI.
