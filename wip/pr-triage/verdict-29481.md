# #29481 fix(adapter-pg): correctly handle TIMESTAMPTZ reads and writes on non-UTC servers (v7, matingathani)

**What it changes.** Two changes in `packages/adapter-pg/src/conversion.ts`. Reads: `normalize_timestamptz` converts the server's offset to UTC instead of relabelling it `+00:00`. Writes: `formatDateTime` appends `+00:00` so PostgreSQL reads the value as UTC, not in the session time zone.

**Safety (step 0).** Adapter source, unit tests and a functional suite that runs `SET LOCAL timezone` inside a transaction. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. Issues #26786 (reads) and #28629 (writes) are open and filed by other people.
2. Bug in current source: on `v7`, `normalize_timestamptz` is still the one-line `.replace(/[+-]\d{2}(:\d{2})?$/, '+00:00')` and `formatDateTime` ends at the milliseconds with no offset.
3. Right layer: yes. Appending `+00:00` is harmless for `timestamp without time zone`, which PostgreSQL documents as ignoring an offset.
4. Tests: unit tests and the functional suite `issues/26786-pg-timestamptz-non-utc` fail without the change. But CI is red (2026-07-27): `DA Unit Tests` fails on the LMT case below, and 44 other jobs failed, mostly shard 2 of every adapter. Those logs have expired (HTTP 410), so I cannot say whether that was this change; it needs a fresh run.

**Defect.** For historical offsets with seconds (`+05:53:20`) the code drops the seconds, so the result is 20 seconds off and the PR's own test fails. `UgaTheDev` (read access, not a maintainer) reproduced it and posted a small correct fix on 2026-08-25. Nobody from the team has answered.

**Step 6.** `adapter-neon` has the same two bugs; the PR skips `js_neon` in its functional test and says a separate PR will fix it, but no such PR is open. `@db.Timetz` has the same shape (`formatTime`, `normalize_timez`) and is untouched. #30412 (expanded years) and #31159 (BC dates) edit the same two functions and must be merged in a planned order.

**Needs a decision before merge.** The two bugs cancel out on a single non-UTC server, so Prisma 7 has been storing the wrong instant while reading it back as the right one. After this fix those existing rows read back shifted by the server's offset, while rows written by Prisma 6 start reading correctly. The fix is right, but users on non-UTC servers will see their existing Prisma 7 data change on upgrade. How we ship that (release-note warning, a migration note, or an opt-in) is a product decision. #29482 raises the same question for MariaDB.

**Mechanics.** Conflicts with `v7`. No commit signed off (the one merge by `aqrln` is exempt).

**Wait.** On 2026-11-19 our team account asked for DCO sign-off; no reply. The contributor is active elsewhere.

**Verdict: Blocked on contributor** (DCO), and on us for the shipping decision. After sign-off, the team still has to fix the LMT case, add `adapter-neon`, and rerun CI.

**Draft reply**

> Hi @matingathani, a gentle reminder on the DCO sign-off (`git rebase --signoff origin/v7`, then force-push). Once that is in, we will bring the branch up to date, fold in the seconds-offset fix suggested above so the LMT test passes, and look at `adapter-neon`. Thank you for tracking down both halves of this.
