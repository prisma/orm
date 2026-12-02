# #29979 fix(adapter-pg): serialize queries on single-connection clients

Base `v7`, author `gadcam` (read permission), opened 2026-08-11, last push 2026-10-11. Real commits are signed off, the merge commits are not (DCO skips those).

**What it changes.** `PgQueryable.performIO` in `packages/adapter-pg/src/pg.ts` runs queries one at a time through a small lock. `PrismaPgAdapter` (the pool) opts out so the pool stays parallel. Tests: the transaction connection never sees overlapping queries, the pool stays parallel, a failed query releases the lock, and the interpreter's `join` still loads children in parallel.

**Safety.** Source and unit tests (`node:timers/promises` only). Nothing addressed to a reviewer.

**Checks.**
1. Issue #29407 is open, filed by someone else; #30925 is a later duplicate. `tomlegodais` confirmed it on 7.10.0.
2. Bug present: on `v7` neither `PgQueryable.performIO` (`pg.ts:101`) nor `PgTransaction.performIO` (`pg.ts:147`) serializes. The interpreter's `join` runs children with `Promise.all`, so a read with two or more relations inside `$transaction` sends overlapping `client.query()` calls on one connection. pg 8 warns about this and pg 9 will make it an error.
3. Right layer: yes, and it follows `aqrln`'s (admin) review on #29468: serialize where there is a single connection, not in the interpreter. All three of his comments from 2026-08-13 were answered.
4. Tests: present, described as failing without the fix. Not executed; CI never approved.
5. Same mistake elsewhere: `adapter-neon`'s transaction also runs on one `PoolClient` and probably has the same overlap. Worth checking in review.

**Conflict.** `v7` now conflicts, because #30995 (merged 2026-11-13) turned `performIO` into a protected method that `PgTransaction` overrides to count running statements. The resolution is to keep that override and put the lock in the base method.

**Overlap.** #29468 (April) and #30930 (October) fix the same bug. This PR follows the admin's review and is the one to carry. #30374 (wrong responses after an error in a transaction) might share a cause with overlapping queries, and a commenter there suggested testing with this PR.

**Verdict: Approve CI and review.** It has waited on us since 2026-08-13, and the author has asked for CI approval four times. The conflict comes from our own change, so we resolve it.

**Next step.** Merge `v7` into the branch and resolve the `performIO` conflict (or ask the author to), then approve CI.

**Draft reply:**
> Thank you for your patience. You've asked us four times now, and we're sorry. #30995 changed `performIO` on `v7`, so this branch now conflicts. We'll merge `v7` in and resolve it (your lock goes in the base method, and `PgTransaction`'s override that counts running statements stays), then run CI.
