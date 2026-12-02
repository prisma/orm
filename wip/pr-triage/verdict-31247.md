# 31247 — fix(client-engine-runtime): match UUID values in any case when attributing batched results (v7, akasakariko)

**What it changes.** When several `findUnique` calls are batched into one query, the runtime matches returned rows back to calls with `doKeysMatch`, which compares strings with `===`. Postgres returns a UUID in lower case, so an upper-case argument never matched and every call got `null`. Now any two strings that both look like a UUID are compared in canonical form (lower case, hyphens, no braces).

**Safety.** `utils.ts`, its unit test, and a functional test on Postgres and CockroachDB. Clean.

**Checks.**
1. #25484 is open (since 2024), filed by someone else, confirmed. A comment of 2026-08-19 reports the same failure on SQL Server for any unique string column whose collation compares case-insensitively.
2. Bug is in v7: `origin/v7:packages/client-engine-runtime/src/utils.ts:69-72`, the `===` fast path, used by `convertCompactedRows` (`batch.ts:93`).
3. Fixes the reported UUID case only.
4. Unit and functional tests would fail without it. Not executed; needs CI.
6. Not covered: the general cause. The database decides equality (collation, `citext`, SQL Server's default case-insensitive collation), and the client re-checks it with JavaScript `===`. Any case-insensitive string column still returns `null` in a batch.
7. Not applicable.

**Concern: a possible wrong match.** `doKeysMatch` has no column types, so the new rule applies to every string that looks like a UUID, including plain `String` columns where `ABC…` and `abc…` are two different rows. If both are requested in one batch, a call can be given the other call's row. That is silent wrong data, rare but worse than the `null` it fixes. `doKeysMatch` is also used for cursor matching in `in-memory-processing.ts`.

**Direction.** A fix on v7, in scope. The mechanism is the question: canonicalising UUID-looking strings everywhere fixes one symptom. Options a maintainer should choose between: apply it only to columns typed as UUID (the plan's argument types say `uuid`), or stop re-checking equality in JavaScript and attribute rows by something the database returns.

**Mechanical.** DCO passes. CI never approved.

**Verdict: Blocked on us** (Will: which mechanism). Waiting on us since 2026-11-28.
