# #30875 test(client): cover atomic MySQL upserts and fallbacks

Base `v7`, author `pjeweb`, draft, opened 2026-10-26, signed off.

**What it changes.** Only tests: a MySQL functional suite for a native, atomic `upsert` (`INSERT ... ON DUPLICATE KEY UPDATE`) and the cases where it must fall back. The implementation is in a separate draft, prisma/prisma-engines#5872, which nobody has reviewed. The engine-version bump is not included.

**Safety.** Three new test files. They log queries and run upserts; nothing else. Nothing addressed to a reviewer.

**Checks.** This is a feature, not a fix: MySQL upsert has never been native (issue #16876, open since 2022, many comments). The concurrent-first-insert `P2002` is how emulated upsert has always behaved.

**Direction.** Prisma 7 takes community features that fit its design, and a maintainer decides ([versioning](../../docs/oss/versioning.md#supported-versions), ADR 295 as amended 2026-10-23). Postgres and SQLite already get native upsert under conditions, so this completes a symmetry. But the real change, and its maintenance, is in the query compiler in prisma-engines, which needs its own review and an engine release on the Prisma 7 line.

**Verdict: Blocked on us, needs Will.** Two decisions: whether Prisma 7 takes a new MySQL upsert strategy in the compiler at all, and who reviews prisma-engines#5872. Until then this PR cannot leave draft. If the answer is no, say it would be welcome against `main` for Prisma 8 instead.

**Draft reply (if no):**
> Thank you for the thorough work here and on prisma-engines#5872. Prisma 7 is in maintenance, and a new upsert strategy in the query compiler is more than we can take on that line, so we're closing this one. Native upserts are very welcome for Prisma 8 on `main`; if you'd like to pursue it there, please open an issue first so we can agree on the approach.
