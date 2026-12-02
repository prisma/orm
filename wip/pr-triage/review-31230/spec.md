# Review spec: prisma/orm#31230 (inferred)

> Constructed by the reviewing agent. No in-repo spec exists. Sources: PR #31230 title and body, its two contributor commits, the CodeRabbit thread on `packages/adapter-libsql/src/errors.ts`, upstream `@libsql/client` source (`packages/libsql-client/src/hrana.ts` `mapHranaError`, `packages/libsql-core/src/api.ts` `LibsqlError`). Review range: `origin/v7...refs/review/pr-31230` (head 3e855ead24, a clean merge of v7).

## Intent
On remote libSQL connections (Turso / sqld over HTTP or WebSocket), unique, primary-key, not-null and foreign-key violations should map to P2002, P2011 and P2003, as they do on local connections, instead of falling back to P2039.

## Functional requirements
- FR1: When an error has no numeric `rawCode` and its code is `SQLITE_CONSTRAINT*`, recover the extended code from SQLite's message header.
- FR2: Match the header at the start of SQLite's message, after the remote wrapper, so table or column names cannot cause a wrong match.
- FR3: Errors with a numeric `rawCode` behave exactly as before.
- FR4: Other remote errors keep the generic `sqlite` kind.

## Non-goals
Check constraints (handled in #31227); remote mapping of `no such table` / `no such column` / busy errors.

## Acceptance criteria
- AC1: Remote unique and primary-key violations map to `UniqueConstraintViolation` with fields and table.
- AC2: Remote not-null maps to `NullConstraintViolation`.
- AC3: Remote foreign-key maps to `ForeignKeyConstraintViolation`.
- AC4: A NOT NULL message whose column name contains another header still maps to not-null.
- AC5: A remote non-constraint error keeps `kind: 'sqlite'`.
- AC6: Local errors (numeric `rawCode`) are unchanged.
