# #29349 fix(client-engine-runtime): populate standard meta fields in rethrowAsUserFacing (v7, Yashsingh045)

**What it changes.** When a driver adapter reports a constraint violation, the error's `meta` now carries `target` for P2002 and `constraint` for P2003, P2011 and the restrict violation, as the Rust engines did. It also makes `adapter-neon` report a unique violation by its constraint name, as `adapter-pg` and `adapter-ppg` already do, and updates four snapshots for that.

**Safety (step 0).** Source, unit tests, snapshots and one new functional test suite. Nothing else CI runs. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. Issue #29344 ("Mysql p2002 does not provide meta.target") is open, labelled `bug/2-confirmed`, and filed by someone else.
2. Bug in current source: `packages/client-engine-runtime/src/user-facing-error.ts:29-41` on `v7` builds `meta` with only `driverAdapterError` and `table`; nothing sets `target`.
3. Right layer: yes. Every adapter already maps the constraint into `err.cause.constraint`; only the runtime drops it. The value follows the engines' untagged form: a list of fields, or an index name as a string (what MySQL users got in Prisma 6).
4. Test: unit tests in `user-facing-error.test.ts` and the functional suite `issues/29344-adapter-constraint-meta` fail without the change. CI ran fully green on 2026-07-27 after `tensordreams` fixed the expectations.

**Step 6.** `adapter-neon` was the one PostgreSQL adapter still parsing field names for 23505 while `adapter-pg` (#29587) and `adapter-ppg` use `error.constraint`; this PR aligns it. #29484 fixes the input for P2011 in the same three adapters and depends on this PR for the `meta` field. The raw-query path (`rethrowAsUserFacingRawError`) is a different error code and is untouched, correctly.

**Concerns to settle in review.**
- The `meta` key names must match what Prisma 6 users read. P2002 `target` is right. For P2003 the PR uses `constraint`; earlier Prisma versions exposed `field_name`. `tensordreams` chose `constraint` to match the engines' current error type, and a Prisma engineer questioned `field_name` in March. Check against prisma-engines' `ForeignKeyViolation` before merging. I could not read that source here.
- `v7` has since added `table: error.table` to `adapter-neon`'s 23505 branch; the merge must keep it.

**Mechanics.** Conflicts with `v7`. No commit signed off. Five non-merge commits are by `tensordreams` and need his own sign-off.

**Wait.** On 2026-11-19 our team account asked for DCO sign-off. No reply. The contributor has not been active on this PR since 2026-03-24, did not answer a CLA request on 2026-07-21, and shows no public GitHub activity. The wait is theirs.

**Verdict: Blocked on contributor** — DCO sign-off. If there is no answer after one reminder, close it with thanks; the bug is confirmed and open, so the team should then fix it in its own pull request.

**Draft reply**

> Hi @Yashsingh045, a gentle reminder: this fix is ready apart from the DCO sign-off (`git rebase --signoff origin/v7`, then force-push). If we do not hear from you in the next week we will close this with thanks and fix #29344 ourselves, crediting your work. You are welcome to reopen at any time.
