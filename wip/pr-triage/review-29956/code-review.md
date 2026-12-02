# Code review: prisma/orm#29956

Range: `origin/v7...c369464344`. Reviewed by reading only; the contributor's code and tests were not run. CI on the pull request was in progress at review time (11 of 246 checks complete).

## Summary

The runtime fix is correct and small: a structural check replaces `instanceof pg.Pool`, so a pool from a `pg` fork or a second copy of `pg` is used instead of silently discarded. One change goes further than the bug needs and narrows a public return type on a stable line.

## What looks solid

- The check covers every member the adapter calls on the pool: `query` (`pg.ts:106`, `:301`), `connect` (`:262`), `end` (`:358`, `:364`), `on` (`:353`), `removeListener` (`:361`), and `options` (`:336`).
- Requiring `options` to be an object rejects a `PoolConfig` whose `options` is the Postgres command-line string. Real `PoolConfig` keys never include `query`, `connect`, `end`, `on` or `removeListener` as functions, so false positives are not realistic.
- A `pg.Client` has no `options` property (`pg/lib/client.js`), so it still goes down the config branch, as before.
- The real `pg.Pool` path stays covered by the existing test "should add and remove error event listener when using an external Pool" in `pg.test.ts`.
- DCO: every contributor commit carries a sign-off matching its author. CLA is signed. All review threads are resolved.

## Findings

### F01 (should fix): `underlyingDriver()` return type narrowed from `pg.Pool` to a private structural type

- Location: `packages/adapter-pg/src/pg.ts` (head) `underlyingDriver(): StdClient`; v7 `pg.ts:319` returns `pg.Pool`.
- Issue: users reach this method through `await new PrismaPg(...).connect()`. Code that uses any `pg.Pool` member outside the eight in `StdClient` (`totalCount`, `idleCount`, `emit`, `listenerCount`, callback `query`) stops compiling after a patch or minor upgrade. The pull request had to add `as pg.Pool` to two existing tests in `pg.test.ts` for this reason. The type change is not needed for the bug: `@types/pg`'s `Pool` has no private members, so a compatible pool is already assignable to `pg.Pool`.
- Suggestion: keep `type StdClient = pg.Pool`, declare `isPgPoolLike(x: unknown): x is pg.Pool`, keep the constructor parameter and `underlyingDriver()` as `pg.Pool`, revert the `pg.test.ts` casts. The second new test (a plain object with only six members) then needs a fuller fixture or removal, since it would no longer type-check.

### F02 (nit): near-miss pools still fail silently

- Location: `PrismaPgAdapterFactory` constructor, `else` branch (v7 `pg.ts:340-342`).
- Issue: an object with `query`/`connect`/`end` functions that fails the check (for example a fork without `options`) is still treated as a config and replaced by a new bundled pool, the same silent failure the issue reports.
- Suggestion: optional. Throw a clear error when the object has pool methods but fails the check.

### F03 (nit): `StdClient.connect` declares a callback parameter the adapter never passes

- Location: `StdClient.connect` in head `pg.ts`. Moot if F01 is adopted.

### F04 (nit): long explanatory comments in `isPgPoolLike` and `StdClient` restate the code.

## Deferred

- `connectToShadowDb` (v7 `pg.ts:374`) builds the shadow database pool with the bundled `pg`, not the fork. Pre-existing and harmless; outside this fix.

## Tests fail without the change?

- "accepts a pool that structurally matches pg.Pool but is not an instance of it": yes. On v7 the object fails `instanceof`, `connect()` creates `new pg.Pool(...)`, and `expect(adapter.underlyingDriver()).toBe(pool)` fails.
- "accepts a compatible pool that exposes only the listener methods": yes, same reason.
- "treats a PoolConfig-shaped object as config": passes before and after. It guards against the check becoming too loose; it is not a regression test.
- None of the tests open a database connection.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: non-bundled compatible pool used as-is | **PASS** | `isPgPoolLike` replaces `instanceof`; new test asserts `underlyingDriver()` is the same object and `on('error', …)` was called. |
| AC2: real `pg.Pool` still used as-is | **PASS** | `pg.Pool` has all checked members and an object `options`; existing external-pool test asserts listener add and remove. |
| AC3: config and string still make a new pool | **PASS** | String branch unchanged; new test with string `options` asserts `underlyingDriver()` is not the input. |
| AC4: public types not narrowed | **FAIL** | `underlyingDriver()` narrowed (F01). |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 3 | AC1, AC2, AC3 |
| FAIL | 1 | AC4 |
