# Brief: D7 a condition from `fns` in an ORM callback is a Boolean field

## Task

Make every condition `fns` returns in an ORM callback the field of the boolean codec, in its type and at run time, such that `fns.eq(p.id, 1).eq(false)` and `fns.and(p.a.eq(1), p.b.eq(2)).isNull()` compile and build the nodes they describe, the SQL query builder's types are the same as before, and every gate passes.

Dispatch 6 is accepted. Its function `createScalarFieldAccessor` builds a field from a node; this dispatch calls it for the results of `fns`.

## Carried over from the review of dispatch 6

- **D6-1:** `packages/3-extensions/sql-orm-client/test/field-conditions.types.test-d.ts:54` is still named "ComparisonMethods without a condition codec returns nodes". Rename it to "ComparisonMethods without a contract returns nodes". Check the diff of dispatch 6 for any other test name, describe title or doc comment that still says "condition codec" or "typed condition" about something that is now a Boolean field, and fix each ([fix the class, not the instance](../../../../../.agents/rules/fix-the-class-not-the-instance.mdc)).

## What to read first

- The slice spec, changed since dispatch 6: the paragraph "`fns` in an ORM callback" and the table above it in "Every condition is a Boolean field". `fns.raw` is not changed in this dispatch, for any codec.
- The third commit of the spike, `ae29865bb9246`: `git show ae29865bb9246 -- packages`. It has `fns.and`, `fns.or` and the registered operations, without tests and without the core change. Read it; do not cherry-pick it.
- `packages/2-sql-family/4-lanes/relational-core/src/functions.ts`: `BuiltinFunctions`, `Equality`, `Comparison`, `MembershipTest`, `FunctionCondition`, `Functions`.

## Scope

**In:**

- `relational-core/src/functions.ts`, types only. `BuiltinFunctions` takes a second type parameter that names the condition type for each of the two nullabilities. Its default is `FunctionCondition<CT, true>` and `FunctionCondition<CT, false>`. `Equality`, `Comparison`, `MembershipTest`, `exists` and `notExists` return the member their computed nullability selects. `Logical` is not changed. `Functions<QC>` passes no second argument. The name and the exact shape of the parameter are yours; say what you chose.
- The ORM client's `types.ts`: `OrmFunctionsOf` and `OrmLogicalFunction` take the contract; `OrmFunctions<TContract>` passes it. `fns.eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `exists`, `notExists`, `fns.and`, `fns.or` and a registered operation whose result has the boolean codec return `CodecField<TContract, B, N>` with the nullability they have today. `OrmFunctionsOf<CT, OT>` is used without a contract in `test/integration/test/sql-orm-client/fns-parity.test-d.ts`: the contract parameter has a default under which conditions stay expressions without methods, unless every use can pass a contract. Report which.
- The ORM client's `callback-tools.ts`: the result of every function of `fns` except `raw` goes through one step that turns an expression of the boolean codec into a Boolean field and gives every other expression `asc()` and `desc()`, as today.
- Tests, written before the source change:
  - Type tests in the ORM client: the exact type `CodecField<Contract, 'pg/bool@1', N>` of `fns.eq`, `fns.gt`, `fns.in`, `fns.exists`, `fns.and`, `fns.or` and a registered operation with a boolean result called through `fns`, each for a nullable and a non-null case where the function has both. Where a type-test contract for SQLite or MySQL exists, `fns.eq` there has that target's boolean codec.
  - A type test in `relational-core` or `sql-builder`: the SQL query builder's `fns.eq`, `fns.in` and `fns.exists` return exactly `FunctionCondition<CT, N>`. No existing test under `packages/2-sql-family` is changed.
  - Unit tests in the ORM client: each of those at run time has `buildAst`, the comparison methods and the operations of the boolean codec and the `returnType` it had; `fns.eq(p.id, 1).eq(false)` builds the node it describes. `fns.raw` with the boolean codec is what it was, with `asc()` and `desc()`.
  - Every existing test that asserts an exact type, `returnType` or key list of an `fns` condition is rewritten to state the new one in full; none is weakened or deleted. List each.
- `api.txt`, regenerated.

**Out:**

- Anything the relational core does at run time. `sql-builder` sources.
- `fns.raw`. A result of `fns` whose codec is not the boolean codec. `OrmOperation` beyond what a boolean result needs.
- `filters.ts` and the exported `and`, `or`, `not` (dispatch 8). After this dispatch they still return an expression without methods.
- Relation filters, `having`, any operation declaration, `packages/1-framework`, README, `upgrade-instructions/`, `api-breaks.json`.

## Stop and report, without choosing another design

- The SQL query builder's types change in any way an existing test or `api.txt` shows, other than the printed text of `BuiltinFunctions` and of the signatures it names.
- A package or an example stops compiling for a reason other than a test's exact-type assertion.
- Inference of an existing `fns.eq`, `fns.in` or `fns.exists` call changes: an argument that was accepted is refused, or the reverse.
- TypeScript reports "Type instantiation is excessively deep", or a typecheck takes noticeably longer. Report the ORM client's and `sql-builder`'s typecheck numbers before and after either way.
- One type parameter with two members cannot express the result of every signature.

## Completed when

- [ ] The tests named under "In" exist and pass. Each nullability test fails when the rule is replaced by a constant; say which test fails for which constant.
- [ ] `git diff 66bbed8ad8e74..HEAD --stat -- packages/2-sql-family` shows `relational-core/src/functions.ts` and added tests only, and `git diff 66bbed8ad8e74..HEAD -- packages/2-sql-family/4-lanes/relational-core/src/functions.ts` changes no line that runs.
- [ ] Every gate of the plan passes, or fails in the same way on `7c7a68bd71b12`, shown by running it there. `prisma7-adoption#typecheck` is known to fail on a 404 before `tsc` (dispatch 6, `wip/d6-prisma7-base.log`); it need not be shown again. Save each gate's output to `wip/d7-gate-*.log` once and read the file.
- [ ] The report lists every rewritten test, everything that stopped compiling outside tests (expected: nothing), and `git diff --shortstat origin/main...HEAD -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'`.

## Standing rules

As in the brief of dispatch 6. Do not rebase and do not push.

## Addition, 2026-12-11, while the dispatch ran

The operator decided that `fns.raw` with the boolean codec as its declared result returns a Boolean field that keeps `asc()` and `desc()`. This replaces every sentence above that says `fns.raw` is not changed.

- Run time: the result of `fns.raw` keeps `asc()` and `desc()` for every codec. When its declared codec is the context's boolean codec, it is built as a Boolean field and also has those two.
- Types: for the boolean codec the result is `CodecField<TContract, B, N> & Orderable`, with the nullability the call declares. For every other codec it is what it is today. `OrmRawSqlTag` and `OrmRawSqlBuilder` take the contract if that is what it needs.
- Tests, first: a type test of the exact type for a nullable and a non-null declaration; a unit test that the run-time value has the comparison methods of the boolean codec, `asc()` and `desc()`, and the `returnType` it had; an existing `orderBy` with a raw expression still compiles. The unit test named under "In" that says a raw boolean is what it was is replaced by these.
- Stop and report if a raw expression of another codec changes in its type or at run time, or if an existing call of `fns.raw` stops compiling.
