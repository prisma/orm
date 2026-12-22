# Brief: D8 the exported `and`, `or` and `not` return a field built from an operand

## Task

Make the exported `and`, `or` and `not` return a field when an operand is one, in their types and at run time, such that `not(p.views.gt(10)).isNull()` and `and(p.a.eq(1), p.b.eq(2)).eq(false)` compile and build the nodes they describe, every other case returns what it returns today, and every gate passes.

Dispatches 6 and 7 are accepted. These three functions have no contract and no execution context; the operator decided on 2026-12-11 that they build their result from an operand.

## Carried over from the review of dispatch 7

- **D7-1:** five doc comments were added, and no new comment is allowed. Delete them: `relational-core/src/functions.ts:88` (`ConditionTypes`) and `:94` (`FunctionConditionTypes`), `sql-orm-client/src/types.ts:897` (`BooleanField`) and `:904` (`BooleanFieldConditions`), `model-accessor.ts:367` (`fieldOf`). Check the whole diff `7c7a68bd71b12..HEAD` for any other comment that did not exist before and is not a correction of one that became false, and delete each. This dispatch adds none.
- **D7-2:** the `blindCast` in `fieldOf` is avoidable. Declare the return type of `createScalarFieldAccessor` so that `fieldOf` needs no cast (the reviewer suggests `Expression<ScopeField> & FieldConditionMethods`, the shape it already casts to internally).
- **D7-3:** `fns-conditions.types.test-d.ts:40-43` is named "a registered operation with a boolean result is nullable with its receiver" and asserts a result that is not nullable on a nullable field. The assertion is right. Rename the test to say what it shows.
- **The import cycle:** `callback-tools.ts` and `model-accessor.ts` import each other since dispatch 7, and `filters.ts` needs the same function now. Put what all three need where none of them has to import another for it. Say what you did.

## What to read first

- The slice spec, the paragraph "The exported `and`, `or` and `not`" in "Every condition is a Boolean field".
- `packages/3-extensions/sql-orm-client/src/filters.ts`: `Combined`, `NodeOrCondition`, `combined`, the overloads of `and`, `or`, `not`.
- `test/filters.test.ts` and `test/filters.types.test-d.ts`: what each case returns today.

## Scope

**In:**

- Run time. Every object `createScalarFieldAccessor` returns can build another field of its codec from a node and a nullability, in a way that is not visible in the object's keys (a `WeakMap` keyed by the object, or a property that is not enumerable under a symbol; your choice, say which and why).
  - All operands are expressions and at least one is such a field: the result is built from the first operand that is one, with the node and the nullability `and`, `or` and `not` compute today.
  - All operands are expressions and none is a field: the expression without methods they return today.
  - A node operand, or no operand: a node, as today.
- Types. The result is the field type of the operands' contract, with the codec the operands have and the nullability computed as today; for `not`, the field type of its operand with the operand's nullability. The contract is read from the operand's type. First choice: a type-only optional member keyed by a unique symbol on the field types of the model accessor, on `CodecField` and on `CodecListField`, as `SubqueryMarker` is in the relational core. You may derive the result from the operand's methods instead if that gives the same exact types and does not depend on the order of a method's overloads. Say which you used and why. The overloads for a spread array, for operands typed `Condition<Contract>` and for a node operand return what they return today.
- Tests, written before the source change:
  - Type tests: the exact `CodecField<Contract, 'pg/bool@1', N>` of `and`, `or` and `not` with field operands, a nullable and a non-null case each; operands from `fns` (Boolean fields since dispatch 7) mixed with field comparisons; a typed operand that is not a field first and a field second; `not(p.views.gt(10)).isNull()`; a node operand gives a node; typed operands of which none is a field give the expression without methods; a spread of `Condition<Contract>[]` gives what it gives today. `and(p.views, p.likes)` or the nearest the fixture allows: record its type in a test, whatever it is, and report it; it is not refused (slice 13).
  - Unit tests: the same cases at run time, with `returnType`, the exact keys and the node. `Object.keys` of a field does not show the mechanism.
  - The two names the review left for this dispatch (`filters.test.ts:82`, `filters.types.test-d.ts:16`) and every other test name or assertion that says the three functions return a typed condition or an expression without methods for field operands: rewritten to state the new result in full. None is weakened or deleted. List each.
  - A Postgres integration test in `test/integration/test/sql-orm-client/extension-operations.test.ts`, or a new file next to it if that one would pass 500 lines: `p.views.gt(10).isNull()`, `p.title.ilike('%x%').eq(false)`, `not(p.views.gt(10)).isNull()` and `fns.eq(p.id, 1).eq(false)` in `where`, or the nearest calls the fixture allows. It asserts the SQL sent for the first and the whole rows returned for all four, with an explicit `select`.
- `api.txt`, regenerated.

**Out:**

- What the three functions accept. `Condition`, `WhereCallbackResult`, `where`.
- Refusing operands that are not boolean (slice 13). A `fns.not`.
- Relation filters, `having`, the relational core beyond D7-1, any operation declaration, `packages/1-framework`, README, `upgrade-instructions/`, `api-breaks.json`.

## Stop and report, without choosing another design

- Neither type mechanism gives the exact field type for both nullabilities.
- The type-only member makes a package or an example stop compiling, or changes the assignability of a field to `Condition<Contract>`, to an update value, or to a helper typed against `ModelAccessor`.
- A call of `and`, `or` or `not` that compiles today stops compiling, or its result is no longer accepted where it is accepted today.
- TypeScript reports "Type instantiation is excessively deep", or a typecheck takes noticeably longer. Report the ORM client's typecheck numbers before and after either way.

## Completed when

- [ ] The tests named under "In" exist and pass. Each nullability test fails when the rule is replaced by a constant; say which test fails for which constant.
- [ ] D7-1, D7-2 and D7-3 are fixed, and `git diff 7c7a68bd71b12..HEAD -- packages | grep '^+' | grep -n '^\+\s*\(/\*\*\|//\|\*\)'` shows only comments that correct one that existed.
- [ ] No two of `callback-tools.ts`, `model-accessor.ts` and `filters.ts` import each other for the field-building function.
- [ ] Every gate of the plan passes, the 108 files of `test/sql-orm-client` included, run after your last source or test change. `prisma7-adoption#typecheck` need not be shown again. Output in `wip/d8-gate-*.log`.
- [ ] The report lists every rewritten test, everything that stopped compiling outside tests (expected: nothing), and `git diff --shortstat origin/main...HEAD -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'`.

## Standing rules

As in the brief of dispatch 6. Do not rebase and do not push. The orchestrator does not run git in this worktree while you work.

## Round 2, 2026-12-11: read the contract from `isNull()`

Round 1 stopped: a member keyed by a unique symbol cannot be written into a declaration file by a module that does not import the symbol, so `examples/prisma-8-demo` fails with TS4058 and TS4023 wherever it exports a helper whose inferred type contains a field. A computed property name in a declaration must be a name in scope, so no export of the symbol fixes it for an application. The symbol-keyed member is withdrawn.

Try the spec's other mechanism in a form that reads no overloaded method. `isNull()` has one signature on every field and returns the Boolean field of the field's contract that is not nullable:

```ts
type ContractOfField<T> = T extends { isNull(): infer F }
  ? F extends BooleanField<infer TContract extends Contract<SqlStorage>, false>
    ? TContract
    : never
  : never;
```

`Combined`, `FirstField` and the overloads stay as you wrote them; only where the contract is read from changes. `FieldOfContract` and `FieldContract` are removed from `CodecField`, `CodecListField`, the model accessor's fields and the exports. The run-time mechanism stays.

- If TypeScript infers the contract this way: every type test of round 1 passes unchanged with its exact types, `examples/prisma-8-demo` compiles, and the typecheck cost of the ORM client and of `prisma-8-demo` is reported before and after. Then finish the dispatch: all gates, `api.txt`, the "Completed when" list.
- A comparison in `having` (the node form, whose `isNull()` returns a node) and a typed expression without methods must give `never`, so their results are what they are today. Show both in a type test.
- If TypeScript does not infer it, infers a wider type, or the cost grows noticeably: stop, leave the head as it is, and report exactly what the type resolves to and what you tried. Do not move to a string-named member or to a method's overloads; that choice is the operator's.

## Round 3, 2026-12-22: the design is withdrawn, the three functions are left as they are

Round 2 resolved to `never`. The operator decided on 2026-12-22 that the exported `and`, `or` and `not` keep the types and the run-time result they have on `7c7a68bd71b12`: an expression of the operands' codec without methods for expression operands, a node for a node operand or none. Read the rewritten paragraph "The exported `and`, `or` and `not`" of the slice spec first. This round replaces the task and every scope line above that says the three functions return a field.

**Remove:**

- `FieldContract`, `FieldOfContract`, `ContractOfField` and their use in `CodecField`, `CodecListField`, the model accessor's field types and the exports.
- `Combined`'s field case, `FirstField`, `CombinedOf` and any overload added in round 1, so that the signatures of `and`, `or` and `not` are those of `7c7a68bd71b12`.
- The property under the symbol on every field, `fieldFrom`, and the `blindCast` that reads it. `combined` in `filters.ts` is what it is on `7c7a68bd71b12`. If `filters.ts` then has no difference from `7c7a68bd71b12` except imports that moved, say so.

**Keep:**

- D7-1, D7-2, D7-3 as fixed.
- `scalar-field.ts` with what `model-accessor.ts` and `callback-tools.ts` both need, and no import between those two for it. `filters.ts` no longer imports it.
- The Postgres integration test "filters by a comparison on a condition", without the `not(...).isNull()` call: three `where` calls, the SQL of the first, the whole rows of all three.

**Tests, changed before the source:**

- Type tests (`filters.types.test-d.ts`): `and`, `or` and `not` with Boolean field operands, from field comparisons and from `fns`, return exactly `Expression<{ codecId: 'pg/bool@1'; nullable: N }>`, a nullable and a non-null case each; `not(p.views.gt(10)).isNull()` and `and(a, b).eq(false)` are compile errors (negative type tests); a node operand gives a node; a spread of `Condition<Contract>[]` gives what it gives on `7c7a68bd71b12`. The test that records the type of `and(post.views, post.id)` states the type it has now.
- Unit tests (`filters.test.ts`): with Boolean field operands the result has exactly the keys an `ExpressionImpl` has, the `returnType` and the node; `Object.getOwnPropertySymbols` of a field from the model accessor is empty.
- Every test of round 1 that states a field result for the three functions is rewritten to state the expression in full. None is weakened or deleted except the `not(...).isNull()` call of the integration test. List each.

**Stop and report, without choosing another design:**

- A test or an example needs a method on the result of the exported three to pass.
- Removing the symbol property changes anything dispatches 6 or 7 delivered (a test of theirs fails).

**Completed when:**

- [ ] `grep -rn "FieldContract\|FieldOfContract\|ContractOfField\|fieldFrom\|FirstField" packages` shows nothing.
- [ ] `git diff 7c7a68bd71b12..HEAD -- packages/3-extensions/sql-orm-client/src/filters.ts` shows no change to a signature or to `combined`.
- [ ] `pnpm typecheck:examples` passes for `prisma-8-demo`.
- [ ] Every gate of the plan passes, the 108 files of `test/sql-orm-client` included, run after your last change. Output in `wip/d8r3-gate-*.log`.
- [ ] `api.txt` is regenerated and `pnpm api:check` passes. Report whether `api.txt` still differs from `7c7a68bd71b12` for `and`, `or`, `not`, `CodecField` and `CodecListField` beyond what dispatches 6 and 7 changed.
- [ ] The report gives the ORM client's typecheck instantiations and `git diff --shortstat origin/main...HEAD -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'`. Use the merge base, not the tip of `origin/main`, which is 102 commits ahead; do not rebase and do not push.

## Rebase onto `origin/main`, 2026-12-22, after round 3's two commits

`2992ee1a75e1d` on main (pull request 31518) makes a comparison, a parameter and a callback condition refuse `undefined`, inside `createScalarFieldAccessor`, `createExtensionMethodFactory` and `createOrmFunctions`. The operator decided on 2026-12-22 how the two are combined:

- Every check main added is kept: the same calls refuse `undefined`, with the same errors. No test of main is changed, weakened or deleted, except an assertion of an exact type, `returnType` or key list of a condition, which states the Boolean field in full.
- A field built from a node (the result of a comparison, of an operation, of a function of `fns`) is built with the `place` of the field or the `fns` it was built from, so a comparison on it checks its operands as a comparison on a model field does: `p.views.gt(10).eq(undefined)` throws as `p.views.gt(undefined)` does. Tests, written before the resolution is finished: one for a comparison on a condition, one for a comparison on an operation result, one for a comparison on a condition from `fns`, each asserting the error main's tests assert for the same `place`.
- `filters.ts` is main's file, unchanged. `git diff origin/main -- packages/3-extensions/sql-orm-client/src/filters.ts` is empty after the rebase. Report what main changed in it for `and`, `or` and `not`, and whether the type tests and unit tests of round 3 still state what the three functions return; if main changed their result, state main's result in those tests and report it.
- `api.txt`: regenerate. `api-breaks.json`: main's records and this branch's records both.

Stop and report, with `git rebase --abort` or the conflict left in place, whichever loses less work:

- A test of main's `undefined` checks cannot pass unless what a check does, where it runs or what it throws is changed.
- Main changed, in any other commit, what a comparison method, an operation method or `fns` returns.
- The rebase replays so many conflicting commits that a single merge of `origin/main` would be the smaller risk. Do not merge instead; say so.

After the rebase: `pnpm install` if the lockfile changed, `pnpm build`, every gate of the plan including the 108 files of `test/sql-orm-client` and `pnpm typecheck:examples`, `pnpm api:update`, `pnpm api:check`. Output in `wip/d8rb-gate-*.log`. Then the "Completed when" list of round 3, with `origin/main` in the place of `7c7a68bd71b12` for `filters.ts`. Do not push.
