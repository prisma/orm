# orm-update-expressions — Plan

**Spec:** `projects/orm-update-expressions/spec.md`
**Linear Project:** none. The operator chose to run this project without Linear.

## At a glance

Thirteen slices in three threads: typed conditions, the callback form of update, and operations. Three slices wait on nothing and can start at once (1, 4 and 9); the rest follow the "builds on" column.

The operator set the slice size: about 500 changed lines, 1000 at most. That is why there are thirteen slices and not the two to four a project usually has.

| # | Slice | Thread | Builds on | Estimate (changed lines) |
|---|---|---|---|---|
| 1 | `fns-conditions` | conditions | none | 450 |
| 2 | `field-conditions` | conditions | 1 | 750 |
| 3 | `operation-results` | operations | 1 | 500 |
| 4 | `update-all-callback` | update | none | 800 |
| 5 | `update-callback` | update | 4 | 450 |
| 6 | `nested-update-callback` | update | 4 | 500 |
| 7 | `variant-field-reads` | update | 4 | 450 |
| 8 | `relation-conditions` | conditions | 2, 4 | 450 |
| 9 | `numeric-fns` | operations | none | 600 |
| 10 | `numeric-field-methods` | operations | 3, 4, 9 | 800 |
| 11 | `relation-count-value` | update | 4 | 400 |
| 12 | `having-conditions` | conditions | 2, 3 | 400 |
| 13 | `conditions-without-nodes` | conditions | 3, 8, 12 | 450 |

The total is about 7,000 lines, before the close-out pull request with its two ADRs.

### How the estimates were made

An estimate counts hand-written lines added and removed: source, tests, README, upgrade instructions. Each one is a sum of the parts listed under the slice. The parts come from the size of the code each slice changes and from five recent pull requests of comparable shape in `sql-orm-client`:

| Pull request | Lines added / removed |
|---|---|
| #31068, update data refuses the discriminator | 424 / 108 |
| #31014, update and delete filtered related rows | 983 / 74 |
| #31096, nested update and delete of one related row | 992 / 56 |
| #31100, the same on many-to-one and many-to-many | 1155 / 254 |
| #31070, `onConflict: 'connect'` on nested create | 2598 / 197 |

In #31014 and #31096, counted file by file, tests are two thirds of the diff (658 of 983 lines and 665 of 992), and source in `sql-orm-client` is 250 to 320 lines. The estimates assume the same proportion. Slices 2 and 4 are the ones most likely to exceed their number: slice 2 rewrites existing tests that compare a field comparison with a syntax-tree node, and slice 4 carries the value-position types and their type tests.

## Composition

### Thread A — typed conditions (slices 1, 2, 8, 12 and 13, in that order)

- **Slice 1, `fns-conditions`** — `projects/orm-update-expressions/slices/fns-conditions/`
   - **Outcome:** In the SQL query builder and in the ORM's `fns`, a condition is an expression of the contract's boolean codec, and its nullability follows its operands. On a MySQL or SQLite contract, `where`, join `on` and `having` accept a boolean column, and `fns.and` accepts one as an operand.
   - **Builds on:** None.
   - **Hands to:** The exported condition type (the codec with the `boolean` trait, and a nullability parameter), and run-time conditions whose `returnType` names the target's boolean codec.
   - **Focus:** `relational-core/src/functions.ts`, the `where` / `on` / `having` types of `sql-builder`, and the ORM's `fns` types (`FunctionCondition`, `fns.and`, `fns.or`). Field comparisons, operations on fields and relation conditions in the ORM keep returning nodes. Spec decisions 15 and 16.
   - **Estimate:** 450 — source 180, tests 230, upgrade instructions and public API record 40.

- **Slice 2, `field-conditions`** — `projects/orm-update-expressions/slices/field-conditions/`
   - **Outcome:** A comparison on an ORM field (`eq` … `isNotNull`) returns a typed condition, and the exported `and`, `or` and `not` return one when their operands are typed.
   - **Builds on:** Slice 1's condition type.
   - **Carried over from slice 1:** Slice 1 left the ORM's `Condition`, `WhereCallbackResult` and the operands of the exported `and`, `or` and `not` accepting an expression of any codec, so `where((p) => p.title)` compiles in the ORM. This slice narrows `Condition` and `WhereCallbackResult` to an expression of the contract's boolean codec. Both take the contract (`Condition<Contract>`), because a `Condition` without a contract has to accept the boolean codec of every target, which is any codec; a bare `Condition` is a recorded break (operator, 2026-12-02). The exported `and`, `or` and `not` have no contract and take the codec from their operands; `where` rejects a result of another codec. Node operands stay accepted (decision 17). A callback annotated as returning `Condition<Contract>` must be accepted by `where`, `some`, `every` and `none`.
   - **Left to slice 12:** the comparisons of `groupBy().having(...)` return a node and `having` accepts only a node. The operator decided on 2026-12-02 that slice 2 leaves them, and on 2026-12-03 that slice 12 types them. Until then `ComparisonMethods` has two forms: without a condition codec id its methods return nodes (`UntypedComparisonMethodFns`), with one they return typed conditions.
   - **Field comparisons as update values (operator, 2026-12-03):** slice 4 merged before this slice, so this slice tests `updateAll((p) => ({ popular: p.views.gt(100) }))`: type tests on a SQLite and a MySQL contract, including the rejection of a nullable comparison by a column that is not nullable, and the stored value on SQLite and on Postgres. MySQL has no run-time test of it, because its live tests need a server.
   - **Hands to:** Field conditions that carry a codec and a nullability, which a value position can accept.
   - **Focus:** `ComparisonMethodFns` and `COMPARISON_METHODS_META` in the ORM client, `filters.ts`, the existing tests that compare a comparison with a node (`model-accessor.test.ts` uses the accessor 59 times), and upgrade instructions for the changed return types. Operations on fields are slice 3; relation conditions are slice 8. Spec decisions 16 and 17.
   - **Estimate:** 750 — source 230, new tests 200, rewritten tests 200, upgrade instructions, README and public API record 120.

- **Slice 8, `relation-conditions`** — `projects/orm-update-expressions/slices/relation-conditions/`
   - **Outcome:** A relation's `some`, `every` and `none` return a Boolean field (decision 17) that is never nullable, and an update sets a boolean column from a relation condition on Postgres, MySQL and SQLite. Slice 2 already tests a field condition as an update value.
   - **Builds on:** Slice 2's field conditions; slice 4's callback form.
   - **Carried over from slice 1:** The ORM's `fns.and` and `fns.or` are its own functions, which wrap a filter node in an expression before they call the query builder's (`logical` and `asFunctionArgument` in `callback-tools.ts`, `OrmLogicalFunction` and `OrmLogicalOperandNullable` in `types.ts`). Once no callback can produce a filter node, which is after this slice and slice 3, remove the wrapper and those types, so that the ORM's `fns.and` and `fns.or` are the query builder's.
   - **Hands to:** Every condition a callback can produce is a Boolean field, and conditions are tested as update values.
   - **Focus:** `RelationFilterAccessor` types and `createRelationFilterAccessor`, integration tests of `hasPosts: u.posts.some()`. The rejection test for a nullable condition in a non-null column and the tests of `popular: p.views.gt(100)` are in slice 2; a run-time test of a field condition as an update value on MySQL is not. Spec decisions 3 and 17.
   - **Estimate:** 450 — source 80, tests 300, README and upgrade instructions 70.

- **Slice 12, `having-conditions`** — `projects/orm-update-expressions/slices/having-conditions/`
   - **Added:** by the operator on 2026-12-03, during the review of slice 2, so that the node form of the comparison methods has a slice that removes it.
   - **Outcome:** A comparison in `groupBy().having(...)` returns a Boolean field (decision 17), `having` accepts a node or a condition of the contract's boolean codec, and `ComparisonMethods` has one form: `UntypedComparisonMethodFns`, the conditional in `ComparisonMethodFns` and the `never` default of its contract parameter are removed (slice 3 replaced the condition codec id by the contract).
   - **Builds on:** Slice 2's condition methods; slice 3, after which the result of an operation no longer uses the node form.
   - **Hands to:** Every comparison method in the ORM returns a Boolean field.
   - **Needs a decision first:** decision 16 does not say when a comparison on an aggregate is nullable (`count` is never `NULL`; `sum`, `avg`, `min` and `max` are `NULL` for an empty group). The operator decides it before the slice is specified. Decision 17 names `having` since 2026-12-11.
   - **Focus:** `HavingComparisonMethods` and the code that builds the `having` comparisons, the check of a `having` expression in `query-plan-aggregate.ts`, which takes a node, the tests of grouped collections, and upgrade instructions for the changed return types.
   - **Estimate:** 400 — source 100, tests 250, README, upgrade instructions and public API record 50. Made from a search for the `having` code and its tests, not from reading them.

- **Slice 13, `conditions-without-nodes`** — `projects/orm-update-expressions/slices/conditions-without-nodes/`
   - **Added:** by the operator on 2026-12-03, during the review of slice 2, so that the exported `and`, `or` and `not` end with one signature each.
   - **Outcome:** The exported `and`, `or` and `not` take typed conditions only and return an expression of the boolean codec without methods (decision 17, amended 2026-12-22). `and` and `or` require at least one operand: a call with none is a compile error, and throws when it comes from an empty array. `where` and the relation filters accept a typed condition or a JavaScript boolean. `all()` is removed; `true` is written in its place. `Condition<Contract>` is a typed condition or a boolean, without a syntax-tree node.
   - **Builds on:** Slices 3, 8 and 12, after which no ORM callback produces a syntax-tree node.
   - **Hands to:** One kind of condition in the ORM's public API: an expression of the contract's boolean codec, or a boolean.
   - **Changes a decision:** decision 17 of the project spec says that the exported functions return a node for a node operand and that `all()` and a call with no operands keep returning a node. The operator stated the design above on 2026-12-03; the text of decision 17 is amended with the operator before the slice is specified.
   - **Not supported, by the operator's statement:** a syntax-tree node that user code builds by hand.
   - **To decide in the slice spec:** whether `fns.not` is added, since `not(x).isNull()` has no typed form without it; and how the exported `and`, `or` and `not` refuse operands that are not boolean. Since slice 2 they take the codec from their operands, because they have no contract, so `updateAll((p) => ({ views: and(p.views, p.likes) }))` compiles and Postgres refuses the statement when it runs. Before slice 2 it did not compile. Noted by the operator on 2026-12-04, from a review comment on pull request 31353.
   - **Focus:** `filters.ts` (the overloads, `NodeOrCondition` and the run-time choice between a node and an expression are removed), a private function for the ORM client's own calls with nodes in `model-accessor.ts` and `filters.ts`, `Condition` and `WhereCallbackResult`, what `where` does with a boolean, `@prisma/orm-better-auth` (`all()`, `and()`, `or()` with no operand, and its spreads of arrays that may be empty), the tests and examples that call `all()`, and upgrade instructions.
   - **Estimate:** 450 — source 110, tests 230, `@prisma/orm-better-auth` and examples 30, README, upgrade instructions and public API record 80. Not made from a reading of the call sites.

### Thread B — the callback form of update (slice 4, then 5, 6, 7 and 11 in parallel)

- **Slice 4, `update-all-callback`** — `projects/orm-update-expressions/slices/update-all-callback/`
   - **Outcome:** `updateAll` and `updateAndCount` take a callback `(model, { fns, indexes })` that returns the update object with a plain value or an expression per scalar field. A value position checks codec id, nullability and enum. A value with a `buildAst` method becomes SQL; every other value is bound.
   - **Builds on:** None. Without the other threads, a value is a plain value, a column of the same codec, or `fns.raw`.
   - **Hands to:** The value-position type, and a run-time path that carries an expression from the returned object to `UpdateAst.set` through field-to-column mapping and update defaults.
   - **Focus:** The overloads in `collection.ts`, the value-position types in `types.ts`, `storage-rows.ts` and `mutation-statements.ts`, integration tests on three databases, the README section. Single-row `update`, nested forms and variant fields are slices 5, 6 and 7. Spec decisions 1, 2, 3, 4, 7 and 10.
   - **Estimate:** 800 — source 300 (types 130, run time 170), tests 430 (type tests 150, unit 100, integration 180), README 70.

- **Slice 5, `update-callback`** — `projects/orm-update-expressions/slices/update-callback/`
   - **Outcome:** Single-row `update` takes the callback. The returned object may hold relation callbacks beside scalar fields, and the updated row is returned on every database.
   - **Builds on:** Slice 4's value-position type and run-time path.
   - **Hands to:** The callback form on all three top-level update functions.
   - **Focus:** The `update` overload, `parseMutationInput` for a callback's result, the read-back on a database without `RETURNING`, including the existing refusal of a key column set by an expression. Spec decisions 1 and 2.
   - **Estimate:** 450 — source 110, tests 300, README 40.

- **Slice 6, `nested-update-callback`** — `projects/orm-update-expressions/slices/nested-update-callback/`
   - **Outcome:** Inside a relation callback, `update` and `updateAll` take a callback that receives the related model's accessor. Setting the column that links the row to its parent is a compile error in both forms.
   - **Builds on:** Slice 4's value-position type and run-time path.
   - **Hands to:** The callback form at every level a user can write an update.
   - **Focus:** `relation-mutator.ts`, the `RelationMutationUpdateAllData` types, the two places in `nested-mutations.ts` that turn nested update data into storage values. Spec decision 8.
   - **Estimate:** 500 — source 150, tests 310, README 40.

- **Slice 7, `variant-field-reads`** — `projects/orm-update-expressions/slices/variant-field-reads/`
   - **Outcome:** On a collection narrowed with `.variant(...)`, an update value that reads a field stored in the variant's own table is sent as a subquery on that table, on Postgres, MySQL and SQLite.
   - **Builds on:** Slice 4's run-time path.
   - **Hands to:** Every field the accessor offers in an update callback can be read in a value.
   - **Focus:** Turning a reference to a variant table's column into a subquery matched by primary key, as `countMutationWhere` does for filters. Spec decision 6.
   - **Estimate:** 450 — source 130, tests 290, README 30.

- **Slice 11, `relation-count-value`** — `projects/orm-update-expressions/slices/relation-count-value/`
   - **Outcome:** A to-many relation's `count()` is an expression that keeps `asc()` and `desc()`, and an update sets a column from it, as in `{ views: p.comments.count() }`, on Postgres, MySQL and SQLite.
   - **Builds on:** Slice 4's value-position type and run-time path.
   - **Hands to:** A relation count that is an update value and still an ordering value in `orderBy`.
   - **Focus:** The return type of `count()` in `types.ts`, which is `Orderable` today, and the object `model-accessor.ts` builds for it. The slice spec settles three points before the build: the codec of the count on each target and how it fits an integer field of another codec (`COUNT(*)` is `bigint` on Postgres, and a check on the exact codec refuses it for an `int4` field); whether a to-one relation's fields, which spec decision 3 names beside `count()`, are included; and a count over the model's own table, which MySQL and MariaDB refuse as a subquery on the table being updated. The operator added this slice in the review of slice 4's pull request.
   - **Estimate:** 400 — source 120, tests 250, README 30.

### Thread C — operations (slices 9 and 3 in parallel, then 10)

- **Slice 9, `numeric-fns`** — `projects/orm-update-expressions/slices/numeric-fns/`
   - **Outcome:** `fns.add`, `fns.subtract` and `fns.multiply` exist in the SQL query builder on Postgres, SQLite, MySQL and MariaDB, typed to return the codec of their first argument, with nullability from both arguments. `fns.divide` exists on Postgres, SQLite, MySQL and MariaDB with the result codec spec decision 13 names for each, and `fns.integerDivide` on SQLite, MySQL and MariaDB. The operator added division per target to this slice on 2026-11-30.
   - **Builds on:** None.
   - **Hands to:** The numeric operations of the Postgres, SQLite and MySQL targets in each target's `queryOperations` and operation types, their `impl` types as generic functions written directly, the entry type and the entry factory in `relational-core`, and the arithmetic members of `BinaryOp` with their rendering in the three adapters. The SQL family contributes no operation; the operator decided that on 2026-12-03 (spec decision 11).
   - **Focus:** The entry type and the factory in `relational-core`, the arithmetic members of `BinaryOp`, the declarations in the three targets, `BinaryOp` as an open set, the rendering of the arithmetic operators in the three adapters, and the regenerated SQLite, MySQL and MariaDB `contract.d.ts` files. The ORM's field methods and the ORM's `fns` are slice 10. Spec decisions 9, 11, 12, 13 and 14.
   - **Estimate:** 600 — source 300, tests 260, README 40. About 350 regenerated `contract.d.ts` files come on top and are not counted. Delivered at about 1,940 hand-written changed lines and 18 regenerated `contract.d.ts` files, plus the API break records: division per target joined the slice on 2026-11-30 (the operator accepted about 1,350 lines then), and on 2026-12-03 the family-level route was removed and the operations became binary nodes rendered by the three adapters. A change that rendered every expression in parentheses was made on 2026-12-04 and reverted by the operator on 2026-12-07. The field-method declarations the estimate counted are not delivered: the operator moved them to slice 10 on 2026-12-03 (spec decision 12).

- **Slice 3, `operation-results`** — `projects/orm-update-expressions/slices/operation-results/`
   - **Outcome:** The result of an operation called as a method on an ORM field is what a field of its return codec has, and it is nullable when the field is. Every condition the ORM produces outside relation filters and `having` is a Boolean field (decision 17): a field comparison, a comparison on an operation result, a predicate operation, and a condition from `fns`. The exported `and`, `or` and `not` are not changed (decision 17, 2026-12-22).
   - **Builds on:** Slice 1's condition type.
   - **Hands to:** Operation results and conditions that can be chained and used as values.
   - **Focus:** `QueryOperationMethod` in `types.ts` and `createExtensionMethodFactory` in `model-accessor.ts`; the comparison methods (`ComparisonMethods`, `conditionMethod`); the ORM's `fns` types and `createOrmFunctions`; the comparison signatures in `relational-core/src/functions.ts`; `filters.ts`. No operation is redeclared. Spec decisions 5, 17 and 18.
   - **Estimate:** 500 — source 160, tests 280, README and upgrade instructions 60. On 2026-12-10 the operator widened the slice to every condition (decision 17) and lifted the 1,000-line limit for its pull request. About 1,300 changed lines are expected.

- **Slice 10, `numeric-field-methods`** — `projects/orm-update-expressions/slices/numeric-field-methods/`
    - **Outcome:** In the ORM, `p.views.add(1)` is typed with the field's codec and nullability, chains with other operations, and works in `where`, `orderBy` and as an update value on Postgres, MySQL and SQLite. `fns.add` in an ORM callback has the same types. `divide` and `integerDivide` are methods of the fields whose codec the target's operation accepts, with the result codec of spec decision 13: `p.views.divide(3)` on an integer field is a real on SQLite and a decimal on MySQL and MariaDB, so it is not a value for `views` in an update there, and `p.views.integerDivide(3)` is.
    - **Builds on:** Slice 9's operations and their `impl` types, of the Postgres, SQLite and MySQL targets; slice 3's operation results; slice 4's callback form.
    - **Hands to:** The numeric operations in every place the spec names.
    - **Focus:** The optional `method` member on `QueryOperationTypeEntry` and the method signatures of the numeric operations, in the entry type of `relational-core` and in the Postgres, SQLite and MySQL targets that use it, with `self` on their entries; putting `method` on an ORM field unchanged; the ORM's `fns` already types the numeric operations with the field's codec and nullability through the entry's `Result` type parameter and its type-only `numericResultCodecIds` (#31490, recorded under spec decision 12), which this slice builds on or replaces rather than adding a second type-only route; the question spec decision 12 leaves open, which the operator answers before the first dispatch; integration tests, the README section including division on each database, and the `prisma-8` skill's entry for atomic number operations. Spec decisions 12, 13 and 14.
    - **Estimate:** 800 — source 320, tests 380, README and skill 100. Raised from 600 on 2026-12-03: the method signatures of the three targets, which slice 9 was to hand over, are written in this slice (spec decision 12).

### The first "At a glance" call

The first call in the spec combines a column copy, a numeric operation and a condition in a single-row `update`. It needs slices 5, 8 and 10. Whichever of the three merges last adds the integration test of that call as the spec writes it, on three databases.

## Dependencies (external)

- [ ] **Draft design #31232, `projects/orm-write-statements`** — open, draft. It proposes that `update()` requires a filter on a unique key, that a MySQL write returns a key or a count, and that the ORM client builds each write as its final statements. Slices 4 to 7 change the same code. Before slice 4 is specified, read that spec's status; if it is accepted, the spec's examples (`where({ id }).update(...)`) and the read-back parts of slices 4 and 5 are re-checked against it.
- [ ] **Open pull requests on `update()`** — #31152 and #31153 (read-back reuse), #31119 (update of the found record when a nested write breaks its filter). They touch `collection-graphs.ts` and `nested-mutations.ts`, which slices 4, 5 and 6 change.
- [ ] **Public API check, #31217** — merged. A pull request that changes a published export names the change, and CI fails on an unrecorded break against the last release. Slices 1, 2, 3 and 8 change the type a published function returns.
- [ ] **Release** — each capability reaches users with the first release of the `@prisma/orm-*` packages cut from `main` after its slice merges. The root version is `8.0.0-rc.25` today; no release is named for this project.

## Sequencing rationale

- **Slices 1 and 9 first.** They change the relational core and the SQL query builder, wait on no open pull request, and each unblocks one more slice.
- **Slice 4 after the open `update()` pull requests are merged or closed.** Slices 4 to 7 change code that #31152, #31153 and #31119 change and that the draft design #31232 would rebuild. Slice 4 can run in parallel with threads A and C once that is settled.
- **Slices 5, 6, 7 and 11 in parallel after 4.** They change different files: `collection.ts` and the read-back, `relation-mutator.ts` and `nested-mutations.ts`, the variant subquery, and the relation accessor's `count()`.
- **Slices 2 and 3 in parallel after 1.** Both change `types.ts` and `model-accessor.ts` in the ORM client, in different declarations: comparison methods in slice 2, operation methods in slice 3.
- **Thirteen slices in one project.** The three threads could be three projects with the same slices. They are planned as one because the spec is one, slices 8 and 10 join the threads, and the project's definition of done is checked across all three.

## Close-out

Follow the close-out procedure named in [`drive/project/README.md`](../../drive/project/README.md). The spec's ADR pointer lists the two ADRs and three amendments the close-out pull request carries.
