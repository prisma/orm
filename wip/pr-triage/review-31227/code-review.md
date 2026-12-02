# Code review: prisma/orm#31227

## Summary
Right fix, right shape, error codes correct. One existing functional test will break, and the remote libSQL branch should use #31230's anchored match.

## What looks solid
- Every v7 adapter covered, with a unit test each; D1 and SQL Server keep a foreign-key control test.
- The old better-sqlite3 test that asserted `SQLITE_CONSTRAINT_CHECK` stays generic is replaced, not left contradicting.
- `AGENTS.md` list of kinds updated.

## Findings
- F01 (must fix): `packages/client/tests/functional/issues/12862-errors-are-obfuscated-by-interactive-transactions/tests.ts:46`, `:67`, `:90` (v7, Postgres) expect the thrown error to match `/violates check constraint "post_viewcount_check"/`. Today that passes because the P2039 message embeds the database message. With P2004 the message is "Check constraint failed on the constraint: `post_viewcount_check`", which does not match. Update the three assertions to P2004 and the new message. They then also serve as the missing end-to-end test.
- F02 (should fix): remote libSQL check detection (head `packages/adapter-libsql/src/errors.ts:60`) is `error.message.includes('CHECK constraint failed: ')` on any error with an unmatched code, not anchored and not limited to `SQLITE_CONSTRAINT`. #31230 fixed exactly this weakness for the other headers. Use one mechanism: add `['CHECK constraint failed', 275]` to #31230's table and remove this branch, in whichever PR merges second.
- F03 (nit): SQL Server detection (head `packages/adapter-mssql/src/errors.ts:72`) depends on English message text; a localized server falls back to the old P2003. Acceptable; worth stating in the PR description.
- F04 (nit): D1 takes the name with `stripped.split(': ').at(1)` (head `packages/adapter-d1/src/errors.ts:50`), which truncates an unnamed check whose expression contains `: `; libsql and better-sqlite3 split on the full header instead.
- F05 (nit): the runtime test uses `toThrow` plus a try/catch with assertions inside `catch`; if nothing throws, the second half asserts nothing. Use `expect(() => ...).toThrow(expect.objectContaining({ code: 'P2004', message: ... }))` or similar.

## Deferred (out of scope)
- Release note and error-reference docs update for the P2003/P2039 to P2004 move (docs repo).

## Acceptance-criteria verification
| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 adapters map check errors | PASS | pg, neon, ppg, mariadb (3819, 4025), planetscale, better-sqlite3, libsql (275 and remote), d1, mssql tests assert the whole object with `toEqual`. Without the change each returns the database-specific kind or the foreign-key kind, so each fails. |
| AC2 runtime P2004 | WEAK | Asserts code, message and meta, but inside `catch` (F05). Without the change `getErrorCode` hits `assertNever` and throws a plain Error, so the first `toThrow(UserFacingError)` does fail. |
| AC3 FK stays FK | PASS | D1 and SQL Server foreign-key tests; they pass before and after, as controls. |
| AC4 end to end | FAIL | No functional test asserts P2004, and the one existing functional test for this error (F01) will fail. |
| AC5 nothing else reclassified | PASS by reading | New branches are keyed on codes or headers specific to check constraints, except F02's unanchored match. |

DCO: commits a83c0525b2 and dc6d32aa38 are signed off by the author; fc47a035b1 is our merge. GitHub DCO check passes. CI was still pending at review time.
