# Slice: operation-results

Parent project `projects/orm-update-expressions/`, slice 3 of its plan. This slice implements decisions 5 and 18 of the project spec, and the part of decision 17 that concerns a predicate operation called on a field.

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
- The comparison methods of a result are those of a field. Until slice 2 merges they return a node, as a field's do.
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

Decision 17 accepts both, and the upgrade instructions name both.

A value result keeps compiling everywhere, also where it is annotated with the `ComparisonMethods<...>` type it had: the new type has every method of the old one, with parameters that accept more. The first version of this spec listed such an annotation as a third kind that stops compiling. A type test in dispatch 3 showed that it compiles, and the entry was removed on 2026-12-02.

### `fns.and` and `fns.or` with predicate results

A predicate result is a typed operand, so `fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q))` on non-null fields is typed `nullable: false`. On the base, after slice 1, it is typed `nullable: true`, because a node operand counts as nullable. In the last release (`v8.0.0-rc.26`) `fns.and` returns `nullable: boolean` whatever its operands are, so no released code can depend on `nullable: true` there, and the upgrade instructions have no entry for it.

### What starts compiling until slice 2 merges

Slice 1 left the ORM's `where`, its relation filters and the exported `and`, `or` and `not` accepting an expression of any codec. A value result is an expression after this slice, so `where((p) => p.title.fullTextRank(q))` compiles where it is a compile error today, and Postgres refuses the query. Slice 2 narrows those types to the contract's boolean codec, which makes it a compile error again.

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

One statement, applied in the type of an operation method and in the function that builds it: calling an operation on a field gives an expression, a condition for a predicate and a field of the return codec otherwise, nullable when the receiver is. The reviewer reads one type, one run-time function, their tests, and the instructions for the two things that stop compiling.

## Scope

**In:**

- `sql-orm-client`: `QueryOperationMethod`, `FieldOperations`, `CodecOperations` and the helper types only they use; `createExtensionMethodFactory`; `createScalarFieldAccessor`, as far as needed to build a result with the same code.
- Tests: type tests of both result kinds on a nullable and a non-null field; unit tests of the run-time result; one Postgres integration file. The existing assertions in `test/integration/test/sql-orm-client/extension-operations.test-d.ts` that name `ComparisonMethods<...>` or `AnyExpression` change.
- The sentences of the ORM client's README that describe what an operation on a field returns.
- Upgrade instructions (`app` and `extension`), regenerated `api.txt`, records in `api-breaks.json`.

**Out:**

- `ComparisonMethodFns`, `COMPARISON_METHODS_META` and their factories: slice 2. This slice does not edit them.
- The result of `fns.<operation>(...)` in an ORM callback (`OrmOperation`, `OrmFunctionResult`): it stays an expression with `asc()` and `desc()`. Slice 10 changes `OrmOperation`.
- The type function of decision 12 and its precedence over the rule of decision 18: slices 9 and 10.
- Relation conditions and the removal of the ORM's wrapper of `fns.and` and `fns.or`: slice 8.
- An operation result as an update value: slice 4 and later.
- Any change to an operation's declaration, in the Postgres target, pgvector or postgis.
- The amendments of ADR 203 and ADR 206: project close-out.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
|---|---|---|
| The type refers to itself: `fullTextHeadline` on a text field returns a text field, which has `fullTextHeadline` | Stop and ask the operator if any package reports "Type instantiation is excessively deep" or the typecheck time of a dependent package grows noticeably | Do not cut the chain at a fixed depth or drop the operations from a result to make it compile. |
| An operation whose declared return codec is not among the contract's codecs | The result is an expression with `isNull` and `isNotNull`, the methods it has today, and no operations | No other handling. |
| A call that compiles today and does not compile after the change, other than the two kinds under "What stops compiling" | Stop and ask the operator | The project spec assumes nothing else stops compiling. |
| Only Postgres stacks register operations (the Postgres target, pgvector, postgis); the MySQL and SQLite targets register none | Tests run on Postgres | No test contract is invented for the other two. |
| pgvector's `nearest` collection method reads `asc()` and `lt()` from the result of `cosineDistance` | Its tests are part of the gate | The result keeps both. |
| `cursor()` and `distinctOn()` refuse an order by an operation result | Unchanged | They read the order item's node. |
| An argument that is nullable, such as `p.location.distance(p.other)` with a nullable `other` on a non-null field | Typed not nullable, as decision 18 states | Not handled here. |
| Slice 2 edits the same two files in the comparison declarations, in another worktree | Keep the edit of `createScalarFieldAccessor` as small as the reuse allows | The two branches are merged by whoever lands second. |
| `pnpm api:compat` could not install the last release on this machine in slice 1 | Try it; if it cannot run, say so in the report | The records then come from the `API compatibility` job of the pull request, which cannot be opened before 31296 has merged. |
| Two tests in `test/integration/test/contract-builder.test.ts` fail on the base with `InvariantError: The stack registers no codec with the boolean trait` | Not fixed here | The session of slice 1 fixes the test stub. |

## Slice-specific done conditions

- [ ] Type tests show, on a Postgres contract: a predicate operation on a non-null field is `Expression<{ codecId: 'pg/bool@1'; nullable: false }>` and on a nullable field the same with `nullable: true`; a value operation is the `CodecField` of its return codec with the same two nullabilities; an operation called on a result compiles; a predicate result is accepted by `where`, the exported `and`, `or` and `not`, and `fns.and`; `.not()` on a predicate result is a compile error. The nullability tests fail when the rule is replaced by a constant.
- [ ] Unit tests show the run-time `returnType` of both kinds on a nullable and a non-null field, that a value result has `buildAst`, the comparison methods of its return codec and the operations registered for it, and that a predicate result has no methods.
- [ ] A Postgres integration test runs a query whose `where` calls an operation on an operation result, and one that passes a predicate result on a nullable field to `fns.and`.
- [ ] `pnpm api:check` passes, and `pnpm check:upgrade-coverage --mode pr --prev 0deb4904c360a --head HEAD` passes. After the rebase onto `origin/main` the base of the second command is `origin/main`.
- [ ] The whole integration suite has been run locally, and its only failures are the two from the base named above.
- [ ] The diff against `0deb4904c360a` is under 1,000 hand-written changed lines, outside `projects/`, the generated `api.txt` and the `api-breaks.json` files.

## Size

The plan estimates 500 changed lines. This spec's estimate, outside `projects/` and the generated `api.txt`: source 150, tests 280, README 15, upgrade instructions 80, together about 525. The records in `api-breaks.json` come on top and are counted separately (operator decision of 2026-12-02); their number is known only when the compatibility check has run.

## Open questions

None. Four points in this spec are not stated in the project spec. The operator decided them on 2026-12-02:

1. The type of a value result is the exported `CodecField`, so its comparison methods take the return codec's input type and, on a nullable result, `null`.
2. The type of a predicate result names the codec the operation declared, which is also its run-time codec id. The alternative, `FunctionCondition<CT, N>` with the contract's boolean codec, was not chosen.
3. Until slice 2 merges, the ORM's `where` accepts a value result, which Postgres refuses.
4. The records in `api-breaks.json` do not count toward the limit of 1,000 changed lines. After each dispatch two numbers are reported: the changed lines without those files, and with them.

## References

- Project spec: [`../../spec.md`](../../spec.md), decisions 5, 17 and 18.
- Project plan: [`../../plan.md`](../../plan.md), slice 3.
- Slice 1: [`../fns-conditions/spec.md`](../fns-conditions/spec.md), the condition type this slice returns.
- [ADR 203](../../../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md) and [ADR 206](../../../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md), which describe the result this slice replaces.
- [`docs/Public API Compatibility.md`](../../../../docs/Public%20API%20Compatibility.md) and [`upgrade-instructions/README.md`](../../../../upgrade-instructions/README.md).
- Linear: none, by the operator's choice.
