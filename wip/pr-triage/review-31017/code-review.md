# Code review: prisma/orm#31017 (base `v7`)

Range: `origin/v7...pull/31017/head` (head `e2ac07ad7f`). Spec: `spec.md` (inferred). Reviewed by reading only; nothing run. CI was still running at review time (13 of 238 checks complete).

## Summary

The bug is real and the fix addresses its cause with a small, well-shaped change that reuses the existing savepoint path. One missing test for the new MongoDB branch; a few behaviour changes users could notice are not stated.

## What looks solid

- Cause, not symptom: v7 `_transactionWithArray` always creates a `kind: 'batch'` transaction (`packages/client/src/runtime/getPrismaClient.ts:784-800`), which overrides the itx that `tx`'s promises are bound to (`packages/client/src/runtime/core/request/createPrismaPromise.ts:30-38, 61-70`). The PR branches on `getItxScopeContext(this)` at exactly that point (PR head `getPrismaClient.ts:780-782`).
- `_withInteractiveTransaction` (PR head lines 871 onward) is the old `_transactionWithCallback` body unchanged except for passing the transaction to `run`, so scope-stack checks, ordered close and forced rollback are shared, not copied.
- Queries run one at a time (PR head line 844), which keeps array order on a single connection.
- Element validation runs before anything starts, with the same message as the batch path.
- Root-client array form untouched (the new branch only fires when the scope is nested).

## Findings

### F01 (should fix): MongoDB branch has no test

- Location: `packages/client/src/runtime/getPrismaClient.ts` PR head lines 832-837.
- Issue: the new runtime check is untested. The existing test `mongodb: disallow nested transactions at runtime` (`packages/client/tests/functional/interactive-transactions/tests.ts` PR head lines 719-731) covers only the callback form.
- Suggestion: add the array-form twin: `(tx as any).$transaction([tx.user.create(...)])` rejects with `The mongodb provider does not support nested transactions`, and the outer write is rolled back.

### F02 (should fix): behaviour changes on a stable line are not stated

- Location: PR description; `getPrismaClient.ts` PR head lines 839-848 and 885-891.
- Issue: besides the fix, three things change for users of `tx.$transaction([...])`: (a) several nested array calls started concurrently (`Promise.all([tx.$transaction([a]), tx.$transaction([b])])`) now throw "Concurrent nested transactions are not supported", where before each ran as its own batch; (b) `isolationLevel`/`timeout` options on the nested array form are now ignored, because the engine ignores options when it opens a savepoint (`packages/client-engine-runtime/src/transaction-manager/transaction-manager.ts:192-211`); (c) MongoDB code that reached the method through `any` now throws. All three match the callback form, so they are right, but users on 7.x will meet them.
- Suggestion: list them in the PR description so they reach the release notes.

### F03 (nit): a promise listed twice runs once

- Location: PR head line 844 with `createPrismaPromise.ts:33-34`.
- Issue: for `kind: 'itx'` the promise memoizes its result, so `tx.$transaction([q, q])` runs `q` once and returns its result twice, while the top-level array form runs it twice (see `packages/client/tests/functional/issues/11740-transaction-stored-query/tests.ts:14-23`). A promise already started before the call also ran outside the savepoint. Rare; mention or reject duplicates.

### F04 (nit): PR description is stale

The body says "Two functional tests"; there are three. The visibility test runs on PostgreSQL only; MySQL and SQL Server would show the same property.

## Do the tests fail without the change? (by reading)

- `sql: nested array transaction rolls back with the outer transaction`: on v7 the batch commits on its own connection, so `email2` and `email3` remain; `toHaveLength(0)` fails. Yes.
- `postgresql: ... not committed before the outer transaction`: on v7 the root client sees the committed row; `toHaveLength(0)` fails. Yes.
- `sql: failed nested array transaction can be caught ...`: on v7 the batch's insert of `outerEmail` waits on the outer transaction's uncommitted row while the outer transaction waits on the batch, until the itx timeout; the `rejects` assertion then fails (or, on SQLite, the error is "database locked", not P2002). Fails, but slowly, not on a clean assertion.

## Deferred

None.

## Already addressed

| Finding | Fixed in |
| --- | --- |
| CodeRabbit: cover a failing nested array caught inside a committing outer transaction | `d675761b57` |

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: nested array rolls back with outer | **PASS** | Savepoint via `_withInteractiveTransaction`; test asserts 0 rows after outer throws. |
| AC2: invisible outside before commit | **PASS** | Test reads through root client inside the outer callback (PostgreSQL only). |
| AC3: caught failure, outer commits own writes | **PASS** | Rollback path in `_withInteractiveTransaction`; test asserts P2002 and only `outerEmail` remains. |
| AC4: MongoDB nested array throws | **NOT VERIFIED** | Code present (lines 832-837); no test. F01. |
| AC5: root array form unchanged | **PASS** | Branch fires only for `kind === 'nested'`; existing batch tests unchanged. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 4 | AC1, AC2, AC3, AC5 |
| NOT VERIFIED | 1 | AC4 |

## Conventions

Commits signed off. No `any` added in source. JSDoc on internal methods matches the file's existing style. No prompt-like text addressed to reviewers in the body, comments or diff (CodeRabbit's "Prompt to fix all issues" block is addressed to the author's tools).
