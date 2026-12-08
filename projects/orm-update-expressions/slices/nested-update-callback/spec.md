# Slice spec — a relation's `update` and `updateAll` take a callback

**Project:** [`orm-update-expressions`](../../spec.md), slice 6 of the [plan](../../plan.md).
**Branch:** `worktree/update-expressions-nested-update-callback`, stacked on slice 4 (`update-all-callback`, pull request #31299) at `7203ec41c55a4` until that merges, then rebased onto `origin/main`. The pull request of this slice opens only after that rebase.

## At a glance

```ts
await db.User.where({ id: userId }).update({
  posts: (posts) =>
    posts.where({ published: false }).updateAll((post, { fns }) => ({
      slug: post.title,                                        // another column of the related model
      title: 'Draft',                                          // plain value
      views: fns.raw`${post.views} + 1`.returns('pg/int4@1'),  // raw SQL with a declared codec
    })),
  profile: (profile) => profile.update((p) => ({ bio: p.headline })),
});
```

The models are the project spec's and are illustrative; the tests use the fixtures' own fields.

Inside a relation callback, `update` and `updateAll` take either the object they take today or a callback that returns one. The callback receives the related model's accessor and `{ fns, indexes }`, the two arguments the relation's `where` callback receives. Each nested write sends the statements it sends today, and its `UPDATE` holds SQL for an expression and a bound parameter for a plain value. The fields of the record being updated are not reachable inside the callback (project decision 8).

## Chosen design

### Signature

`SingleRowRelationMutator.update` and `FilteredRelationMutator.updateAll` keep one signature each. The `data` parameter becomes a union of the object form and the callback, and the method gains one type parameter, `Values`, which captures the object the callback returns. This is the form slice 4 chose for `Collection.updateAll`.

```ts
updateAll<Values>(
  data:
    | RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId>
    | ((
        model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
        tools: ModelCallbackTools<TContract, ModelName, NsId>,
      ) => ExactUpdateValues<Values, TContract, ModelName, NsId> & {
        [K in Extract<keyof Values, ParentLinkFields>]: never;
      }),
): RelationMutationUpdateAll<TContract, ModelName, NsId>;
```

`update` takes the same `data` and returns `RelationMutationUpdate`. The return types do not change. `RelationMutator` and `VariantRelationMutator` read both methods from these two interfaces, so they gain the callback without a second declaration, with the one exception under "Variants".

A value position is slice 4's: `ExactUpdateValues` and `ScalarUpdateValues` are reused unchanged, so a value is checked on codec id, nullability and input type, and a key that is not a scalar field of the related model is refused.

### The parent link

A field that links the related row to the record being updated cannot be set, in either form. In the object form that is today's `{ readonly [K in ParentLinkFields]?: never }`. In the callback form the returned object is intersected with `{ [K in Extract<keyof Values, ParentLinkFields>]: never }`, which gives the message an unknown key gets: `Type '{ userId: number; }' is not assignable to type '{ userId: never; }'`. The run-time check in `addFilteredWrite` (`ORM.ARGUMENT_INVALID`, `problem: 'parent-link-column'`) reads the mapped column names and needs no change: measured, it fires for a plain value and for an expression.

### The object form on a relation the record holds the key for

For a relation the record holds the key for, such as `Post.author`, there is no parent link field, and `RelationMutationUpdateAllData` is then intersected with `{}`. TypeScript does not apply its check for a type whose properties are all optional to such an intersection, so today the object form of that relation accepts any function: `author.update(() => 1)` compiles and, at run time, updates nothing. With the union parameter, that gap makes the object branch accept every callback, and the callback's result is not checked.

The slice closes the gap: `RelationMutationUpdateAllData` adds the parent-link member only when there is a parent link field. A function passed to `update` on such a relation is then the callback form and is checked. This is the one change to the object form's types. The project spec says the object form does not change; the operator approved this exception in this session.

**Amended 2026-12-02, in dispatch 3.** A many-to-many relation has no parent link field either, because its link is in the junction table, so it had the same gap and the same change closes it: `tags.updateAll(() => 1)` and `tags.where({ name: 'Go' }).update(() => 1)` compile on `origin/main` and are type errors on this branch. The operator approved the exception for a relation the record holds the key for; the many-to-many case was found afterwards and is reported to the operator with the slice. The two cases cannot be separated: both are "no parent link field", and a callback on either is unchecked while the gap is open.

### Variants

After `variant(v).where(…)` the callback's first argument has the variant's fields, as the `where` callback's has. `VariantRelationMutator` takes `updateAll` and `update` without a preceding `where` from the mutator of the base model, so there the callback would see the base model's fields only, while the accessor built at run time has the variant's. The slice declares both methods on `VariantRelationMutator` with the variant value, so the two forms have the same accessor type.

The returned object sets the base model's fields only, as the object form does: a field of the variant is a compile error and `ORM.FIELD_UNKNOWN` at run time.

### Run time

1. The mutator in `relation-mutator.ts` puts a callback into the descriptor unchanged, where it puts a copy of the object today. `isRelationMutationDescriptor` accepts a function as the `data` of an `update` descriptor.
2. `nested-mutations.ts` has two places that turn a descriptor's data into storage values, in `addLinkedRowWrite` and in `addFilteredWrite`. Both first resolve the data with one new function: when the data is a function, it builds the related model's accessor and callback tools from the descriptor's collection state, the way `Collection.#updateData` does for the top-level form, calls the callback once and takes the returned object.
3. From there the returned object follows the object form's path unchanged: `updateValuesOf` maps fields to columns, refuses the discriminator and unknown fields and adds update defaults; the parent-link check runs; `updateAst` emits SQL for a value with a `buildAst` method and a bound parameter for every other value (slice 4).

`collection.ts` does not change; slice 5 changes it in parallel.

The descriptor's `data` member is typed as the object form or a function from the base model's accessor to a record. The prototype needed no cast.

What the prototype measured, recorded in the [spike](../../spikes/2026-12-01-nested-update-callback.md):

- The accessor's column references use the alias of the `UPDATE`'s own table on every relation shape, including a self-relation and a relation through a junction table.
- The callback runs once per descriptor, when the top-level `update()` call is executed, which is after `update(...)` has returned. An error thrown inside it rejects the promise `update()` returns, and no statement is sent. A relation callback that throws behaves the same way today.
- Assignments are sent in the returned order with update defaults after them.
- A callback that returns `{}` adds no statement, as `updateAll({})` and `update({})` do today.

### README and the skill reference

- "Updating with expressions" in `packages/3-extensions/sql-orm-client/README.md` says today that the nested writes of a relation take the object form only. That statement is replaced by a description of the nested callback: which accessor it receives, that the record's own fields are not reachable, the parent link, when the callback runs, and that a key column set by an expression is accepted without `db.returning`.
- "Updating and deleting related rows" and "Updating or deleting one related row" each gain the callback form with a link to that description.
- The sentence in `skills/prisma-8/references/queries-postgres.md` that lists which functions take the callback is corrected.
- The `doc-review` skill runs on the changed text before it is called done.

Slice 5 rewrites the same README sentence and the same skill sentence for single-row `update`. Whichever of the two slices is rebased second resolves that conflict by keeping both statements.

### Amended 2026-12-04: one type for the object form and the callback's result, on top of slice 5

The operator decided on 2026-12-04 that this slice is rebased onto the branch of slice 5 (pull request #31340, tip `deace35a73132`) and that the relation mutator uses the types slice 5 gives the collection. The operator approved the design change this makes to the object form. Where this section and an earlier one disagree, this section holds. The single-row method is `updateFirst` since #31350.

What slice 5 changes that this slice builds on: `ExactUpdateValues` is removed and `ExactKeys<Values, Allowed>` replaces it; the object form of a collection's `updateFirst`, `updateAll` and `updateAndCount` takes `ScalarUpdateValues`, so a scalar field accepts a plain value or an expression; `ScalarUpdateValues` refuses an expression typed as a list for a field that is not a list.

The design of this slice after the change:

- **One allowed-values type per relation.** `RelationMutationUpdateAllData` is `ScalarUpdateValues` of the related model with the parent-link exclusion (`WithoutParentLink`), and no longer its own `Partial<DefaultModelInputRow> & WithoutDiscriminator`. It is the object form of a relation's `updateFirst` and `updateAll`.
- **The callback returns that same type.** The callback's result is `ExactKeys<Values, RelationMutationUpdateAllData<…>>`. If the parent link's compile error for the callback form, `Type '{ userId: number; }' is not assignable to type '{ userId: never; }'`, cannot be kept with `ExactKeys` alone, the mapping over `Extract<keyof Values, ParentLinkFields>` stays beside it; the implementer measures and reports which.
- **The nested object form accepts an expression,** with the checks of `ScalarUpdateValues` (codec id, nullability, input type, list). At run time the nested path already renders a value with a `buildAst` method as SQL, through `updateAst`; a unit test shows it for `updateAll` and for `updateFirst`, and shows the run-time refusal of the parent link set by an expression in the object form.
- **What must still hold:** a function is refused by the object form and taken as the callback form on every relation, with or without a parent link field; the parent link is a compile error in both forms; the discriminator and a key that is not a scalar field are refused; the variant typing is unchanged.
- **The callback type the implementation reads** (`UpdateCallback` in `collection.ts`, and the function member of this slice's descriptor `data` type) is one declaration in `types.ts`, used by both. This is the one edit to `collection.ts`; the two run-time resolvers (`#updateData` and `updateDataOf`) stay separate.

Statements above that this replaces:

- "The object form on a relation the record holds the key for" called its change the one change to the object form's types. The object form now also accepts expressions.
- Scope, "Out": "anything in `collection.ts`" and "any change to the object form's types or behaviour beyond …" no longer hold as written; the two exceptions are the ones in this section.
- Done condition "No existing type test changes": an existing type test that reads a scalar field of the relation's object form as a plain type may change, as slice 5 changed three for `MutationUpdateInput`. Each such change is named in the dispatch report.
- The line budget is measured against the tip of slice 5's branch, `deace35a73132`, until #31340 merges, then against `origin/main`. The maximum of 1,000 is unchanged.

Done conditions added:

- [ ] A type test shows that the object form of a nested `updateFirst` and `updateAll` accepts a column of the same codec and `fns.raw` with a declared codec for a scalar field, and negative type tests, each failing when its check is removed, show that it refuses a column of another codec, a nullable expression for a non-null field, a list expression for a field that is not a list, and the parent link set by an expression.
- [ ] Unit tests show the `UPDATE` a nested object form with an expression sends, for `updateAll` and `updateFirst`.
- [ ] The README, the skill reference, the upgrade instructions and the pull request's "API changes" section say that the nested object form accepts expressions, and no text of slice 5 or of this slice still says it takes plain values only.

### Amended 2026-12-07: the relation mutator resolves the callback

The operator decided on 2026-12-07, during a walkthrough of pull request #31339, that the data callback is resolved in the relation mutator, when `updateAll(callback)` or `updateFirst(callback)` is called, and not in the statement graph. A collection resolves its own callback the same way, in `#updateData`, before a statement graph exists. Where this section and an earlier one disagree, this section holds.

The design after the change:

- **The mutator calls the callback.** `updateAll` and `updateFirst` of the relation mutator call a function passed as `data` once, with the related model's accessor and `{ fns, indexes }` built from the mutator's current collection state (after `where` and `variant`), and put a copy of the returned object into the descriptor. The code that creates the mutator gives it what it needs for that; `Collection` gets no new public member.
- **A descriptor's `data` is always an object.** `RelationMutationUpdateAll['data']` and `RelationMutationUpdateFirst['data']` are the object form, with expressions since the amendment of 2026-12-04, and have no function member. `isRelationMutationDescriptor` is as on `main`.
- **The statement graph does not change.** `nested-mutations.ts` has no function that resolves a callback and no call of one.
- **The types a caller sees do not change:** the signatures of `updateFirst` and `updateAll` on the relation mutators, the callback's parameters and its checked result are as before this amendment.

What behaves differently, accepted by the operator:

- A data callback runs inside its relation callback, at the call of `updateAll` or `updateFirst`, and no longer when the statement graph reaches that write. Both are while the top-level `updateFirst()` prepares its statements and before any is sent. An error thrown inside it still rejects the promise `updateFirst()` returns, and no statement is sent.
- A data callback in a nested write that is refused afterwards, such as `updateAll` inside `create()`, runs before the refusal. Before this amendment it did not run.

Statements above that this replaces:

- "Run time", items 1 and 2, and the sentence "The descriptor's `data` member is typed as the object form or a function from the base model's accessor to a record."
- In the amendment of 2026-12-04: "the function member of this slice's descriptor `data` type" and "the two run-time resolvers (`#updateData` and `updateDataOf`) stay separate". Whether one resolver serves both is the implementer's to decide; whether `UpdateCallback` still moves to `types.ts` follows from that.
- The upgrade instructions no longer tell the reader that a descriptor's `data` may be a function.

Done conditions added:

- [ ] No descriptor holds a function: the type of `data` in both update descriptors has no function member, and `nested-mutations.ts` and `isRelationMutationDescriptor` do not differ from `main` for this.
- [ ] A unit test shows that the data callback has run when `updateAll(callback)` returns inside the relation callback.
- [ ] The type tests have no assertion that restates a declared type: a call that compiles is the check that a value is accepted.

## Coherence rationale

The slice is one user-visible feature on two methods of one interface family, which share their data type and their run-time path. A reviewer reads one changed signature used twice, one function that resolves a callback, two call sites of it, the descriptor guard, and the tests. The two type corrections belong to the slice because the callback form is wrong without them: without the first, a callback on a relation the record holds the key for is not checked at all; without the second, the callback after `variant(v)` is typed with a different accessor than the one it receives.

## Scope

**In:**

- The signatures of `SingleRowRelationMutator.update` and `FilteredRelationMutator.updateAll`, the `data` member of `RelationMutationUpdate` and `RelationMutationUpdateAll`, `RelationMutationUpdateAllData` for a relation with no parent link field, and `updateAll` and `update` on `VariantRelationMutator`, in `types.ts`.
- The mutator and the descriptor guard in `relation-mutator.ts`.
- The function that resolves a callback and its two call sites in `statement-graph/nested-mutations.ts`.
- Type tests, unit tests, and integration tests on Postgres, SQLite, MySQL and MariaDB.
- The README, the skill reference, an upgrade-instructions declaration, and the recorded public API (`api.txt`, and `api-breaks.json` if `pnpm api:check` asks for a record) of the packages that publish the ORM client.

**Out:**

- Single-row `update` on a collection (slice 5) and anything in `collection.ts`.
- Reading a field stored in a variant's own table (slice 7). In a nested callback such a read compiles and the database refuses the statement, as in the top-level form after slice 4. The operator assigned the nested read to slice 7.
- Reading the record's own fields inside a nested callback (project non-goal).
- Typed conditions, operation results, numeric operations and a relation's `count()` as values (slices 2, 3, 8, 9, 10 and 11). A value is a plain value, a column of the same codec, an operation called through `fns` whose return codec matches, or `fns.raw` with a declared codec.
- `create`, `connect`, `disconnect`, `delete` and `deleteAll` on a relation, and `upsert`.
- Any change to the object form's types or behaviour beyond the one under "The object form on a relation the record holds the key for".

## Contract impact

None. `contract.json`, `contract.d.ts` and the contract hashes do not change.

## Adapter impact

None. The adapters render an expression on the right-hand side of `SET` since slice 4.

## ADR pointer

This slice writes no ADR. The project writes the ADR for the callback form at close-out; decision 8 is part of it.

## Pre-investigated edge cases

All rows were measured on the prototype unless they say otherwise.

| Case | Behaviour in this slice |
|---|---|
| The parent link set by a plain value or by an expression, such as `{ userId: post.id }`, in `update` and `updateAll` | Compile error. Through a cast: `ORM.ARGUMENT_INVALID` (`problem: 'parent-link-column'`), before any statement. |
| A callback on a relation the record holds the key for, such as `author.update((u) => ({ name: u.invitedById }))` | Compile error once the object form no longer accepts a function there. Without that change it compiles. |
| `author.update(() => 1)`, which compiles today and updates nothing | Compile error: `1` is not an object of update values. |
| `{ nope: 1 }`, alone or beside a valid key | Compile error; `ORM.FIELD_UNKNOWN` through a cast. |
| `() => ({})` | Compiles. No statement is added for the nested write. |
| The discriminator of a polymorphic related model | Compile error; `ORM.FIELD_IMMUTABLE` through a cast. |
| A relation callback inside the returned object | Compile error: a nested `update` takes scalar fields only. |
| `variant(v).updateAll(cb)` and `variant(v).update(cb)` without `where` | The callback's first argument has the variant's fields, in the types and at run time. |
| A field a variant keeps in the base table, copied to a non-null field of the base model | Compile error: such a field is typed nullable. |
| A field a variant keeps in its own table, read in a value | Compiles, and the database refuses the statement. Not measured in the nested form; measured for the top-level form in slice 4 (`missing FROM-clause entry`, SQLSTATE `42P01`). |
| A key column of the related model set by an expression, on a contract that does not require `db.returning` | Runs, for `update` and `updateAll`. A nested write returns a count and reads no row back, so the refusal the top-level `updateAll` has (`ORM.CAPABILITY_MISSING`) does not apply. Measured in unit tests and on SQLite; MySQL and MariaDB are measured in the build. |
| An error thrown inside the callback | Rejects the promise the top-level `update()` returns, with that error, and no statement is sent. |
| A self-relation, and a relation through a junction table | The accessor's column references use the alias of the `UPDATE`'s own table. |
| The object form's error messages | Every error keeps its line and column. Four messages change wording, because the parameter is now a union; the spike lists them. |
| A call with an explicit type argument, `posts.updateAll<X>(…)` | The methods had no type parameter, so no such call exists. |
| `update` or `updateAll` in `create()`, and `updateAll` on a to-one relation | Type errors as today: the parameter is `never` there. |

## Slice-specific done conditions

- [ ] A nested `updateAll` and a nested `update` with a callback that returns a plain value, a column copy and `fns.raw` run on Postgres, SQLite, MySQL and MariaDB, and each sends one `UPDATE` for the related rows. One Postgres, one SQLite and one MySQL test has the shape of the third call under "At a glance" in the project spec. The Postgres and SQLite tests are in `test/integration/test/sql-orm-client/`, the MySQL and MariaDB tests in `packages/3-targets/mysql/3-live-tests/test/suites/orm-writes.ts`.
- [ ] A negative type test, which fails when the check is removed, exists for each of: the parent link set by a plain value and by an expression, in `update` and in `updateAll`; a column of another codec; a nullable expression for a non-null field; an unknown key; a mismatched value on a relation the record holds the key for; a field of the variant in the returned object.
- [ ] A type test shows that the callback after `variant(v)` receives the variant's fields with and without `where`.
- [ ] Unit tests show the `UPDATE` of a nested `updateAll` and a nested `update` for a one-to-many relation, a relation the record holds the key for and a many-to-many relation, and the run-time refusal of the parent link set by an expression.
- [ ] No existing type test changes.
- [ ] The integration test files that run a nested `update` or `updateAll` in `test/integration/test/sql-orm-client/`, and the MySQL live tests, pass locally on the last commit that changes code. The whole integration suite is left to the merge queue: the repository forbids running it locally (`.agents/rules/running-tests.mdc`, enforced by a hook), and the operator confirmed on 2026-12-02 that a local run of the whole suite is not wanted.
- [ ] The pull request's "API changes" section names the callback form of the two methods with their type parameter, the changed `data` member of the two descriptors, and the object form's change on a relation the record holds the key for.
- [ ] The diff against `7203ec41c55a4` is at most 1,000 changed hand-written lines; the plan's estimate is 500 and this spec's is 560 (source 100, type tests 130, unit tests 120, integration tests 150, README and skill reference 40, upgrade instructions and API record 20). `projects/` and the generated `api.txt` files are not counted. The orchestrator measures after every dispatch and tells the operator before more is written when the total is likely to exceed 1,000.

## Open questions

None. The operator settled these in this session, on 2026-12-02:

- The object form's type changes on a relation the record holds the key for, as described under "The object form on a relation the record holds the key for". The pull request names the change under "API changes".
- Slice 7 makes a nested callback's read of a field in a variant's own table work. This slice leaves it a database error and the README says so. Whichever of slices 6 and 7 merges second adds the nested test. The operator tells the session of slice 7.
- The MySQL and MariaDB containers of the root `docker-compose.yaml` may be started from this worktree for the live tests.

## References

- Project spec: [`spec.md`](../../spec.md), decision 8, and decisions 2, 4 and 10 for the value position and the run-time rule. Plan entry: [`plan.md`](../../plan.md), "Slice 6, `nested-update-callback`".
- Slice 4: [`spec.md`](../update-all-callback/spec.md), whose value-position type and run-time path this slice reuses.
- Spike: [`2026-12-01-nested-update-callback.md`](../../spikes/2026-12-01-nested-update-callback.md), the measurements and the prototype's diff.
- README sections "Updating with expressions", "Updating and deleting related rows" and "Updating or deleting one related row" in [`packages/3-extensions/sql-orm-client/README.md`](../../../../packages/3-extensions/sql-orm-client/README.md).
- [ADR 164](../../../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md), updates on a database without `RETURNING`. [ADR 270](../../../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md), the `{ fns, indexes }` argument.
- Linear: none, by the operator's choice.
