# 31159 — fix(adapter-pg): round-trip PostgreSQL BC dates (v7, mxschmitt)

**What it changes.** In `@prisma/adapter-pg`, a `date` value read as `0001-01-02 BC` is turned into the ISO year `0000-01-02`, and a JavaScript `Date` before year 1 is written back as `... BC`. Two unit tests cover 1 BC and 2 BC.

**Safety.** Only `packages/adapter-pg/src/conversion.ts` and its unit test. Nothing CI runs beyond the test. Clean.

**Checks.**
1. Issue #31158 is open, filed by the same author, and matches. It has a full reproduction.
2. The bug is in v7: `normalize_date` returns the string unchanged (`origin/v7:packages/adapter-pg/src/conversion.ts:301`), and `formatDate` pads a year of 0 or below into an invalid string (`:490-492`, `String(-1).padStart(4,'0')` is `00-1`).
3. Right layer for `date` columns.
4. The new test would fail without the change (the read returns the `BC` string; the write returns `0000-01-02` for 1 BC). Not executed; needs CI.
6. Partial. The same mistake is left in: `normalize_timestamp` and `normalize_timestamptz` (`conversion.ts:310-316`) and `formatDateTime` (`:471-488`), so BC values in `timestamp`/`timestamptz` columns, which is what a plain `DateTime` field uses, still fail both ways. `@prisma/adapter-neon` has the same code (`adapter-neon/src/conversion.ts:288` and `:462-479`), and `@prisma/adapter-ppg` reads dates unchanged (`adapter-ppg/src/conversion.ts:394`) and writes `toISOString()` (`:72-74`). MySQL, MariaDB and SQL Server cannot store years before 1, so they do not apply.
7. Year arithmetic on a small integer only. No exactness issue.

**Mechanical.** DCO fails: the one commit has no `Signed-off-by:`. CI never approved. No team comment yet.

**Overlap.** #30412 fixes years above 9999 in adapter-pg timestamps in the same file. Both should end up with one year-formatting rule for dates and timestamps.

**Verdict: Blocked on contributor** (DCO and the missing timestamp and Neon/PPG cases), but nobody has told them yet, so the next move is ours.

**Draft reply.**

> Thanks for this, and for the clear reproduction in #31158. Two things before we can merge. First, the repository needs a DCO sign-off on every commit: `git commit --amend --signoff` and force-push. Second, the same year handling is missing for `timestamp` and `timestamptz` in this file (`normalize_timestamp`, `normalize_timestamptz` and `formatDateTime`), which is what a plain `DateTime` field uses, and in `@prisma/adapter-neon`, which has the same conversion code, and `@prisma/adapter-ppg`. Could you cover those in this pull request too? #30412 touches the same year formatting for years above 9999, so a shared helper would suit both.
