# System-design review: prisma/orm#31230

Range `origin/v7...refs/review/pr-31230`. Files: `packages/adapter-libsql/src/errors.ts`, `packages/adapter-libsql/src/errors.test.ts`.

## Problem and fit
The bug is real on v7. `mapDriverError` derives the extended code only from `error.rawCode ?? error.cause?.rawCode ?? 1` (v7 `packages/adapter-libsql/src/errors.ts:20`). Upstream `@libsql/client` builds remote errors as `new LibsqlError(e.message, code, undefined, undefined, e)` (`hrana.ts` `mapHranaError`, with the comment "Parse extendedCode once the SQL over HTTP protocol supports it"), so `rawCode` is always undefined remotely and every constraint error became `kind: 'sqlite'`, which `rethrowAsUserFacing` turns into P2039 (v7 `packages/client-engine-runtime/src/user-facing-error.ts:67`).

The fix stays inside the adapter that owns the driver's error shape, and feeds the recovered code into the existing switch instead of adding a second mapping path. That is the right place and shape: no new error kind, no change to `driver-adapter-utils` or the runtime. The approach (recover the code from the message) is the same one `adapter-d1` already uses because D1 also gives only a message.

## Naming
`constraintCodeFromMessage`, `CONSTRAINT_CODES_BY_MESSAGE`, `REMOTE_ERROR_PREFIX` say what they do. No new vocabulary.

## Concerns
- The `PRIMARY KEY constraint failed` entry (head `errors.ts:92`) is a header SQLite does not emit: SQLite reports primary-key violations as `UNIQUE constraint failed` with extended code 1555. The entry is dead but harmless, since 1555 and 2067 share a case. It is copied from `adapter-d1`.
- Overlap with #31227: that PR adds a separate, unanchored `message.includes('CHECK constraint failed: ')` branch for the same remote situation. The two mechanisms should be one; see the code review.

## Tests
Unit tests at the adapter level are the right level: the property is "this driver error shape maps to this kind". The fixtures use the double-prefixed message the PR body says was captured from a live sqld; that matches upstream's `LibsqlError` prefixing `code: ` onto the hrana message.
