# Slice: operation-results

Parent project `projects/orm-update-expressions/`, slice 3 of its plan. This slice implements decisions 5 and 18 of the project spec, and the part of decision 17 that concerns a predicate operation called on a field.

**Base, since 2026-12-08:** `origin/main`. The slice was written on slice 1's branch at `0deb4904c360a`. Slice 1 (pull request 31296) merged on 2026-12-02 and was released in `v8.0.0-rc.27`; the last release is `v8.0.0-rc.28`. Slice 2 (`field-conditions`, pull request 31353) and slices 4, 5 and 9 merged after that release. The section "After the rebase onto main" lists what that changes in this slice.

## At a glance

```ts
// Postgres contract. Post: title pg/text@1 not null; subtitle pg/text@1 nullable; embedding pg/vector@1 nullable.
db.Post.where((p, { fns }) => {
  p.title.ilike('%orm%');          // Expression<{ codecId: 'pg/bool@1'; nullable: false }>
  p.subtitle.ilike('%orm%');       // Expression<{ codecId: 'pg/bool@1'; nullable: true }>
  p.title.fullTextRank(q);         // CodecField<Contract, 'pg/float4@1', false>
  p.embedding.cosineDistance(v);   // CodecField<Contract, 'pg/float8@1', true>

  p.title.fullTextHeadline(q).ilike('%<b>%');   // an operation called on an operation result
  fns.gt(p.title.fullTextRank(q), 0.1);         // an operation result as an argument of fns
  return fns.and(p.title.ilike('%orm%'), p.title.fullTextRank(q).gt(0.1));
});
db.Post.orderBy((p) => p.title.fullTextRank(q).desc());   // as today
```

Today `p.title.ilike(...)` returns a syntax-tree node (`AnyExpression`), and `p.title.fullTextRank(q)` returns an object that has comparison methods only: no `buildAst`, no `returnType`, no operations. Both are typed as if the field were never `NULL`.

The snippet is illustrative. The implementer re-verifies each line against the shipped code before a test or a document uses it.

## Chosen design

### The type of an operation method

`QueryOperationMethod` in [`types.ts`](../../../../packages/3-extensions/sql-orm-client/src/types.ts) receives the contract and the nullability of the receiver in addition to the operation. The parameters of the method do not change: the first parameter of `impl` is dropped and the rest are forwarded, and for an overloaded `impl` the last overload is read, as today.

The result:

| Declared return codec | Result type |
|---|---|
| has the `boolean` trait | `Expression<{ codecId: ReturnCodecId; nullable: N }>`, with the codec id the operation declares |
| any other codec of the contract | `CodecField<TContract, ReturnCodecId, N>`, the exported type of a field with that codec |

`N` is `false` when the receiver is typed `nullable: false` and the declared return type is `nullable: false`. In every other case, including a wide `boolean` on either side, it is `true`. The arguments of the call do not change `N` (decision 18).

- `CodecField` already is the expression protocol, the comparison methods chosen by the codec's traits, and the operations registered for the codec. Its operations go through the same `QueryOperationMethod`, so the result of an operation on a result is again a `CodecField` or a condition.
- `FieldOperations` passes the field's nullability, `CodecOperations` passes the `Nullable` parameter of `CodecField` and `CodecListField`.
- A condition has no methods (decision 17).
- The condition names the declared codec, not `BooleanCodecId<CT>`. Every predicate operation in this repository declares `pg/bool@1` and is registered on Postgres stacks only, so on those contracts the type is the same as slice 1's `FunctionCondition<CT, N>`, and `fns.and` and `fns.or` accept it.
- The comparison methods of a result are those of a field. Since slice 2 a field's comparison returns a typed condition, so a comparison on a result does too: `p.subtitle.fullTextRank(q).gt(0.1)` is `Expression<{ codecId: 'pg/bool@1'; nullable: true }>`, nullable by slice 2's table with the result in the place of the field.
- No operation result uses the node form of the comparison methods (`UntypedComparisonMethodFns`). After this slice only `having` uses it, which slice 12 changes.
- Consequence: the comparison methods of a result take the return codec's input type, as a field's do. Today they take its output type. The two are the same type for every codec an operation in this repository returns (`pg/float4@1`, `pg/float8@1`, `pg/text@1`).
- Consequence: the comparison methods of a nullable result accept `null`, as a nullable field's do.

### Run time

`createExtensionMethodFactory` in [`model-accessor.ts`](../../../../packages/3-extensions/sql-orm-client/src/model-accessor.ts) returns an expression in both cases.

- `buildAst()` returns the node the operation's implementation built. The node is not changed.
- `returnType.codecId` is the codec id the implementation declared.
- `returnType.nullable` is `true` when the receiver's `returnType.nullable` or the implementation's is, so the value agrees with the type.
- When the return codec has the `boolean` trait, the result has nothing else.
- Otherwise the result is built by the function that builds a scalar field's accessor, given the node in place of a column: the comparison methods for the return codec's traits and the operations registered for the return codec. Those operations are built the same way, so a result of a result has them too.

Every position that takes a callback's condition already turns an expression into its node (`whereArgOf` and `conditionExpr` in `filters.ts`, `asFunctionArgument` in `callback-tools.ts`), so a predicate result is accepted wherever it is today.

### What stops compiling

- A node method called on a predicate result, such as `p.title.ilike('%x%').not()`. It is written `not(p.title.ilike('%x%'))` with the exported `not`.
- A predicate result used as a node: assigned to a variable, parameter or return type annotated `AnyExpression`, or cast to a node class, as in `p.title.ilike('%x%') as OperationExpr`. The node is `p.title.ilike('%x%').buildAst()`.

- A comparison on a value result used as a node, such as `p.title.fullTextRank(q).gt(0.1).not()` or an annotation of it as `AnyExpression`. In the last release it is a node; after this slice it is a typed condition, as a field's comparison is since slice 2. The rewrites are the two above.
- A variable or an array whose type TypeScript inferred from one condition and that later receives a condition of another type (operator, 2026-12-08). In the last release every condition is an `AnyExpression`, so `const conds = [p.title.ilike('%a%')]; conds.push(p.subtitle.ilike('%b%'))` compiles. After this slice the array's element type is `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`, and it refuses a condition that is nullable and one that is a node, such as a relation filter. The variable is annotated `Condition<Contract>`, the array `Condition<Contract>[]`. A list written in one array literal, a ternary and an array that starts empty keep compiling. Slice 2 made the same break for field comparisons and its upgrade instructions do not name it, so the entry of this slice names both kinds of condition.

Decision 17 accepts the first three, and the upgrade instructions name all four.

One more thing stops compiling and has no entry in the upgrade instructions (operator, 2026-12-08): a value result annotated by hand with the `ComparisonMethods<...>` type it has in the last release, as in `const rank: ComparisonMethods<number, 'equality' | 'order' | 'numeric'> = p.title.fullTextRank(q)`. The annotation names comparison methods that return nodes, and the methods of a result return typed conditions. The operator's reason: that type was never meant to be written by hand. The upgrade instructions neither name this as a break nor say that such an annotation keeps compiling. On slice 1's base it compiled, and the instructions of dispatch 3 said so; that sentence is removed.

### `fns.and` and `fns.or` with predicate results

A predicate result is a typed operand, so `fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q))` on non-null fields is typed `nullable: false`. In the last release (`v8.0.0-rc.28`, which has slice 1) it is typed `nullable: true`, because a node operand counts as nullable. The upgrade instructions say so in one entry, as slice 2's `fns-and-or-typed-by-comparisons` does for a field comparison. Until 2026-12-08 this spec said no entry was needed, because the last release then was `v8.0.0-rc.26`, in which `fns.and` returns `nullable: boolean`.

### `where` and a value result

Since slice 2, `where`, the relation filters and the positions slice 2's spec lists accept a node or an expression of the contract's boolean codec. A value result is an expression of another codec, so `where((p) => p.title.fullTextRank(q))` is a compile error, as it is in the last release. A type test shows it.

### After the rebase onto main

What the rebase of 2026-12-08 changes in this slice, beyond resolving conflicts:

- A comparison on a value result returns a typed condition, in its type and at run time (above).
- The upgrade instructions describe the change from `v8.0.0-rc.28`. They gain the third and fourth kind under "What stops compiling" and the entry for `fns.and` and `fns.or`.
- `Condition` takes the contract (`Condition<Contract>`), so every sample that names it does.
- Slice 2's pending upgrade instructions (`upgrade-instructions/pending/field-conditions/`) say that a predicate operation such as `p.title.ilike('%x%')` still returns a node. Both ship in one release, so that sentence is corrected in this pull request.
- The comment on `UntypedComparisonMethodFns` in `types.ts` says the result of an operation on a field uses it. It is corrected.
- The README sentences slice 2 wrote about what an operation on a field returns are corrected with the others.

## Published API changes

All in `@prisma/orm-family-sql`, path `./orm-client`, and forwarded by the target packages. Each changed export is named in the pull request's `## API changes` section, and each break the compatibility check reports is recorded in `api-breaks.json`.

| Export | Change |
|---|---|
| `ModelAccessor`, `VariantAwareModelAccessor` and every export whose type contains one | a predicate operation method returns an expression of its declared codec; any other operation method returns `CodecField` |
| `CodecField`, `CodecListField` | the same for their operation methods, with the nullability of their `Nullable` parameter |

The list of records comes from the output of the check, not from this table. Slice 1 needed 345 lines of records for a change of the same kind.

## Contract impact

None. `contract.json` and `contract.d.ts` do not change.

## Adapter impact

None. No operation is redeclared, and no target or extension package changes.

## ADR pointer

The project's close-out amends ADR 203 and ADR 206, which say that the ORM returns a comparison-methods object for a non-predicate operation. This slice writes no ADR.

## Coherence rationale

One statement, applied in the type of an operation method and in the function that builds it: calling an operation on a field gives an expression, a condition for a predicate and a field of the return codec otherwise, nullable when the receiver is. The reviewer reads one type, one run-time function, their tests, and the instructions for the four things that stop compiling.

## Scope

**In:**

- `sql-orm-client`: `QueryOperationMethod`, `FieldOperations`, `CodecOperations` and the helper types only they use; `createExtensionMethodFactory`; `createScalarFieldAccessor`, as far as needed to build a result with the same code.
- Tests: type tests of both result kinds on a nullable and a non-null field; unit tests of the run-time result; one Postgres integration file. The existing assertions in `test/integration/test/sql-orm-client/extension-operations.test-d.ts` that name `ComparisonMethods<...>` or `AnyExpression` change.
- The sentences of the ORM client's README that describe what an operation on a field returns.
- Upgrade instructions (`app` and `extension`), regenerated `api.txt`, records in `api-breaks.json`.
- An operation result as an update value (operator, 2026-12-08). The callback form of `updateAll` is on main since slice 4, and a value position accepts an expression whose codec, nullability and enum fit the field (project spec, decision 4), so `updateAll((p) => ({ title: p.title.fullTextHeadline(q) }))` is expected to compile with no source change. This slice tests it: type tests that a value result is accepted by a field of its codec when its nullability fits, that a nullable result is rejected by a field that is not nullable, and that a result of another codec is rejected; and one Postgres integration test that the update stores the operation's value. The value-position types and the update's run-time path are not edited.

**Out:**

- `ComparisonMethodFns`, `COMPARISON_METHODS_META` and their factories: slice 2. This slice does not edit them.
- The result of `fns.<operation>(...)` in an ORM callback (`OrmOperation`, `OrmFunctionResult`): it stays an expression with `asc()` and `desc()`. Slice 10 changes `OrmOperation`.
- The type function of decision 12 and its precedence over the rule of decision 18: slices 9 and 10.
- Relation conditions and the removal of the ORM's wrapper of `fns.and` and `fns.or`: slice 8.
- A numeric operation result as an update value (`p.views.add(1)`), and an operation result as an update value on MySQL and SQLite: slice 10.
- Any change to an operation's declaration, in the Postgres target, pgvector or postgis.
- The amendments of ADR 203 and ADR 206: project close-out.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
|---|---|---|
| The type refers to itself: `fullTextHeadline` on a text field returns a text field, which has `fullTextHeadline` | Stop and ask the operator if any package reports "Type instantiation is excessively deep" or the typecheck time of a dependent package grows noticeably | Do not cut the chain at a fixed depth or drop the operations from a result to make it compile. |
| An operation whose declared return codec is not among the contract's codecs | The result is an expression with `isNull` and `isNotNull`, the methods it has today, and no operations | No other handling. |
| A call that compiles in the last release and does not compile after the change, other than the four kinds under "What stops compiling" | Stop and ask the operator | The project spec assumes nothing else stops compiling. |
| Only Postgres stacks register operations that are called as a method on a field (the Postgres target, pgvector, postgis). The numeric operations slice 9 added to the Postgres, SQLite and MySQL targets are expected to be `fns` functions only until slice 10 | Tests run on Postgres. The implementer checks the expectation after the rebase and reports if a numeric operation is a field method | No test contract is invented for the other two. |
| pgvector's `nearest` collection method reads `asc()` and `lt()` from the result of `cosineDistance` | Its tests are part of the gate | The result keeps both. |
| `cursor()` and `distinctOn()` refuse an order by an operation result | Unchanged | They read the order item's node. |
| An argument that is nullable, such as `p.location.distance(p.other)` with a nullable `other` on a non-null field | Typed not nullable, as decision 18 states | Not handled here. |
| Slice 2 edited the same two files in the comparison declarations and merged first | Keep the edit of `createScalarFieldAccessor` as small as the reuse allows; no comparison declaration or factory of slice 2 changes | This slice landed second, so its rebase resolves the conflicts. |
| `pnpm api:compat` could not install the last release on this machine in slice 1 and in dispatch 3 | Try it again after the rebase; if it cannot run, say so in the report | The records then come from the `API compatibility` job of the pull request. |
| Two tests in `test/integration/test/contract-builder.test.ts` failed on `0deb4904c360a` with `InvariantError: The stack registers no codec with the boolean trait` | Run the file on `origin/main` after the rebase | They are an accepted failure only if they still fail on `origin/main`. |

## Slice-specific done conditions

- [ ] Type tests show, on a Postgres contract: a predicate operation on a non-null field is `Expression<{ codecId: 'pg/bool@1'; nullable: false }>` and on a nullable field the same with `nullable: true`; a value operation is the `CodecField` of its return codec with the same two nullabilities; an operation called on a result compiles; a predicate result is accepted by `where`, the exported `and`, `or` and `not`, and `fns.and`; `.not()` on a predicate result is a compile error. The nullability tests fail when the rule is replaced by a constant.
- [ ] Unit tests show the run-time `returnType` of both kinds on a nullable and a non-null field, that a value result has `buildAst`, the comparison methods of its return codec and the operations registered for it, and that a predicate result has no methods.
- [ ] A Postgres integration test runs a query whose `where` calls an operation on an operation result, and one that passes a predicate result on a nullable field to `fns.and`.
- [ ] Type tests and unit tests show that a comparison on a value result is a typed condition of the contract's boolean codec, nullable when the result is, and that `where` refuses a value result.
- [ ] Type tests show a value result as the value of a field in the `updateAll` callback: accepted when codec and nullability fit, rejected when it is nullable and the field is not, rejected when the codec differs. A Postgres integration test shows the stored value.
- [ ] `pnpm api:check` passes, and `pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD` passes.
- [ ] The integration tests of the ORM client (`test/integration/test/sql-orm-client`) have been run locally by path, and every failure in them also fails on `origin/main`. The whole integration suite is not run locally (operator, 2026-12-08); the repository's rule and a hook in the worktree say the same. The brief that started this slice asked for a local run of the whole suite, and this condition said so until then.
- [ ] The diff against `origin/main` is under 1,000 hand-written changed lines, outside `projects/`, the generated `api.txt` and the `api-breaks.json` files.

## Size

The plan estimates 500 changed lines. This spec's estimate, outside `projects/` and the generated `api.txt`: source 150, tests 280, README 15, upgrade instructions 80, together about 525. The records in `api-breaks.json` come on top and are counted separately (operator decision of 2026-12-02); their number is known only when the compatibility check has run.

## Open questions

None. Four points in this spec are not stated in the project spec. The operator decided them on 2026-12-02:

1. The type of a value result is the exported `CodecField`, so its comparison methods take the return codec's input type and, on a nullable result, `null`.
2. The type of a predicate result names the codec the operation declared, which is also its run-time codec id. The alternative, `FunctionCondition<CT, N>` with the contract's boolean codec, was not chosen.
3. Until slice 2 merges, the ORM's `where` accepts a value result, which Postgres refuses. Slice 2 merged before this slice, so this never reaches main.
4. The records in `api-breaks.json` do not count toward the limit of 1,000 changed lines. After each dispatch two numbers are reported: the changed lines without those files, and with them.

The operator decided three more on 2026-12-08; the third is stated at the end of "What stops compiling": a value result annotated by hand with its old `ComparisonMethods<...>` type stops compiling and gets no upgrade entry.

5. The break of an inferred variable or array type is accepted and documented in this slice's upgrade instructions, as the fourth kind under "What stops compiling". Not chosen: accepting it without an entry, and stopping the slice while decisions 16 to 18 are reconsidered.
6. This slice tests an operation result as an update value, as "In" under "Scope" states. Until the rebase this spec left it to "slice 4 and later"; slice 4 has merged, the plan entry of this slice hands over "operation results that can be chained and used as values", and no other slice of the plan names the test.

## References

- Project spec: [`../../spec.md`](../../spec.md), decisions 5, 17 and 18.
- Project plan: [`../../plan.md`](../../plan.md), slice 3.
- Slice 1: [`../fns-conditions/spec.md`](../fns-conditions/spec.md), the condition type this slice returns.
- [ADR 203](../../../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md) and [ADR 206](../../../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md), which describe the result this slice replaces.
- [`docs/Public API Compatibility.md`](../../../../docs/Public%20API%20Compatibility.md) and [`upgrade-instructions/README.md`](../../../../upgrade-instructions/README.md).
- Linear: none, by the operator's choice.
