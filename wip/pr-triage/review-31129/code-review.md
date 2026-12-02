# Code review: prisma/orm#31129

## Summary

A small, correct fix that mirrors #30867. It removes the P2029 failure for local libSQL databases. The only open question is whether a remote libSQL server reports a limit it really accepts.

## What looks solid

- Root cause fixed in the owning component (the adapter), not worked around in the interpreter.
- Parsing and validation identical to the merged better-sqlite3 helper (`Number.isSafeInteger(value) && value > 0`), so a missing or odd option falls back to 999.
- Pragma failure is caught and logged at debug level (`libsql.ts:246-256`), so connect never fails because of the new read.
- Unit test checks the limit against the database itself: a query at the limit succeeds, one more fails with `too many SQL variables` (`libsql.test.ts:224-239`). This would catch a wrong number, not just a missing one.
- `connect()` now rejects instead of throwing synchronously if `createClient` throws; a small improvement.

## Findings

### F01 (should fix) Remote limit is unverified and can cause a regression

Location: `packages/adapter-libsql/src/libsql.ts` lines 232-256.

Issue: for remote URLs (`libsql:`, `https:`, `wss:`) and embedded replicas, `PRAGMA compile_options` reports the server's or the local build's compile-time ceiling. If a server enforces a lower runtime limit, or a request-size limit, statements that are split into 999-argument chunks today would be sent whole and fail. CI cannot catch this; it only runs a local file. The PR body says remote was not tested.

Suggestion: either (a) a maintainer runs the unit test's at-limit / limit+1 check once against `libsql-server` (sqld) and against a Turso database, and records the result in the PR; or (b) read the pragma only when `client.protocol === 'file'` (local file and embedded replica) and leave remote on 999 until verified. (b) keeps the fix for the reported case with no remote risk.

### F02 (should fix) Two fallback tests pass without the change

Location: `packages/adapter-libsql/src/libsql.test.ts` lines 241-252.

Issue: `adapter.getConnectionInfo?.().maxBindValues` is `undefined` when `getConnectionInfo` does not exist, so both "leaves maxBindValues unset" tests pass on `v7` unchanged. They cannot fail.

Suggestion: assert the whole result, which fails when the method is missing:
`expect(adapter.getConnectionInfo?.()).toEqual({ maxBindValues: undefined, supportsRelationJoins: false })`.

### F03 (nit) Extra round trip on every remote connect

Location: `libsql.ts` line 234. One extra request per `connect()` for remote clients, and `connect()` now waits on the network. A hung network now hangs connect instead of the first query. Acceptable; worth a line in the PR description.

### F04 (nit) Functional test folder name

Location: `packages/client/tests/functional/libsql-max-bind-values/`. The suite runs on every SQLite adapter except D1. `sqlite-max-bind-values` describes it better.

### F05 (nit) `chunking-query` no longer exercises chunking on `js_libsql`

`chunking-query/_utils.ts` uses 999 / 1009 for SQLite; with a 32766 limit those queries run unchunked. The suite still passes, but chunking is now tested only on other providers. Same as after #30867. Not for this PR.

## Deferred

- Shared `MAX_VARIABLE_NUMBER` parser in `driver-adapter-utils` (refactor across two adapters).
- Updating `chunking-query` to read the adapter's reported limit (F05).

## Already addressed

None (first review).

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 limit > 999 and enforced, both connect paths | **PASS** | `libsql.test.ts:224-239` asserts > 999, a query at the limit resolves, limit+1 rejects. Fails on `v7` (`undefined > 999`). |
| AC2 unset when unavailable | **WEAK** | Code correct (`libsql.ts:246-256`). Tests at 241-252 pass without the change (F02). |
| AC3 `supportsRelationJoins: false` | **PASS** | `libsql.test.ts:254-261`; fails on `v7`. |
| AC4 P2029 repro succeeds on `js_libsql` | **PASS** (by reading) | `functional/libsql-max-bind-values/tests.ts`; same repro as #30867, which showed P2029 before. Not run locally. |
| AC5 no regression for remote / replica | **NOT VERIFIED** | No test or manual evidence (F01). |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 3 | AC1, AC3, AC4 |
| WEAK | 1 | AC2 |
| NOT VERIFIED | 1 | AC5 |

## DCO

11ec0b9: author `joe sakkaan <ysakkaan@hotmail.com>`, `Signed-off-by: joe sakkaan <ysakkaan@hotmail.com>`. Matches. Merge commit 1103af9 signed off by willbot and Will Madden.
