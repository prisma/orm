# #30911 fix(adapter-better-sqlite3): release transaction mutex when BEGIN throws (#30881)

Base `v7`, author `praveen-kumary`, opened 2026-10-30, last push 2026-11-06, signed off.

**What it changes.** Moves `acquire()` above the `try` in `startTransaction` and calls `release()` in the `catch`, so a failed `BEGIN` no longer leaves the lock held forever. Adds one unit test.

**Safety.** Adapter source and one test file. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30881 is open, filed by `richardgotthard` (not the author). Matches.
2. Bug present at `origin/v7:packages/adapter-better-sqlite3/src/better-sqlite3.ts` `startTransaction`: `release` is acquired inside the `try` and the `catch` only calls `onError`.
3. Right layer: yes.
4. Test: one unit test. Not executed, needs CI.
6. Same mistake elsewhere: libsql releases on failure already (`origin/v7:packages/adapter-libsql/src/libsql.ts:183-185`).

**Other points.** Conflicts with `v7`: `better-sqlite3.test.ts` now exists on `v7` (added by #30867/#30913), and this PR adds a file with the same name.

**Overlap.** #30701 contains this exact fix plus the larger fix for base queries running inside another caller's transaction (#30623). #29955 also fixes the leak.

**Verdict: Close, superseded by #30701.** Same fix, no extra coverage. Close when #30701 merges, crediting the contributor. If #30701 is not taken, this is the minimal fallback for #30881.

**Draft reply (after #30701 merges):**
> Thank you for this fix and the test. #30701 makes the same change to `startTransaction`, as part of a broader fix to how the adapter's lock is shared with base queries, and it has now merged, so #30881 is fixed. I'm closing this one as covered by it. Thanks for your help.
