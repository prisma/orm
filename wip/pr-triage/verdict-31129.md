# #31129 fix(adapter-libsql): report SQLite's bind parameter limit

Base `v7`, author `yabdelhamed`, opened 2026-11-20, signed off, mergeable.

**What it changes.** `adapter-libsql` has no `getConnectionInfo`, so the query interpreter assumes SQLite's old limit of 999 bind parameters and fails with P2029 on queries it cannot split, although libSQL allows 32766. On connect the factory now reads `MAX_VARIABLE_NUMBER` from `PRAGMA compile_options` and the adapter reports it. If the pragma fails or reports nothing, the limit stays unset and the 999 default applies, as today.

**Safety.** Adapter source, unit tests, one functional test. Nothing addressed to a reviewer.

**Checks.**
1. No issue of its own. It is the libsql half of #30867, merged on 2026-11-19, which fixed the same gap in `adapter-better-sqlite3` and named libsql as having it too.
2. Present: `origin/v7:packages/adapter-libsql/src/libsql.ts` `PrismaLibSqlAdapter` has no `getConnectionInfo`; better-sqlite3 now has one (`origin/v7:packages/adapter-better-sqlite3/src/better-sqlite3.ts`, `readMaxBindValues`).
3. Right layer: yes, the same place as the merged better-sqlite3 fix.
4. Tests: unit tests for both `connect()` and `connectToShadowDb()`, including the fallbacks, and a functional test that fails with P2029 on `js_libsql` without the change per the author. Not executed, needs CI.
6. Same mistake elsewhere: D1, MSSQL, PPG and better-sqlite3 already report a limit. None left.
7. `Number()` here parses a compile option, not user data. Not applicable.

**Review points.** `connect()` now makes a network round trip for a remote libSQL or Turso database, where before it created the client without I/O. If the server is slow or unreachable, `connect()` waits for the pragma to fail. The author could not test against remote Turso. The reviewer should decide whether that is acceptable or whether the read should be lazy.

**Verdict: Approve CI and review.** Small, follows a pattern we merged eleven days earlier. Waiting on us since 2026-11-20.

No reply needed beyond the normal review.
