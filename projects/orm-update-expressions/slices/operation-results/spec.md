# Slice: operation-results

Parent project `projects/orm-update-expressions/`, slice 3 of its plan. This slice implements decisions 5 and 18 of the project spec, and decision 17 for every condition except a relation's `some`, `every` and `none` and the comparisons of `having`.

**Widened on 2026-12-10.** Until then this slice made a predicate operation return an expression without methods, and pull request 31404 was opened with that design. In the walkthrough of that pull request the operator decided that a condition is a Boolean field (decision 17 as amended), that this slice delivers it for every condition named above, in the same pull request, and that the limit of 1,000 changed lines does not apply to it. The section "Every condition is a Boolean field" states the design. Where an earlier section says "typed condition" or names `Expression<{ codecId: 'pg/bool@1'; ... }>` as the type of a condition, the section "Every condition is a Boolean field" takes precedence.

**Base, since 2026-12-08:** `origin/main`. The slice was written on slice 1's branch at `0deb4904c360a`. Slice 1 (pull request 31296) merged on 2026-12-02 and was released in `v8.0.0-rc.27`; the last release is `v8.0.0-rc.28`. Slice 2 (`field-conditions`, pull request 31353) and slices 4, 5 and 9 merged after that release. The section "After the rebase onto main" lists what that changes in this slice.

## At a glance

```ts
// Postgres contract. Post: title pg/text@1 not null; subtitle pg/text@1 nullable; embedding pg/vector@1 nullable.
db.Post.where((p, { fns }) => {
  p.title.ilike('%orm%');          // CodecField<Contract, 'pg/bool@1', false>
  p.subtitle.ilike('%orm%');       // CodecField<Contract, 'pg/bool@1', true>
  p.title.fullTextRank(q);         // CodecField<Contract, 'pg/float4@1', false>
  p.embedding.cosineDistance(v);   // CodecField<Contract, 'pg/float8@1', true>

  p.title.fullTextHeadline(q).ilike('%<b>%');   // an operation called on an operation result
  fns.gt(p.title.fullTextRank(q), 0.1);         // an operation result as an argument of fns

  p.views.gt(10).isNull();                      // a comparison on a condition
  p.title.ilike('%orm%').eq(false);
  fns.eq(p.id, 1).eq(false);                    // a condition from fns
  return fns.and(p.title.ilike('%orm%'), p.title.fullTextRank(q).gt(0.1));
});
db.Post.orderBy((p) => p.title.fullTextRank(q).desc());   // as today
```

Today `p.title.ilike(...)` returns a syntax-tree node (`AnyExpression`), and `p.title.fullTextRank(q)` returns an object that has comparison methods only: no `buildAst`, no `returnType`, no operations. Both are typed as if the field were never `NULL`.

The snippet is illustrative. The implementer re-verifies each line against the shipped code before a test or a document uses it.

## Chosen design

### The type of an operation method

`QueryOperationMethod` in [`types.ts`](../../../../packages/3-extensions/sql-orm-client/src/types.ts) receives the contract and the nullability of the receiver in addition to the operation. The parameters of the method do not change: the first parameter of `impl` is dropped and the rest are forwarded, and for an overloaded `impl` the last two overloads are read.

The result:

| Declared return codec | Result type |
|---|---|
| any codec of the contract, the boolean codec among them | `CodecField<TContract, ReturnCodecId, N>`, the exported type of a field with that codec |

`N` is `false` when the receiver is typed `nullable: false` and the declared return type is `nullable: false`. In every other case, including a wide `boolean` on either side, it is `true`. An operation whose `impl` has one overload for operands that cannot be null and a last one for the rest, as every operation that is null for a null operand has since #31557, gives a method with both on a field that cannot be null. There `N` is `true` when an argument can be null (decision 18).

- `CodecField` already is the expression protocol, the comparison methods chosen by the codec's traits, and the operations registered for the codec. Its operations go through the same `QueryOperationMethod`, so the result of an operation on a result is again a `CodecField` or a condition.
- `FieldOperations` passes the field's nullability, `CodecOperations` passes the `Nullable` parameter of `CodecField` and `CodecListField`.
- A predicate result is the field of its declared codec, so it has the comparison methods and the operations of the boolean codec (decision 17). The type has no case for the `boolean` trait.
- The result names the declared codec, not `BooleanCodecId<CT>`. Every predicate operation in this repository declares `pg/bool@1` and is registered on Postgres stacks only, so on those contracts it is the Boolean field, and `fns.and` and `fns.or` accept it.
- The comparison methods of a result are those of a field, so a comparison on a result is a Boolean field: `p.subtitle.fullTextRank(q).gt(0.1)` is `CodecField<Contract, 'pg/bool@1', true>`, nullable by slice 2's table with the result in the place of the field.
- No operation result uses the node form of the comparison methods (`UntypedComparisonMethodFns`). After this slice only `having` uses it, which slice 12 changes.
- Consequence: the comparison methods of a result take the return codec's input type, as a field's do. Today they take its output type. The two are the same type for every codec an operation in this repository returns (`pg/float4@1`, `pg/float8@1`, `pg/text@1`).
- Consequence: the comparison methods of a nullable result accept `null`, as a nullable field's do.

### Run time

`createExtensionMethodFactory` in [`model-accessor.ts`](../../../../packages/3-extensions/sql-orm-client/src/model-accessor.ts) builds every result with the function that builds a scalar field's accessor. It has no case for the `boolean` trait.

- `buildAst()` returns the node the operation's implementation built. The node is not changed.
- `returnType.codecId` is the codec id the implementation declared.
- `returnType.nullable` is `true` when the receiver's `returnType.nullable` or the implementation's is, so the value agrees with the type.
- The result is built by the function that builds a scalar field's accessor, given the node in place of a column: the comparison methods for the return codec's traits and the operations registered for the return codec. Those operations are built the same way, so a result of a result has them too.

Every position that takes a callback's condition already turns an expression into its node (`whereArgOf` and `conditionExpr` in `filters.ts`, `asFunctionArgument` in `callback-tools.ts`), so a predicate result is accepted wherever it is today.

### Every condition is a Boolean field

A Boolean field is `CodecField<TContract, B, N>`, where `B` is the contract's boolean codec (`BooleanCodecId<ExtractCodecTypes<TContract>>`). It is an expression of that codec, so every position that accepts a condition today accepts it, and so does a boolean column in an update. The table lists what returns one after this slice.

| Written as | Before this slice's widening | After |
|---|---|---|
| a predicate operation on a field, `p.title.ilike('%x%')` | expression without methods | Boolean field |
| a field comparison, `p.views.gt(10)`, `p.title.isNull()` | expression without methods (slice 2) | Boolean field |
| a comparison on an operation result or on a condition, `p.title.fullTextRank(q).gt(0.1)`, `p.views.gt(10).isNull()` | expression without methods; the second did not compile | Boolean field |
| `fns.eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `exists`, `notExists` in an ORM callback | expression without methods (slice 1) | Boolean field |
| `fns.and`, `fns.or` in an ORM callback | expression without methods | Boolean field |
| a registered operation called through `fns` whose result has the boolean codec, `fns.ilike(p.title, '%x%')` | expression without methods | Boolean field |
| `fns.raw` in an ORM callback with the boolean codec as its declared result | expression with `asc()` and `desc()` | Boolean field that keeps `asc()` and `desc()` (operator, 2026-12-11). `pg/bool@1` has no `order` trait, so the Boolean field alone would lose both and `orderBy` with a raw boolean expression would stop compiling |
| the exported `and`, `or`, `not` with field operands | expression without methods | expression without methods, see below |
| a relation's `some`, `every`, `none` | node | node (slice 8) |
| a comparison in `having` | node | node (slice 12) |

The nullability of each is what it is today (decision 16 and slice 2's table). Only the type that carries it changes.

**Comparison methods.** They stay built into the ORM client (operator, 2026-12-10). `conditionMethod` builds its result with the function that builds a scalar field's accessor, given the comparison's node, the context's boolean codec and the nullability it computes today. In the types, `ComparisonMethods` and the types it is built from take the contract in the place of the condition codec id: with a contract a method returns `CodecField<TContract, B, N>`, without one (`never`) it returns a node, which only `having` uses. `FieldCondition` is that conditional.

**`fns` in an ORM callback.** At run time `createOrmFunctions` passes the result of every function except `raw` through one step that turns an expression of the boolean codec into a Boolean field and gives every other expression `asc()` and `desc()`, as today. The result of `fns.raw` keeps `asc()` and `desc()` for every codec; when its declared codec is the boolean codec it is a Boolean field that also has those two, typed `CodecField<TContract, B, N> & Orderable`. In the types:

- `OrmFunctionsOf` takes the contract as a third parameter. `OrmFunctions<TContract>` passes it.
- `fns.and`, `fns.or` and a registered operation with a boolean result return `CodecField<TContract, B, N>`.
- The comparison functions are declared in the relational core ([`functions.ts`](../../../../packages/2-sql-family/4-lanes/relational-core/src/functions.ts)), in the signatures `Equality`, `Comparison`, `MembershipTest`, `exists` and `notExists` of `BuiltinFunctions`. Each returns `FunctionCondition<CT, N>` with a computed `N`. The operator decided on 2026-12-10 that the core changes: `BuiltinFunctions` takes a second type parameter that names the condition type for each of the two nullabilities, and every one of those signatures returns the member its computed nullability selects. The parameter defaults to `FunctionCondition<CT, true>` and `FunctionCondition<CT, false>`, so `Functions` and the SQL query builder have the types they have today. The ORM passes the two Boolean field types. `Logical` (`and`, `or`) needs no change in the core, because the ORM replaces both.

**The exported `and`, `or` and `not`** ([`filters.ts`](../../../../packages/3-extensions/sql-orm-client/src/filters.ts)). They do not change (operator, 2026-12-22). They have no contract and no execution context, so with expression operands they return the expression of the operands' codec without methods, in their types and at run time, as in the last release. With a node operand or no operand they return a node.

- They accept Boolean fields as operands, because a Boolean field is an expression of the boolean codec.
- A method on their result does not compile: `not(p.views.gt(10)).isNull()`, `and(a, b).eq(false)`. For `and` and `or` the same is written with `fns.and` and `fns.or`, which return Boolean fields. For `not` there is no such form until a `fns.not` exists (slice 13 decides).
- Tried and withdrawn in dispatch 8: a result built from the first operand that is a field. At run time it needed a property on every field that is not enumerable. In the types the contract has to be read from the operand, and no property of a field has the contract as its type: a member keyed by a unique symbol cannot be written into an application's declaration file (`examples/prisma-8-demo` failed with TS4058 and TS4023), and TypeScript does not infer the contract from the return type of `isNull()`. Not tried: a type-only member with a string name; reading the last overload of `eq`; retyping the three functions in each target's facade.
- Recorded on 2026-12-11 and left to slice 13: `and(p.views, p.likes)` compiles since slice 2.

**What a condition gains.** `p.views.gt(10).isNull()`, `p.title.ilike('%x%').eq(false)` and `fns.eq(p.id, 1).eq(false)` compile and are sent as written, for example `WHERE ("posts"."views" > $1) IS NULL`. A condition has `asc()` and `desc()` only when the boolean codec has the `order` trait. `pg/bool@1` does not, so on Postgres a condition has `eq`, `neq`, `in`, `notIn`, `isNull` and `isNotNull` and no ordering methods (found in dispatch 6).

**What does not change.** `Condition<Contract>`, `WhereCallbackResult<Contract>` and what `where`, the relation filters, `fns.and` and `fns.or` accept. The SQL a query sends. `returnType.codecId` and `returnType.nullable` of every condition.

**Run-time cost.** A comparison builds a field accessor where it built one object. The spike measured no change in type-check cost: the ORM client's typecheck had 3,965,743 instantiations against 3,983,338 on the pull request's head, and `prisma-8-demo` 1.3% more. If a benchmark or a test in the repository shows a slowdown the implementer can measure, it is reported, not fixed by a different design.

The spike is the local branch `spike/conditions-as-boolean-fields` (three commits on `7c7a68bd71b12`, never pushed). It has the predicate operations, the comparison methods, `fns.and`, `fns.or` and the registered operations of `fns`, without tests. It kept the condition codec id and added the contract as a seventh parameter; this slice replaces the fifth. It has neither the core change nor the exported functions.

### What stops compiling

- A node method called on a predicate result, such as `p.title.ilike('%x%').not()`. It is written `not(p.title.ilike('%x%'))` with the exported `not`.
- A predicate result used as a node: assigned to a variable, parameter or return type annotated `AnyExpression`, or cast to a node class, as in `p.title.ilike('%x%') as OperationExpr`. The node is `p.title.ilike('%x%').buildAst()`.

- A comparison on a value result used as a node, such as `p.title.fullTextRank(q).gt(0.1).not()` or an annotation of it as `AnyExpression`. In the last release it is a node; after this slice it is a Boolean field, as a field's comparison is. The rewrites are the two above.
- A variable or an array whose type TypeScript inferred from one condition and that later receives a condition of another type (operator, 2026-12-08). In the last release every condition is an `AnyExpression`, so `const conds = [p.title.ilike('%a%')]; conds.push(p.subtitle.ilike('%b%'))` compiles. After this slice the array's element type is `CodecField<Contract, 'pg/bool@1', false>`, and it refuses a condition that is nullable and one that is a node, such as a relation filter. The variable is annotated `Condition<Contract>`, the array `Condition<Contract>[]`. A list written in one array literal, a ternary and an array that starts empty keep compiling. Slice 2 made the same break for field comparisons and its upgrade instructions do not name it, so the entry of this slice names both kinds of condition.

Decision 17 accepts the first three, and the upgrade instructions name all four.

The widening adds no fifth kind for an application: in the spike every package and example compiled, and only tests that assert an exact condition type or an exact list of keys failed (42 type assertions and 10 unit tests). The last release (`v8.0.0-rc.28`) has slice 1's `fns` conditions as expressions without methods. A Boolean field is assignable to that type, so an annotation `FunctionCondition<...>` or `Expression<{ codecId: 'pg/bool@1'; ... }>` on a condition keeps compiling. A variable whose type TypeScript inferred from an `fns` condition and that later receives an expression without methods is refused; it is the fourth kind, and the entry names `fns` conditions too. If the implementer finds a call that compiled in the last release and stops compiling for another reason, they stop and report.

`ComparisonMethods` is exported and its fifth type parameter changes from the condition codec id to the contract. The operator's ruling of 2026-12-08 covers it: the type is not meant to be written by hand, and the upgrade instructions do not name the change. The break record, if the compatibility check asks for one, says so.

One more thing stops compiling and has no entry in the upgrade instructions (operator, 2026-12-08): a value result annotated by hand with the `ComparisonMethods<...>` type it has in the last release, as in `const rank: ComparisonMethods<number, 'equality' | 'order' | 'numeric'> = p.title.fullTextRank(q)`. The annotation names comparison methods that return nodes, and the methods of a result return Boolean fields. The operator's reason: that type was never meant to be written by hand. The upgrade instructions neither name this as a break nor say that such an annotation keeps compiling. On slice 1's base it compiled, and the instructions of dispatch 3 said so; that sentence is removed.

### `fns.and` and `fns.or` with predicate results

A predicate result is a typed operand, so `fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q))` on non-null fields is typed `nullable: false`, as a Boolean field. In the last release (`v8.0.0-rc.28`, which has slice 1) it is typed `nullable: true`, because a node operand counts as nullable. The upgrade instructions say so in one entry, as slice 2's `fns-and-or-typed-by-comparisons` does for a field comparison. Until 2026-12-08 this spec said no entry was needed, because the last release then was `v8.0.0-rc.26`, in which `fns.and` returns `nullable: boolean`.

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
| `ModelAccessor`, `VariantAwareModelAccessor` and every export whose type contains one | an operation method returns `CodecField` of its declared codec; a comparison method returns the Boolean field |
| `CodecField`, `CodecListField` | the same for their operation and comparison methods, with the nullability of their `Nullable` parameter |
| `ComparisonMethods`, `ComparisonMethodFns` | the fifth type parameter is the contract, not the condition codec id |
| `OrmFunctions`, `OrmFunctionsOf`, `OrmLogicalFunction`, `ModelCallbackTools` | conditions are Boolean fields; `OrmFunctionsOf` and `OrmLogicalFunction` take the contract |
| `./builder/types`: `Functions`, through `BuiltinFunctions` | `BuiltinFunctions` takes the condition types as a second parameter with a default; `Functions` resolves to the same types as before |

The list of records comes from the output of the check, not from this table. Slice 1 needed 345 lines of records for a change of the same kind.

## Contract impact

None. `contract.json` and `contract.d.ts` do not change.

## Adapter impact

None. No operation is redeclared, and no target, adapter or extension package changes. The relational core changes in types only (`BuiltinFunctions` and the signatures it names); nothing it does at run time changes.

## ADR pointer

The project's close-out amends ADR 203 and ADR 206, which say that the ORM returns a comparison-methods object for a non-predicate operation. This slice writes no ADR.

## Coherence rationale

One statement: whatever an ORM callback builds from a field is a field of its codec, nullable by the rules that exist, and a condition is the field of the boolean codec. It is applied in three places: the type and the factory of an operation method, the comparison methods, and the ORM's `fns`. The exported `and`, `or` and `not` are not changed. The reviewer reads those, the one type parameter added in the relational core, their tests, and the instructions for the four things that stop compiling. The operator chose one pull request over two on 2026-12-10: the first half alone leaves an array inferred from a predicate result refusing a field comparison.

## Scope

**In:**

- `sql-orm-client`: `QueryOperationMethod`, `FieldOperations`, `CodecOperations` and the helper types only they use; `createExtensionMethodFactory`; `createScalarFieldAccessor`.
- `sql-orm-client`, since the widening: `ComparisonMethods`, `ComparisonMethodFns`, `FieldCondition` and the types between them; `conditionMethod`; `OrmFunctionsOf`, `OrmFunctionResult`, `OrmOperation` as far as a boolean result is concerned, `OrmLogicalFunction`, the type of `fns.raw`'s result for the boolean codec; `createOrmFunctions`.
- `relational-core`: the second type parameter of `BuiltinFunctions` and the return types of `Equality`, `Comparison`, `MembershipTest`, `exists` and `notExists`. Nothing else in the core, and no change under `packages/2-sql-family/4-lanes/sql-builder` except a test added to show its types are the same.
- Tests: type tests of both result kinds on a nullable and a non-null field; unit tests of the run-time result; one Postgres integration file. The existing assertions that name an exact condition type, an exact `returnType` or the exact keys of a condition are rewritten to state the new type or value in full; none is weakened to a looser matcher.
- The sentences of the ORM client's README that describe what an operation, a comparison and `fns` return, and that the exported `and`, `or` and `not` return an expression without methods.
- Upgrade instructions (`app` and `extension`) of this slice and of slice 2 (`upgrade-instructions/pending/field-conditions/`), which ship in the same release and describe a field comparison as an expression without methods; regenerated `api.txt`; records in `api-breaks.json`.
- An operation result as an update value (operator, 2026-12-08). The callback form of `updateAll` is on main since slice 4, and a value position accepts an expression whose codec, nullability and enum fit the field (project spec, decision 4), so `updateAll((p) => ({ title: p.title.fullTextHeadline(q) }))` is expected to compile with no source change. This slice tests it: type tests that a value result is accepted by a field of its codec when its nullability fits, that a nullable result is rejected by a field that is not nullable, and that a result of another codec is rejected; and one Postgres integration test that the update stores the operation's value. The value-position types and the update's run-time path are not edited.

**Out:**

- `COMPARISON_METHODS_META`: which comparison methods exist, their traits and the nodes they build do not change. The comparison methods are not turned into operations of a target (operator, 2026-12-10).
- The result of `fns.<operation>(...)` in an ORM callback when its codec is not the boolean codec: it stays an expression with `asc()` and `desc()`. Slice 10 changes `OrmOperation`.
- A `fns.not`. The exported `not` is the only one (project spec, decision 17).
- What the exported `and`, `or` and `not` accept, and their result for operands that are not boolean: slice 13.
- The type function of decision 12 and its precedence over the rule of decision 18: slices 9 and 10.
- Relation conditions and the removal of the ORM's wrapper of `fns.and` and `fns.or`: slice 8. The comparisons of `having`: slice 12.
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
| An argument that is nullable, such as `p.location.distance(p.other)` with a nullable `other` on a non-null field | Typed nullable, from the operation's own overloads (decision 18) | Added after #31557, which gave each operation those overloads. |
| The Boolean field refers to itself through every comparison method, and every field refers to it | Stop and ask the operator if any package reports "Type instantiation is excessively deep" or the typecheck time of a dependent package grows noticeably | The spike measured no growth. |
| An open pull request (31356) redeclares `ilike`, the pgvector and the postgis operations with a generic `impl`. On this branch such an `impl` gives a method whose result is `never` | Not handled here. Nothing in this slice reads a generic `impl` differently | It is decided before 31356 merges; decision 12 and slice 10 plan the `method` signature. |
| `OrmFunctionsOf<CT, OT>` is used without a contract in `test/integration/test/sql-orm-client/fns-parity.test-d.ts` | The contract parameter has a default under which conditions are expressions without methods, as in the spike, unless every use can pass a contract | The implementer reports which. |
| A contract whose boolean codec lacks the `equality` or the `order` trait | The Boolean field has the comparison methods the codec's traits give, and `isNull` and `isNotNull` | No test contract is invented for it. |
| `pnpm api:compat` could not install the last release on this machine in slice 1 and in dispatch 3 | Try it again after the rebase; if it cannot run, say so in the report | The records then come from the `API compatibility` job of the pull request. |
| Main refuses `undefined` in comparisons, parameters and callback conditions since pull request 31518, inside the functions this slice changes | Every check is kept. A field built from a node has the `place` of the field or the `fns` it was built from, so a comparison on a condition or on an operation result checks its operands too (operator, 2026-12-22) | `filters.ts` is main's file. |
| Two tests in `test/integration/test/contract-builder.test.ts` failed on `0deb4904c360a` with `InvariantError: The stack registers no codec with the boolean trait` | Run the file on `origin/main` after the rebase | They are an accepted failure only if they still fail on `origin/main`. |

## Slice-specific done conditions

- [ ] Type tests show, on a Postgres contract: a predicate operation on a non-null field is `CodecField<Contract, 'pg/bool@1', false>` and on a nullable field the same with `true`; a value operation is the `CodecField` of its return codec with the same two nullabilities; an operation called on a result compiles; a predicate result is accepted by `where`, the exported `and`, `or` and `not`, and `fns.and`; `.not()` on a predicate result is a compile error. The nullability tests fail when the rule is replaced by a constant.
- [ ] Unit tests show the run-time `returnType` of both kinds on a nullable and a non-null field, and that a result of either kind has `buildAst`, the comparison methods of its return codec and the operations registered for it.
- [ ] Type tests show the exact Boolean field type, for a nullable and a non-null case each, of: a field comparison; `isNull()`; a comparison on a condition; `fns.eq`, `fns.gt`, `fns.in` and `fns.exists`; `fns.and`; a registered operation with a boolean result called through `fns`; `fns.raw` with the boolean codec, which also has `asc()` and `desc()`. Type tests show that the exported `and`, `or` and `not` with Boolean field operands return the expression of the boolean codec without methods, and that a method called on that result is a compile error. Where the ORM client has a type-test contract for SQLite or MySQL, a field comparison and `fns.eq` are also shown there, with that target's boolean codec.
- [ ] Type tests show that a relation's `some()` and a comparison in `having` are still nodes, and that the exported `and` with a node operand returns a node.
- [ ] A type test in `sql-builder` or `relational-core` shows that `fns.eq`, `fns.in` and `fns.exists` of the SQL query builder return exactly `FunctionCondition<CT, N>`, and no existing test under `packages/2-sql-family` is changed.
- [ ] Unit tests show that the run-time value of each of those is built as a field: it has the comparison methods and the operations of the boolean codec, and its `returnType` is what it was. They show that the exported `and` with a node operand returns a node, and with Boolean field operands returns an expression that has `buildAst` and `returnType` and no methods.
- [ ] A Postgres integration test runs `p.views.gt(10).isNull()`, `p.title.ilike('%x%').eq(false)` and `fns.eq(p.id, 1).eq(false)` in `where`, asserts the SQL sent for the first and the rows returned for all three.
- [ ] A Postgres integration test runs a query whose `where` calls an operation on an operation result, and one that passes a predicate result on a nullable field to `fns.and`.
- [ ] Type tests and unit tests show that a comparison on a value result is a Boolean field, nullable when the result is, and that `where` refuses a value result.
- [ ] Type tests show a value result as the value of a field in the `updateAll` callback: accepted when codec and nullability fit, rejected when it is nullable and the field is not, rejected when the codec differs. A Postgres integration test shows the stored value.
- [ ] `pnpm api:check` passes, and `pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD` passes.
- [ ] The integration tests of the ORM client (`test/integration/test/sql-orm-client`) have been run locally by path, and every failure in them also fails on `origin/main`. The whole integration suite is not run locally (operator, 2026-12-08); the repository's rule and a hook in the worktree say the same. The brief that started this slice asked for a local run of the whole suite, and this condition said so until then.
- [ ] The size of the diff against `origin/main`, outside `projects/`, the generated `api.txt` and the `api-breaks.json` files, is reported to the operator after each dispatch. The limit of 1,000 changed lines does not apply to this pull request (operator, 2026-12-10).

## Size

The pull request had 873 changed lines before the widening (765 added, 108 removed). The widening is estimated at 450 more: source 150, rewritten and new tests 200, README and upgrade instructions 100. About 1,300 together. Measured after dispatch 8, round 1: 1,997. Round 3 removes part of that.

Before the widening: the plan estimated 500 changed lines, and this spec's estimate, outside `projects/` and the generated `api.txt`: source 150, tests 280, README 15, upgrade instructions 80, together about 525. The records in `api-breaks.json` come on top and are counted separately (operator decision of 2026-12-02); their number is known only when the compatibility check has run.

## Open questions

None. Four points in this spec are not stated in the project spec. The operator decided them on 2026-12-02:

1. The type of a value result is the exported `CodecField`, so its comparison methods take the return codec's input type and, on a nullable result, `null`.
2. The type of a predicate result names the codec the operation declared, which is also its run-time codec id. The alternative, `FunctionCondition<CT, N>` with the contract's boolean codec, was not chosen.
3. Until slice 2 merges, the ORM's `where` accepts a value result, which Postgres refuses. Slice 2 merged before this slice, so this never reaches main.
4. The records in `api-breaks.json` do not count toward the limit of 1,000 changed lines. After each dispatch two numbers are reported: the changed lines without those files, and with them.

The operator decided three more on 2026-12-08; the third is stated at the end of "What stops compiling": a value result annotated by hand with its old `ComparisonMethods<...>` type stops compiling and gets no upgrade entry.

5. The break of an inferred variable or array type is accepted and documented in this slice's upgrade instructions, as the fourth kind under "What stops compiling". Not chosen: accepting it without an entry, and stopping the slice while decisions 16 to 18 are reconsidered.
6. This slice tests an operation result as an update value, as "In" under "Scope" states. Until the rebase this spec left it to "slice 4 and later"; slice 4 has merged, the plan entry of this slice hands over "operation results that can be chained and used as values", and no other slice of the plan names the test.

The operator decided five more on 2026-12-10 and 2026-12-11, in and after the walkthrough of pull request 31404. They replace decision 2 of this list as far as it says a predicate result is an expression without methods; the result still names the codec the operation declared.

7. A condition is a Boolean field, and this slice delivers it for every condition except relation filters and `having`, in pull request 31404, without the limit of 1,000 changed lines. Not chosen: a second pull request; the predicate operations alone.
8. The comparison methods stay built into the ORM client and return Boolean fields. Not chosen: removing them and declaring each as an operation of every target.
9. The relational core changes so that the comparison functions of `fns` return Boolean fields in the ORM. Not chosen: leaving `fns.eq` and its siblings as expressions without methods in the ORM.
10. The exported `and`, `or` and `not` build their result from an operand. Withdrawn by the operator on 2026-12-22, after dispatch 8 found no accepted way to type it: the three functions are left as they are in the last release, in their types and at run time.
11. `and(p.views, p.likes)` returning an integer field is recorded and left to slice 13.

Three points of the widened design are the orchestrator's reading of those decisions and were reported to the operator on 2026-12-11:

- `fns.raw` with the boolean codec as its declared result returns a Boolean field, as "a condition from `fns`". Dispatch 6 showed that a Boolean field has no `asc()` and `desc()` on Postgres. The operator decided the same day that it is a Boolean field that keeps both. Not chosen: leaving `fns.raw` as it is.
- With typed operands of which the first is not a field, the exported `and` and `or` build their result from the first operand that is one. No longer applies since 2026-12-22.
- The condition types reach the core's signatures as one type parameter that names the type for each of the two nullabilities.

## References

- Project spec: [`../../spec.md`](../../spec.md), decisions 5, 17 and 18. Decision 17 was amended on 2026-12-11 (`374b139a8eeae`).
- Project plan: [`../../plan.md`](../../plan.md), slice 3.
- Slice 1: [`../fns-conditions/spec.md`](../fns-conditions/spec.md), the condition type this slice returns.
- [ADR 203](../../../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md) and [ADR 206](../../../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md), which describe the result this slice replaces.
- [`docs/Public API Compatibility.md`](../../../../docs/Public%20API%20Compatibility.md) and [`upgrade-instructions/README.md`](../../../../upgrade-instructions/README.md).
- Linear: none, by the operator's choice.
