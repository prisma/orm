# Code review: prisma/orm#30947

Range `origin/v7...e978724c1c`. Line numbers are at the PR head unless marked v7. Reviewed by reading only; nothing was run.

## Summary

A small, correct fix for a real bug: after a client-side error inside a transaction, `PgTransaction` now releases its pooled client with that error so pg-pool destroys it. The merge with `v7` is resolved correctly and the tests hold with the query lock.

## What looks solid

- The rule is general and uses the adapter's existing server-error classifier (`errors.ts:209-218`), so constraint violations, serialization failures and server-side `statement_timeout` keep the connection.
- Only `client.query` failures pass through `onError` (`pg.ts:145-165`); `TransactionAlreadyClosed` from `assertOpen` (`pg.ts:199-211`) and `startTransaction`'s own failure path (`pg.ts:343-347`, already `release(error)`) are unaffected.
- The merge (`e978724c1c`) keeps `v7`'s `closed` flag, `runningStatements`, `assertOpen` and the `sendQuery` override intact, adds `#releaseError`, and changes only the no-statement-running branch to `release(this.#releaseError)` (`pg.ts:228-232`). The statement-still-running branch still wins, which is right: both destroy the connection.
- Query lock: the new tests await each statement before the next, so the lock (`pg.ts:126-139`) never holds two at once; each rejection reaches `onError` exactly as before. The existing `v7` test "keeps serializing after a failed query" (`pg.test.ts:362-394`) throws a plain `Error('boom')` but asserts nothing about `release`, so it is unaffected.
- DCO: contributor commit `50a55dbc80` has `Signed-off-by: Georgii Goncharov`, matching its author; the merge has both sign-offs. DCO check passes.

## Findings

### F01 (should fix): `adapter-neon` keeps the same bug

Location: `packages/adapter-neon/src/neon.ts` (v7), `close()` lines 173-186.
Issue: `NeonTransaction.close()` calls `this.client.release()` with no error in the same situation. Neon's pool is pg-pool, so the same fix applies. The author flagged this and left it out.
Suggestion: apply the same `onError` override and `release(this.#releaseError)` in `adapter-neon`, in this PR or a follow-up filed now.

### F02 (should fix): tests assert the call, not the outcome

Location: `packages/adapter-pg/src/__tests__/pg.test.ts` lines 168-303.
Issue: the six tests use a hand-made mock connection and check `release.mock.calls[0][0]`. They prove the argument, not that the pool destroys the client. `v7` already has a real-pool harness in the `PgTransaction` describe (`pg.test.ts:397-440`) that records `release` events and asserts `pool.totalCount`.
Suggestion: add one case to that harness: a statement rejects with `new Error('Query read timeout')`, then `rollback()`; assert `releases` is `[that error]` and `pool.totalCount` is 0. Add the mirror for a `DatabaseError` with `totalCount` 1.

### F03 (nit): missing `override` on `onError`

Location: `packages/adapter-pg/src/pg.ts` line 248.
Issue: the neighbouring overrides from `v7` (`performIO`, `sendQuery`) use `override`; `onError` does not. `noImplicitOverride` is off, so it compiles.
Suggestion: `protected override onError(error: unknown): never`.

### F04 (nit): some harmless client-side errors also drop the connection

Location: `packages/adapter-pg/src/pg.ts` lines 248-253.
Issue: errors raised by pg on the client without harming the socket also count: a custom type parser throwing while parsing rows, a throwing `statementNameGenerator` (called inside the `try`, line 147), pg's "Prepared statements must be unique". The connection is then destroyed though healthy. Cost is one reconnect after a rare error. Accept; erring towards safety is right here.

## Deferred (out of scope)

- Whether pg's `query_timeout` should be paired with a server-side `statement_timeout` in docs. Documentation, not this fix.

## Already addressed

None (first review round).

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: non-server error releases with that error on commit and rollback | **WEAK** | Code: `pg.ts:248-253` records it, `pg.ts:231` passes it. Test `pg.test.ts:168-194` (it.each commit/rollback) asserts `calls[0][0]` is the error. Fails without the change (release called with no argument). Proves the call, not pool destruction (F02). |
| AC2: server error releases with no error | **PASS** | `DatabaseError` with `code` 23505 and severity ERROR; `isDriverError` true; test `pg.test.ts:196-224` asserts `calls[0][0]` undefined. Passes with or without the change (guard). |
| AC3: no error releases with no error | **PASS** | `pg.test.ts:226-246`. Guard test. |
| AC4: only the first non-server error kept | **PASS** | `pg.ts:249` checks `=== undefined`; test `pg.test.ts:248-277` asserts the first error. Fails without the change. |
| AC5: non-`Error` rejection wrapped | **PASS** | `pg.ts:250`; test `pg.test.ts:279-303` asserts an `Error` with message `connection lost`. Fails without the change. |
| AC6: v7 close-once and still-running behaviour unchanged | **PASS** | `pg.ts:219-234` unchanged apart from line 231; v7 tests `pg.test.ts:441-530` untouched and do not trigger a non-server error before release. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC2, AC3, AC4, AC5, AC6 |
| WEAK | 1 | AC1 |
