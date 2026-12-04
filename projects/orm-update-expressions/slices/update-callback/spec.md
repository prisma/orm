# Slice spec — single-row `update` takes a callback

**Project:** [`orm-update-expressions`](../../spec.md), slice 5 of the [plan](../../plan.md).
**Branch:** `worktree/update-expressions-update-callback`. It was built on slice 4 (pull request #31299) at commit `7203ec41c55a4`, and rebased onto `origin/main` on 2026-12-02 after #31299 merged, and again after slice 1 (#31296) merged. Diffs are measured against `origin/main`.

**The method is now `updateFirst`.** Pull request #31350 renamed `update()` and `delete()` on ORM collections to `updateFirst()` and `deleteFirst()` on 2026-12-03, and this branch was rebased onto it. "Signature" and "Types" below use the new name and the final types. The other sections were written before the rename and still say `update`; read it as `updateFirst` there.

## At a glance

```ts
const post = await db.Post.where({ id }).update((p, { fns }) => ({
  slug: p.title,                                         // another column of the same codec
  title: 'New title',                                    // plain value
  views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),   // raw SQL with a declared codec
}));

const user = await db.User.where({ id }).update((u) => ({
  name: u.email,
  posts: (posts) => posts.create([{ id: 10, title: 'First', views: 0 }]),
}));
```

`update` returns the updated row, or `null` when no row matched, as the object form does. The values go into the one `UPDATE` that the object form sends, with a bound parameter for a plain value and SQL for an expression. The object form, `update({ title: 'New title' })`, compiles and behaves as before.

## Chosen design

### Signature

`updateFirst` keeps one signature. The `data` parameter becomes a union of the object form and the callback, and the method gains a second type parameter, `Values`, as `updateAll` did in slice 4.

```ts
async updateFirst<Self extends HasWhere, Values>(
  this: Self,
  data:
    | MutationUpdateInput<TContract, ModelName, State['nsId']>
    | ((
        model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
        tools: ModelCallbackTools<TContract, ModelName, State['nsId']>,
      ) => ExactKeys<Values, MutationUpdateInput<TContract, ModelName, State['nsId']>>),
  configure?: (meta: MetaBuilder<'write'>) => void,
): Promise<CollectionRowOf<Self & HasRow<CollectionRowOf<this>>> | null>;
```

The return type does not change. The callback receives the two arguments the `updateAll` callback receives. `updateAll` and `updateAndCount` take `ScalarUpdateValues` in the object form and return `ExactKeys<Values, ScalarUpdateValues<…>>` from the callback.

### Types

As implemented after the amendments of 2026-12-03 (the section "Amendments from the second walkthrough" records the decisions):

- `MutationUpdateInput<TContract, ModelName, NsId>` is `ScalarUpdateValues<…> & UpdateRelationFields<…>`: each scalar field is a plain value or an expression checked on codec id, nullability, input type and list marker, and each relation is a relation callback. It is the object form of `updateFirst` and the type its callback returns. The first version of this slice had a separate exported type for the callback's result, `MutationUpdateValues`; it was removed before any release.
- `ExactKeys<Values, Allowed>` rejects a key of `Values` that is not a key of `Allowed`. It replaces `ExactUpdateValues` (slice 4) and this slice's first `ExactMutationUpdateValues` in the three signatures. It is not exported from the entry point.
- `ScalarUpdateInput` is unchanged and remains the type of the `update` part of `upsert`.

For a model without relations, `MutationUpdateInput` leaves the relation fields out of the intersection instead of adding `{}`. Before this slice `MutationUpdateInput` of such a model was `Partial<row> & {}`, to which TypeScript assigns any function, so with the union parameter a callback matches the object-form branch and its returned values are not checked (review finding F1: `update(() => ({ nope: 1 }))` and `update(() => 5)` compile on a model without relations). Without the `{}`, the type has only optional properties, as it already has for a model with relations and as `ScalarUpdateInput` has, and TypeScript refuses a function and an object that shares no property with it. The create inputs, which use the same relation-fields type, do not change. The operator chose this in this session over a helper type on `update`'s parameter alone.

`ScalarUpdateValues` keeps its name and parameters, because slices 6 and 7 build on it in parallel; `ExactUpdateValues` was removed by the operator's decision of 2026-12-03 (amendment 2). `ScalarUpdateValues` gains one check, described under "API changes": a field that is not a list refuses an expression typed as a list; slices 6 and 7 get it when they next take `main`. The first version of this slice moved the mapped type of scalar value fields out of `ScalarUpdateValues` into a private type, so that `MutationUpdateValues` would keep relation keys allowed for a model with relations and no scalar fields, for which `ScalarUpdateValues` is `Record<string, never>`. The operator asked in the walkthrough of the pull request whether such a model can exist. Measured on 2026-12-02: `FieldsOf` holds a model's own fields, and the validator accepts a relation that joins on an inherited field, but PSL refuses a variant model that declares a relation on a field it does not itself have, and the TypeScript builders declare no variants. Only a hand-written contract type can have such a model, so the private type was removed.

### Run time

1. `#update` resolves `data` through the existing `#updateData` before `parseMutationInput`. `#updateData` accepts `MutationUpdateInput` beside `ScalarUpdateInput`.
2. The returned object follows the object form's path unchanged: `parseMutationInput` separates relation callbacks from scalar values, `updateFirstGraph` builds the statements, and `updateAst` (slice 4) emits SQL for a value with a `buildAst` method and a bound parameter for every other value.

Measured in the spike: nothing else changes for an expression to reach `SET`. `updateFirstGraph`, `nested-mutations.ts` and `relation-mutator.ts` are not edited.

The callback runs inside the ORM call (`runOrmCall`), before the relation callbacks and before any statement or transaction. An error thrown in it rejects the promise `update` returns.

### What the call sends

| Database | Statements |
|---|---|
| With `RETURNING` (Postgres, SQLite), filter on a unique key | one `UPDATE … RETURNING` |
| With `RETURNING`, another filter | `SELECT` of the first matching row's key, then `UPDATE … RETURNING` |
| Without `RETURNING` (MySQL, MariaDB) | `SELECT` of the key, `UPDATE`, `SELECT` of the row by key |

These are the object form's statements. Measured on PGlite and SQLite, and for the third row on the mock runtime; the MySQL and MariaDB run is part of this slice.

### README, skill reference, API record, upgrade instructions

- `packages/3-extensions/sql-orm-client/README.md`, section "Updating with expressions": `update` is named beside `updateAll` and `updateAndCount`, with an example that has a relation callback beside an expression, when the callback runs, and the key-column refusal for `update`. The sentence "`update`, `upsert` and the nested writes of a relation take the object form only" keeps `upsert` and the nested writes. The `doc-review` skill runs on the changed text.
- `skills/prisma-8/references/queries-postgres.md`: the sentence "Only `updateAll` and `updateAndCount` take the callback" is corrected.
- `api.txt` of the packages that publish the ORM client is regenerated.
- One upgrade-instructions fragment (`extension` and `app`) for the changes to existing code named under "API changes" below.

### API changes (for the pull request)

- `update` takes a callback, and has a second type parameter, so a call with one explicit type argument stops compiling.
- New export `MutationUpdateValues`.
- `ScalarUpdateValues`: a field that is not a list refuses an expression typed as a list. The callback form of `updateAll` and `updateAndCount` is in the released `8.0.0-rc.26`, so this is named in the upgrade instructions.
- On a model without relations, `MutationUpdateInput` no longer accepts a function or an object that shares no field with the model. `update(fn)` on such a model used to compile as the object form and run as `update({})`; it is now the callback form, and its returned values are checked.
- A type that reads a field from the first parameter of `update`, such as `Parameters<Db['public']['Parent']['update']>[0]['childrenOpt']`, stops compiling, because the parameter is a union with a function. `MutationUpdateInput<Contract, 'Parent'>['childrenOpt']` names the same type. In code generic over the model, `Parameters<NonNullable<MutationUpdateInput<C, M>[R]>>` also stops compiling, because the relation fields are now a conditional type; `… extends (mutator: infer P) => unknown ? P : never` reads the same parameter (measured in review round 2). No document, README, skill or example recommends the first form; four lines in three port tests use it and are rewritten. The operator chose this in this session over two overloads.

### Amendments from the second walkthrough (2026-12-03)

The operator decided these in the second walkthrough of the pull request. Where a passage below says otherwise, this section holds. "Signature" and "Types" above are rewritten to the implemented state; the helper of amendment 2 is named `ExactKeys`.

1. **One type for both forms.** `MutationUpdateInput` takes, for each scalar field, a plain value or an expression, with the checks of `ScalarUpdateValues`. `MutationUpdateValues` and its export are removed; it was never released. The object form of `updateAll` and `updateAndCount` takes `ScalarUpdateValues` where it took `ScalarUpdateInput`. `upsert` keeps `ScalarUpdateInput`, which stays exported and unchanged. This amends decisions 1 and 10 and one non-goal of the project spec. No change at run time is expected, because a value with a `buildAst` method is already rendered as SQL in the object form.
2. **One helper for "no other keys".** `ExactUpdateValues` (slice 4) and `ExactMutationUpdateValues` are removed, and one helper that takes the inferred type and the allowed type replaces them in the three signatures. Slice 6's pull request #31339 uses `ExactUpdateValues` in `RelationUpdateCallback`; the operator chose to remove both types now, so the pull request that merges second changes that one use. This replaces the sentence under "Types" that `ExactUpdateValues` keeps its name.
3. **Two type tests are replaced or removed.** The test that the callback's arguments have the declared types is replaced by one that calls `update` after `variant(...)` and reads a field of the variant in the callback. The test that a relation callback gets the object form's mutator is removed, with its helper type.
4. **Existing tests may change** where they expect the object form to refuse an expression. Each changed test is listed in the dispatch report.

API changes that follow, for the pull request and the upgrade instructions: the first parameter of `update`, `updateAll` and `updateAndCount` accepts an expression in the object form; a type that reads a scalar field of `MutationUpdateInput` now includes `Expression`; `MutationUpdateValues` is not added; `ExactUpdateValues` no longer appears in the signatures of `updateAll` and `updateAndCount`.

## Coherence rationale

The slice is one function gaining the form its two siblings gained in slice 4, through the same helper and the same run-time path. A reviewer reads one changed signature, one type that joins two existing ones, a two-line run-time change, and the tests. The four rewritten port-test lines belong to it because the signature change is what breaks them.

## Scope

**In:**

- The signature of `Collection.update` and the callback branch in `#update`.
- `MutationUpdateValues`, `ExactMutationUpdateValues` and `UpdateRelationFields`, in `types.ts`; the export.
- Type tests, unit tests against the mock runtime, integration tests on Postgres and SQLite, live tests on MySQL and MariaDB.
- The four port-test lines under `test/integration/test/ports/engines/writes/nested_mutations/`.
- README, skill reference, `api.txt`, upgrade instructions.

**Out:**

- The nested `update` and `updateAll` of a relation callback (slice 6); `relation-mutator.ts` and `nested-mutations.ts` are not edited. Inside an `update` callback's relation callbacks, nested writes take the object form, as today.
- Reading a field stored in a variant's own table (slice 7).
- Conditions and numeric operations as values (slices 2, 3, 8, 10), a relation's `count()` as a value (slice 11), and the integration test of the project spec's first "At a glance" call, which the plan gives to whichever of slices 5, 8 and 10 merges last.
- `upsert`.
- Any change to what `update` sends or returns in the object form.

## Contract impact

None.

## Adapter impact

None.

## ADR pointer

This slice writes no ADR. ADR 265's statement that `ReturnType` of a write gives the row stays true: the `ReturnType` assertions on `update` in `collection-guards.types.test-d.ts` pass unchanged with the prototype.

## Pre-investigated edge cases

All rows were measured in the spike on a prototype, unless a row says otherwise.

| Case | Behaviour in this slice |
|---|---|
| A relation callback in the returned object, beside scalar values or alone | Compiles. The mutator has the type the object form gives it, for a one-to-many, a one-to-one and a many-to-one relation, and a mistake inside the relation callback is reported inside it. |
| A relation key with a value that is not a callback | Compile error on the property. |
| An unknown key alone, beside a valid field, or beside a relation callback | Compile error. |
| A column of another codec, a nullable expression for a non-null field, `fns.raw` of another codec, a wrong plain value, `null` for a non-null field, the discriminator | Compile errors, with the messages slice 4 has for `updateAll`. |
| A callback on a model without relations | Checked like any other: an unknown key, a wrong plain value and a column of another codec are compile errors, and so is a callback that returns a value that is not an object. Found in review round 1, not in the spike, which measured the type rows on models with relations only. |
| An expression typed as a list (`many: true`) for a field that is not a list | Compile error in `update`, `updateAll` and `updateAndCount`, through a check added to slice 4's `ScalarUpdateValues`. Raised by the review bot on the pull request; the operator chose on 2026-12-03 to fix it in this slice. List fields accept what they accepted before, because neither the accessor's fields nor the ORM's `fns.raw` can be typed as a list. |
| A callback that returns a union whose members have different keys | An extra key in one member is not a compile error; the call refuses it at run time with `ORM.FIELD_UNKNOWN`. Raised by the review bot; the operator declined a change on 2026-12-03. |
| `() => ({})` | Same statement and result as `update({})`: one `SELECT`, and the row unchanged. |
| A key column set by an expression without `RETURNING` | Refused with `ORM.CAPABILITY_MISSING` before any statement, by the existing check in `statement-graph/update.ts`. |
| The parent's key set by an expression, with a nested `create` on a relation whose rows hold that key | With `RETURNING`, the child's foreign key is the value the `UPDATE` returned. Without it, the same `ORM.CAPABILITY_MISSING` refusal. |
| The foreign key of a many-to-one relation set by an expression, with a callback on that relation | Compiles, and is refused with `ORM.ARGUMENT_INVALID`, as in the object form. |
| The discriminator or an unknown field reached through a cast | `ORM.FIELD_IMMUTABLE` and `ORM.FIELD_UNKNOWN`, as in the object form. |
| An update default | Assignments in the returned order, the update default after them. |
| A model with relations and no scalar fields | Cannot be produced by PSL or the TypeScript builders (see "Types"). For a hand-written contract type that has one, `MutationUpdateValues` refuses every key. |
| A generic helper that passes `MutationUpdateInput<Contract, M>` to `update` | Keeps compiling. |
| `Parameters<typeof users.update>[0]` passed back to `update` | Keeps compiling (`nested-mutations.test.ts:734`, `nested-mutations-sqlite.test.ts:763`). |
| An object-form mistake | Same error code and position. For an unknown key, the type named in the message now ends with the callback type. |
| A value that reads a field in a variant's own table | Compiles and the database refuses it, as in slice 4, until slice 7. |

## Slice-specific done conditions

- [ ] `update` with a callback that returns a plain value, a column copy and `fns.raw` in one call runs on Postgres, SQLite, MySQL and MariaDB, returns the updated row (asserted whole, with an explicit `select`), and one `UPDATE` carries the assignments.
- [ ] `update` with a callback that returns a relation callback beside an expression runs on Postgres.
- [ ] On MySQL, `update` with a callback that sets the key column by an expression is refused with `ORM.CAPABILITY_MISSING` before any statement.
- [ ] A negative type test, which fails when the check is removed, exists for `update` for each of: a column of another codec, a nullable expression for a non-null field, a column of another enum, an unknown key alone, an unknown key beside a valid field, an unknown key beside a relation callback, and a relation key with a value that is not a callback.
- [ ] On a model without relations, a negative type test exists for an unknown key, a wrong plain value and a column of another codec returned from an `update` callback, and each fails when the change to `MutationUpdateInput` is reverted.
- [ ] No existing type test is changed or removed, other than the four port-test lines and the tests that expected the object form to refuse an expression (amendment 4); tests may be added.
- [ ] A type test for the object form of each of `update`, `updateAll` and `updateAndCount` accepts a column of the field's codec, and refuses a column of another codec, a nullable expression for a non-null field and a list expression for a field that is not a list. The object form of `upsert` still refuses an expression.
- [ ] The integration files that cover the change pass locally on the final commit: the files this slice adds tests to, the three port-test files it edits, and the existing files that run single-row `update` with nested writes and without `RETURNING`. The whole suite is not run locally: the repository's rule and a hook of this session refuse it, and the operator confirmed on 2026-12-02 that a full local run is not wanted. The merge queue runs the whole suite.
- [ ] The diff against the base (`7203ec41c55a4` before the rebase, `origin/main` after it) is at most 1,000 changed hand-written lines. The plan estimates 450; the estimate after the spike was 620, and the slice ended at 757 before the review bot's list check (791 with it). After the amendments of 2026-12-03, the fixes of review round 11 and the rebase onto #31350 it is 981 (922 added, 59 removed). `projects/` and the generated `api.txt` are not counted. The orchestrator measures after every dispatch and tells the operator as soon as the total is likely to exceed 1,000.

## Open questions

None. The operator settled these in this session:

- The union parameter, as in slice 4; the four port-test lines are rewritten, and the change is named in one line under "API changes" with a short upgrade-instructions entry.
- `MutationUpdateValues` is exported.
- For a model without relations, `MutationUpdateInput` is tightened as "Types" describes, to close review finding F1.
- The MySQL and MariaDB containers from the root `docker-compose.yaml` may be started for the live tests.

## References

- Project spec: [`spec.md`](../../spec.md), decisions 1 and 2. Plan entry: [`plan.md`](../../plan.md), "Slice 5, `update-callback`".
- Slice 4: [`../update-all-callback/spec.md`](../update-all-callback/spec.md).
- Open pull requests that change the single-row `update` path, checked on 2026-12-01 and to be checked again before this slice's pull request opens:
  - #31299, slice 4: open, approved. This branch starts from it.
  - #31152, read-back reuse: open, conflicts with `main`. Its rule applies when `update()` sets no field of the record itself. No file in common.
  - #31153, stacked on #31152: changes the branch of `updateFirstGraph` taken when no field is set, and a README paragraph under "Writes without `RETURNING`". This slice edits neither.
  - #31119: two lines in `updateFirstGraph` that drop the caller's filter from the `UPDATE` after a nested write, and a README paragraph. It changes `WHERE`, not `SET`.
  - #31232, draft design: documents only. If it is accepted, `update()` requires a filter on a unique key and a MySQL write returns a key or a count; this slice's tests that filter on another field and its MySQL test of the returned row would be rewritten.
- [ADR 164](../../../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md), updates on a database without `RETURNING`. [ADR 265](../../../../docs/architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md), the return type of the writes.
- Linear: none, by the operator's choice.
