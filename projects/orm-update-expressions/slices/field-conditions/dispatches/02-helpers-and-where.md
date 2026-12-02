# Brief: D2 `and`, `or` and `not` return typed conditions, and `where` accepts only the contract's boolean codec

## Task

Make the exported `and`, `or` and `not` return a typed condition when every operand is a typed expression, and make `Condition` and `WhereCallbackResult` take the contract, such that each ORM callback position accepts a node or an expression of its contract's boolean codec and nothing else. After this dispatch the slice spec's sections "`and`, `or`, `not`" and "`Condition` and what `where` accepts" describe the code. Write the tests before the implementation.

## Scope

**In:**

- `packages/3-extensions/sql-orm-client/src/filters.ts`: `and`, `or`, `not`, in the types and at run time.
- `Condition<TContract>` and `WhereCallbackResult<TContract>` in `types.ts`, and every callback position that returns one of them: the `where` of a collection, of a declared-fields fragment and of a relation mutation filter, and a relation predicate (`RelationPredicate`, used by `some`, `every`, `none` and `count`).
- Type tests: the results of `and`, `or`, `not` for typed operands, for a node operand and for no operand; a callback annotated as returning `Condition<Contract>` accepted by `where`, `some`, `every` and `none`; `where` rejecting a field that is not boolean on a Postgres, a MySQL and a SQLite contract; a node still accepted by `where`.
- Unit tests of the run-time `returnType` of the three helpers, and of the node result with a node operand and with no operand.
- Existing tests that annotate bare `Condition`, read the result of `and`, `or` or `not` of typed operands as a node, or return an expression of another codec from `where`.

**Out:**

- What `some`, `every` and `none` return (slice 8), operation results (slice 3), the `having` builder, the ORM's `fns.and` and `fns.or` and their wrapper in `callback-tools.ts`.
- `QueryOperationMethod` and `createExtensionMethodFactory`: not edited.
- READMEs, upgrade instructions, `api.txt`, `api-breaks.json`: dispatch 3.
- The source of `@prisma/orm-better-auth` and of `examples/`. Both must compile unchanged.

## Completed when

- [ ] Type tests and unit tests show each row of the spec's table for `and`, `or`, `not`. Replacing the computed nullability of `and` with a constant fails at least one type test and one unit test.
- [ ] On each of the three contracts a type test shows `where((p) => <a field that is not boolean>)` is a compile error, and that a boolean field and a node are accepted. A type test shows a callback annotated as returning `Condition<Contract>` is accepted by `where`, `some`, `every` and `none`.
- [ ] The validation gates below pass, with no change to the source of `@prisma/orm-better-auth` or `examples/`. If such an edit seems needed, stop and report it.

## Standing instruction, rules for every edit, validation gates

As in the brief of dispatch 1 (`01-field-comparisons.md`), unchanged, including the size rule: keep tests concise. One more gate: `pnpm --filter prisma-8-demo test test/declaration-emit.test.ts`.

## Carry-over from dispatch 1

The reviewer's findings F1 and F2 in `code-review.md` are fixed first, in their own commit. At least one type test of the ORM's `fns.and` with a node operand stays until slice 8 removes the wrapper.

## References

- Slice spec: `projects/orm-update-expressions/slices/field-conditions/spec.md`, the two sections named in the Task and the edge-case table.
- Slice plan § Dispatch 2. Project spec, decision 17.
- `packages/9-public/@prisma/orm-better-auth/src/orm.ts` and `src/filters.ts`: `Parameters<typeof and>[number]`, and results of `and` and `or` returned where that type is expected.
- `drive/calibration/failure-modes.md`: F3 (list by grep the uses of `Condition`, `WhereCallbackResult`, `and(`, `or(`, `not(` before changing them), F13, F24, F25, F49 (no guard for operands with different codec ids).

## Notes from the orchestrator's reading

These are observations, not instructions on how to write the code.

- Inside the ORM client, `and` and `not` are called with nodes (`model-accessor.ts`, `filters.ts`) and their results are used as `AnyExpression`. Those calls must keep returning nodes.
- A call with a spread of mixed or unknown operands (`and(...conditions)`) has to resolve to the signature that returns a node.
- `Parameters<typeof and>` reads the last declared signature.
- With `and()` matching a rest parameter of typed operands, the call with no operand would be typed as a condition unless a signature for it comes first.
- A relation predicate typed as `RelationPredicate` is passed to `where` in existing code, so what a relation predicate returns has to be accepted by `where`.
- In code generic over the contract, the boolean codec id is a deferred type; a comparison's result and `Condition<TContract>` must still agree there.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 90 minutes of wall clock.
- **Heartbeat:** as in dispatch 1.
- **Halt conditions:** `@prisma/orm-better-auth`, `examples/` or code generic over the contract stops compiling and the fix is outside this dispatch's scope; a call that compiles on the base and is not named in the spec as a break stops compiling; the hand-written diff of this dispatch passes 250 lines; a decision of the spec looks wrong or cannot be implemented as written. Stop and report. Do not choose a different design.

## Return shape

As in dispatch 1, with the final signatures of `and`, `or`, `not`, `Condition` and `WhereCallbackResult` verbatim in part 2, and in part 4 the list of existing calls that stopped compiling and why each is a break the spec names.
