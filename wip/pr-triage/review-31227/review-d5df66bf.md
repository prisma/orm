# Review of prisma/orm#31227 at d5df66bf (base v7)

Scope: the whole diff `origin/v7...d5df66bf`, with extra care on our commits 8b843ccd29 (libSQL table entry, 12862 test) and d5df66bf (D1 name, runtime test). Read only; nothing was run.

## Verdict

No must-fix or should-fix findings. Every finding from the earlier review is resolved. Three nits remain; none needs a change in this pull request.

## Earlier findings

- 12862 functional test: now expects P2004 and `Check constraint failed on the constraint: \`post_viewcount_check\``. The constraint is created unquoted, so Postgres folds it to that lower-case name. The matrix is Postgres only, and pg, Neon and PPG all read the name from the error's `constraint` field. Without the change the error is P2039, so the test fails.
- libSQL remote detection: the unanchored `includes` branch is gone; `['CHECK constraint failed', 275]` is in the anchored table, which only runs for `SQLITE_CONSTRAINT*` codes. Local (rawCode 275) and remote (no rawCode, code `SQLITE_CONSTRAINT`) both reach `case 275` and both take the name by splitting the full message on `CHECK constraint failed: `, so they give the same name for the same violation.
- D1 name: split on the full header; the colon test fails against the old `split(': ')`.
- Runtime test: `toThrow(expect.objectContaining(...))` is supported by the installed vitest 4.1.12 and matches the sibling test above it. Without the new case, `getErrorCode` hits `assertNever` and throws a plain Error, so the test fails.

## Would the tests fail without the change

Yes for every new positive test: pg, Neon, PPG (23514 falls to `postgres`), MariaDB 3819 and 4025 (fall to `mysql`), PlanetScale 3819, SQL Server CHECK (was foreign key), better-sqlite3, D1 (was foreign key), libSQL local and remote (fall to `sqlite`). The D1 and SQL Server foreign-key tests and the libSQL non-constraint test pass either way; they guard against matching too much, which is their purpose.

## Other v7 code and tests

- No other test in v7 expects P2003 or P2039 for a check violation. Searched for `check constraint`, `violates check`, `23514`, `3819`, `4025`, `CONSTRAINT_CHECK` and P2039 across `packages/`.
- `getErrorCode` and `renderErrorMessage` are the only switches over error kinds outside the adapters; both have the new case.

## Findings

- N1 (nit): `packages/adapter-pg/src/errors.ts:150` (same in Neon and PPG). Postgres also raises 23514 for a partition constraint: `new row for relation "t_p1" violates partition constraint`, with no constraint name. That used to be P2039 with the Postgres message; it is now P2004 `Check constraint failed on the (not available)`, and the partition wording is only in `meta.driverAdapterError.originalMessage`. Rare for Prisma users and arguably the right code; no change needed.
- N2 (nit, not verified against a live D1): `packages/adapter-d1/src/errors.ts:50`. Reports from production D1 show messages with a trailing result code, such as `D1_ERROR: UNIQUE constraint failed: users.email: SQLITE_CONSTRAINT`. If a check violation comes back as `CHECK constraint failed: t_sum_check: SQLITE_CONSTRAINT`, it is still classified as P2004, but the reported name is `t_sum_check: SQLITE_CONSTRAINT`. The UNIQUE and NOT NULL parsing beside it has the same problem already, so this belongs in a separate fix for all D1 headers, not here.
- N3 (nit): `packages/adapter-mariadb/src/errors.ts:47`. The MariaDB adapter also serves MySQL servers, where 4025 means `ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE`. That error only comes from DDL, which Prisma Client model queries never send, and raw query errors go to P2010 regardless. No reachable misclassification.

## Checked, no finding

- MySQL 3819 and MariaDB 4025 message formats match the parsing (`'name'` and `` `name` ``).
- PlanetScale: the parsed message ends before ` (errno 3819)`, so the first quoted token is the constraint name.
- SQL Server: `' CHECK constraint '` does not occur in FOREIGN KEY or REFERENCE 547 messages; the English-only detection is known and accepted.
- better-sqlite3: the unhandled-code test now uses `SQLITE_CONSTRAINT_DATATYPE`, which is still unhandled.
- Adding a member to the public `MappedError` union follows how earlier kinds were added.
