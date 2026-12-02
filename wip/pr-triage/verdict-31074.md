# #31074 fix(adapter-d1): log performIO errors with debug instead of console.error

Base `v7`, author `dzontak`, opened 2026-11-17.

**What it changes.** The D1 Worker and HTTP adapters print every query error with `console.error` before rethrowing it, so expected errors that the app catches (such as P2002) fill production logs. The PR uses the package's `debug` logger instead, as the other adapters do. Two unit tests.

**Safety.** Two one-line source changes and tests. Nothing addressed to a reviewer. The body ends with a claude.ai session link; that is not a finding.

**Checks.**
1. No linked issue. The problem is plain in the code.
2. Present at `origin/v7:packages/adapter-d1/src/d1-worker.ts:225` and `origin/v7:packages/adapter-d1/src/d1-http.ts:54`. Both files already define `debug` (line 24).
3. Right layer: yes.
4. Tests: two unit tests spying on `console.error`. Not executed, needs CI.
6. Same mistake elsewhere: no other `console.error` in any adapter's source on `v7`. The `console.info` calls in D1's `warnOnce` are intended warnings.

**Mechanics.** DCO fails: commit `2dda10ad1` has no `Signed-off-by`. On 2026-11-19 `wmadden-electric` thanked the contributor, said we want the change, and asked only for the sign-off. No reply or push since: 11 days.

**Verdict: Blocked on contributor.** The change is correct and wanted; only the sign-off is missing, and only the contributor can add it. The wait has passed a week, so close warmly and say reopening is welcome. Because the change is two lines and we told them we want it, the team can also make it in its own PR with credit after closing.

**Draft reply:**
> Thanks again for this. We still need a DCO sign-off on the commit before we can merge it (`git commit --amend --signoff`, then force-push), and since we haven't heard back, I'm closing the pull request for now. Please reopen it as soon as you've added the sign-off and we'll merge it.
