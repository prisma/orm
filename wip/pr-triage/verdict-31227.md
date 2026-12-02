# 31227 — fix(adapters, client-engine-runtime): map check constraint violations to P2004 (v7, ravitejas-tech)

**What it changes.** Adds a `CheckConstraintViolation` error kind to `MappedError`, maps each adapter's check-constraint error to it (Postgres `23514`; MySQL `3819`; MariaDB `4025`; SQLite `SQLITE_CONSTRAINT_CHECK`/275; D1 and SQL Server by message), and turns it into `P2004`. Before, check violations came back as the generic `P2039`, and on D1 and SQL Server as a foreign key violation (`P2003`).

**Safety.** Adapter `errors.ts` files, unit tests, and one line in `AGENTS.md` that adds the new kind to the list of error kinds. I read the `AGENTS.md` change: it is a plain doc update, not text aimed at a reviewer. Clean.

**Checks.**
1. #31215 is open, filed by someone else, and matches. It points to the documented `P2004`.
2. Bug is in v7: no adapter maps a check violation; `origin/v7:packages/adapter-d1/src/errors.ts` maps `CHECK constraint failed` to a foreign key violation; adapter-mssql maps all of error 547 to a foreign key violation.
3. Right layers: adapter mapping plus `getErrorCode`/`renderErrorMessage` in `user-facing-error.ts`.
4. Unit tests for every adapter would fail without the change. Not executed; needs CI.
6. Covers every v7 adapter (pg, neon, ppg, mariadb, planetscale, mssql, better-sqlite3, libsql, d1).
7. Not applicable.

**Review notes.** The SQL Server split matches the English message only (`' CHECK constraint '`); other server languages still get `P2003`. The message text "Check constraint failed on the constraint: ..." is not the documented P2004 template ("A constraint failed on the database: ..."); pick one. Adding a member to the public `MappedError` union is additive for third-party adapters. On D1 and SQL Server a check violation moves from `P2003` to `P2004`: that code was wrong, so it is a fix, and the release note should say so.

**Mechanical.** DCO passes. CI never approved. Opened without prior discussion beyond the issue, which is fine.

**Overlap.** #31230, same author, also maps remote libSQL constraint errors by message. This pull request's second commit adds a remote-check case to libsql's default branch; #31230 adds a message-to-code table. After both land, the check case belongs in that table. Possibly #29484 (adapter `errors.ts`, P2011 meta) for merge conflicts.

**Verdict: Approve CI and review.** Waiting on us since 2026-11-27.
