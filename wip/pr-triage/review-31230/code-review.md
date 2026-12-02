# Code review: prisma/orm#31230

## Summary
Correct, narrow fix for remote libSQL constraint errors reported as P2039. Mergeable after one should-fix coordinated with #31227.

## What looks solid
- Only engages when `rawCode` is missing and the code starts with `SQLITE_CONSTRAINT` (head `packages/adapter-libsql/src/errors.ts:106`), so local behaviour and non-constraint errors are untouched.
- Header matched at the start after stripping the wrapper (head `errors.ts:97`, `:110`), with a regression test for a column literally named `UNIQUE constraint failed`.
- The regex cannot eat a header: `UNIQUE`, `NOT NULL`, `FOREIGN KEY`, `CHECK` are each followed by a space, not `: `.

## Findings
- F01 (should fix): two mechanisms for one problem once #31227 merges. #31227 recognises remote CHECK failures with an unanchored `error.message.includes('CHECK constraint failed: ')` in the `default` branch (31227 head `errors.ts:60`), the exact weakness CodeRabbit had this PR fix. Whichever PR merges second should add `['CHECK constraint failed', 275]` to `CONSTRAINT_CODES_BY_MESSAGE` and drop the `includes` branch.
- F02 (nit): `['PRIMARY KEY constraint failed', 1555]` (head `errors.ts:92`) can never match SQLite output. Remove it or keep it knowingly.
- F03 (nit): the comment above `constraintCodeFromMessage` restates the code; the repo prefers no comment where the code is clear.

## Deferred (out of scope)
- Remote `no such table` / `no such column` / busy errors still miss their mappings: `startsWith('no such table')` (head `errors.ts:57`) never matches a `SQLITE_ERROR: SQLite error: ...` message. Upstream `LibsqlError` also prefixes local messages with the code, so this branch may not fire locally either. Separate change; it could reuse `REMOTE_ERROR_PREFIX`.

## Acceptance-criteria verification
| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 unique / PK | PASS | Test rows `unique` and `primary key` assert kind, fields and table with `toEqual`. Without the fix `rawCode` is 1 and the result is `kind: 'sqlite'`, so they fail. |
| AC2 not null | PASS | Same pattern. |
| AC3 foreign key | PASS | Same pattern. |
| AC4 header inside a name | PASS | `not null on a column named like another constraint` would map to unique under an `includes` match. |
| AC5 other remote errors | PASS | `SQLITE_ERROR` case asserts `kind: 'sqlite', extendedCode: 1`. Passes with and without the fix, as a control. |
| AC6 local unchanged | PASS | Existing tests with numeric `rawCode` untouched; the new lookup runs only when `rawCode` is undefined. |

DCO: commits 1cf1e2fb8a and 5cbc24e935 are signed off by the author (Raviteja Salva); 3e855ead24 is our merge. GitHub DCO check passes. CI was still pending at review time.
