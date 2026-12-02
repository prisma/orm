# 31249 — fix(client): show computed aggregate result types on extended clients (v7, Pra-j)

**What it changes.** Wraps `GetAggregateResult` in `Compute`, as `DefaultSelection` already is, so editors show `{ _count: number }` instead of `GetAggregateResult<$ModelPayload<...>, ...>` on a `$extends` client. The type's meaning does not change.

**Safety.** One type file and a new unit test that type-checks a snippet with the TypeScript compiler API, reading the repository's `tsconfig.build.regular.json`. No network, no process spawn. Clean.

**Checks.**
1. #23973 is open, filed by someone else, labelled confirmed. It is a display problem, which is what this fixes.
2. Bug is in v7: `GetAggregateResult` is a plain mapped type (`origin/v7:packages/client/src/runtime/core/types/exported/Result.ts`); `Compute` is already imported there.
3. Right place. `groupBy` uses the same type and is covered.
4. The display test would fail without it. Not executed; needs CI.
6. `count` and `find*` already display resolved types.
7. Not applicable.

**Mechanical.** DCO passes. CI never approved. The type performance benchmark in CI will show any cost.

**Related.** #31248 (same author, same file, different hunk).

**Verdict: Approve CI and review.** Trivial. Waiting on us since 2026-11-28.
