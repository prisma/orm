# 31230 — fix(adapter-libsql): map constraint violations from remote connections (v7, ravitejas-tech)

**What it changes.** Remote libSQL (Turso over HTTP or WebSockets) reports constraint errors with only `SQLITE_CONSTRAINT` and no numeric `rawCode`, so the adapter fell back to code 1 and Prisma reported `P2039` instead of `P2002`, `P2011` and `P2003`. When `rawCode` is missing, the extended code is now recovered from the start of SQLite's message.

**Safety.** `errors.ts` and its unit test. Clean.

**Checks.**
1. No linked issue. Process gap only.
2. Bug is in v7 by reading: `origin/v7:packages/adapter-libsql/src/errors.ts:20`, `error.rawCode ?? error.cause?.['rawCode'] ?? 1`. Whether `@libsql/client` really omits `rawCode` on remote errors I could not confirm by reading; the contributor captured the errors from a local `sqld` and used them in the tests.
3. Right layer.
4. Tests would fail without the change. Not executed; needs CI.
6. D1 already maps by message; better-sqlite3 gets extended code names from its driver. Only libsql needed it.
7. Not applicable.

The message match is anchored at the start after the known prefixes, and a test covers a column named like another constraint. Careful work.

**Mechanical.** DCO passes. CI never approved.

**Overlap.** #31227 (same author) handles remote check violations with its own `includes` branch in the same file. Whichever lands second should move the check case into this pull request's `CONSTRAINT_CODES_BY_MESSAGE` table (code 275), so remote errors go through one path.

**Verdict: Approve CI and review.** Waiting on us since 2026-11-27.
