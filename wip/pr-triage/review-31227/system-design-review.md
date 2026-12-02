# System-design review: prisma/orm#31227

Range `origin/v7...refs/review/pr-31227`. 22 files: `driver-adapter-utils` types, `client-engine-runtime` user-facing errors, nine adapters, `AGENTS.md`.

## Problem and fit
The bug is real on v7. No adapter maps a check violation, so it reaches `rethrowAsUserFacing` as a database-specific kind and becomes P2039 (v7 `packages/client-engine-runtime/src/user-facing-error.ts:67`). D1 classified `CHECK constraint failed` as a foreign key violation (v7 `packages/adapter-d1/src/errors.ts:44`), and SQL Server's 547 always did (v7 `packages/adapter-mssql/src/errors.ts:69`). Issue #31215 asks for P2004.

The change follows the repo's documented three-step recipe for a new error (`AGENTS.md`: add the kind, map it in adapters, map it in `getErrorCode` and `renderErrorMessage`). The kind sits beside `UniqueConstraintViolation` and `NullConstraintViolation`, uses the same `{ index }` constraint shape, and the message follows their template. Both runtime switches end in `assertNever`, so the compiler forces both to handle the new kind. All nine v7 adapters are covered; there is no other `convertDriverError` in v7.

## Error codes checked
- Postgres 23514 `check_violation`; name from the error's `constraint` field (pg, neon) or `details.constraint` (ppg, as its existing cases do). 23514 is also raised for partition-constraint and domain-check failures; both are check-style, so P2004 is a reasonable home.
- MySQL 3819 `ER_CHECK_CONSTRAINT_VIOLATED` ("Check constraint 'x' is violated."). MariaDB 4025 `ER_CONSTRAINT_FAILED` ("CONSTRAINT `x` failed for ..."). Both correct.
- SQLite 275 = 19 | (1 << 8) = `SQLITE_CONSTRAINT_CHECK`. Correct.
- SQL Server 547 covers CHECK, FOREIGN KEY and REFERENCE conflicts; telling them apart by message text is the only option the error gives.

## Concerns
- P2004 wording. Documented as "A constraint failed on the database: {database_error}". The new message is "Check constraint failed on the constraint: `x`". v7 messages already diverge from the old Rust templates (P2003), so this is consistent with v7, but the docs page should be checked.
- User-visible reclassification: D1 and SQL Server check failures move P2003 to P2004; everywhere else P2039 to P2004. This is the fix, but it needs a release-note line, since code that catches P2003 or P2039 for these cases changes behaviour.
- The P2004 message drops the database's own text (e.g. Postgres's relation name). The original stays in `meta.driverAdapterError`. Same trade-off as other mapped kinds.
- Overlap with #31230: two different mechanisms for "remote libSQL has no rawCode". See code review.
- `SchemaEngineWasm` deserialises adapter errors in Rust, which may not know the new kind; v7 exports it but no v7 CLI path calls it, so no exposure found.
