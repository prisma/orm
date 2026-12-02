# System-design review: prisma/orm#31160

Range: `origin/v7...refs/review/pr-31160` (head 00b040841f). Spec: `spec.md` (inferred). Line numbers are on the PR head unless marked `v7`.

## What changes

`pairFragmentsWithParams` in `packages/client-engine-runtime/src/interpreter/render-query.ts` (lines 222-237) now yields `[...new Set(values)]` for a `parameterTuple` whose argument type is not tuple-typed. `chunkParams` (lines 285-306) now receives `argTypes`, so it sizes and splits the same deduplicated lists that rendering uses. No new types, names or modules.

## Is the change in the right place?

The runtime now treats a `parameterTuple` as a set. That is only correct if every `parameterTuple` is the right-hand side of `IN`/`NOT IN`. I checked the compiler:

- `Fragment::ParameterTuple` is written only by `visit_parameterized_row` in the Postgres, MySQL, SQLite and MSSQL visitors (`quaint/src/visitor/postgres.rs:96-107`, `mysql.rs:360-371`, `sqlite.rs:275-286`, `mssql.rs:234-244`).
- `visit_parameterized_row` is called only from the `IN` and `NOT IN` branches of `visit_compare` (`quaint/src/visitor.rs:907, 936, 1036, 1076`) and the generic `visit_expression` fallback (`visitor.rs:629`). The fallback is reached through the default `(left, right)` IN branch for multi-column rows.
- Parameterized rows are only built for `in`/`notIn` filters on a placeholder (`sql-query-builder/src/filter/visitor.rs:929, 950, 1170, 1206`, including the `LOWER(?)` case-insensitive form) and the many-to-many disconnect `DELETE ... WHERE child IN (...)` (`write.rs:366`).
- The MSSQL `UNION ALL SELECT` rows and all `INSERT ... VALUES` use `ParameterTupleList`, which the PR leaves alone.

So the invariant holds today. It is implicit: neither the TypeScript `Fragment` type (`query-plan.ts`, v7) nor the Rust `Fragment` says that `parameterTuple` has set semantics. The new inline comment at `render-query.ts:230-232` states it at the use site, which is enough for this repository; a future compiler use of `ParameterTuple` outside `IN` would break silently.

## Root cause or symptom?

The repeated keys come from the plan: the child query's `IN` placeholder is bound to the parent rows' foreign keys through `mapField`, which maps without removing repeats (`query-interpreter.ts:246-249`, v7), and the renderer bound every element (`render-query.ts:228`, v7). There is no "distinct" plan node. Fixing it at render time covers every `IN` list at once: includes, `findUnique` batching, many-to-many disconnects and user `in` filters. Fixing it in the compiler would need a new plan node or a change in prisma-engines for the same effect. The render-time fix is the smaller change and sits where the set semantics are known.

## Can it change results?

`x IN (v, v)` is `x = v OR x = v`, so removing an identical repeat never changes `IN` or `NOT IN`, including with NULLs. Only values that are strictly equal in JavaScript are merged. Both copies share one argument type, so the adapter binds them identically; any per-item function (`LOWER(?)`) is deterministic. Values that differ in JavaScript but compare equal in the database (case-insensitive collations, `1` vs `'1'`, `Decimal` and `Date` objects, `Uint8Array`) are kept, as today. `-0`/`+0` and `NaN` are merged by `Set`; both compare equal in SQL equality anyway. This holds for every provider, because every provider uses the same fragment.

Result matching does not depend on list position: includes join by key (`attachChildrenToParents`, `query-interpreter.ts:660`, v7) and batched `findUnique` maps rows by key (`batch.ts:72`, v7).

## Plan cache

Deduplication runs per execution on evaluated arguments and builds new arrays. The cached plan is not touched.

## Test strategy at the architectural level

Unit tests in `render-query.test.ts` prove the renderer's behaviour. Nothing proves that the compiler gives the include's foreign-key list a scalar (not tuple) argument type, which is what makes the issue's case deduplicate. A functional regression test under `packages/client/tests/functional/issues/` that logs the include query and checks its parameters would prove the end-to-end claim.

## Verdict for this lens

Sound. No naming or boundary concerns.
