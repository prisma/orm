# Slice spec — `updateAll` and `updateAndCount` take a callback

**Project:** [`orm-update-expressions`](../../spec.md), slice 4 of the [plan](../../plan.md).
**Branch:** `worktree/update-expressions-update-all-callback`, based on `worktree/orm-update-expressions` (pull request #31237) until that merges, then on `origin/main`.

## At a glance

```ts
await db.Post.where({ published: false }).updateAll((p, { fns }) => ({
  slug: p.title,                                         // another column of the same codec
  title: 'Draft',                                        // plain value
  views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),   // raw SQL with a declared codec
}));

const count = await db.Post.where({ published: false }).updateAndCount((p) => ({ slug: p.title }));
```

`slug` is assigned before `title` on purpose: MySQL and MariaDB evaluate `SET` left to right, so with `title` first, `slug` would receive `'Draft'` there.

Each call sends one `UPDATE` whose `SET` holds a bound parameter for a plain value and SQL for an expression. The object form, `updateAll({ title: 'Draft' })`, compiles and behaves as before; the one exception is a value with a `buildAst` method that a cast gets past its types, described under "Run time".

## Chosen design

### Signature

`updateAll` and `updateAndCount` keep one signature each. The `data` parameter becomes a union of the object form and the callback, and the method gains one type parameter, `Values`, which captures the object the callback returns.

```ts
updateAll<Self extends HasWhere, Values>(
  this: Self & HasNoUniqueFilter,
  data:
    | ScalarUpdateInput<TContract, ModelName, State['nsId']>
    | ((
        model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
        tools: ModelCallbackTools<TContract, ModelName, State['nsId']>,
      ) => ExactUpdateValues<Values, TContract, ModelName, State['nsId']>),
  configure?: (meta: MetaBuilder<'write'>) => void,
): AsyncIterableResult<CollectionRowOf<Self & HasRow<CollectionRowOf<this>>>>;
```

`updateAndCount` takes the same `data` and returns `Promise<number>`. The return types do not change.

The callback receives the two arguments a `where` callback receives on the same collection: the model accessor, including the variant's fields after `.variant(...)`, and `{ fns, indexes }`.

The plan entry says "overloads". The operator chose the union parameter in this session, from measurements on a prototype:

| | Two overloads | Union parameter |
|---|---|---|
| `ReturnType<typeof posts.updateAll>` | `any` | the row, as today |
| An object-form mistake | "No overload matches this call" | the same message and position as today |
| One mistake in a callback | reported on the method name | reported on the callback, with the property and the reason in the message |
| Two mistakes in a callback | only the object overload's complaint is printed; the reason is missing | the first wrong property and the reason |

### Types

Two new types in `types.ts`:

```ts
export type ScalarUpdateValues<TContract, ModelName, NsId = never> = ClosedWhenEmpty<
  {
    [K in keyof FieldsOf<TContract, ModelName, NsId> & string]?:
      | FieldInputJsType<TContract, ModelName, K, NsId>
      | Expression<{
          codecId: FieldCodecId<TContract, ModelName, K, NsId>;
          nullable: FieldNullable<TContract, ModelName, K, NsId> extends true ? boolean : false;
          input?: FieldInputJsType<TContract, ModelName, K, NsId>;
        }>;
  } & WithoutDiscriminator<TContract, ModelName, NsId>
>;

export type ExactUpdateValues<Values, TContract, ModelName, NsId = never> = Values &
  ScalarUpdateValues<TContract, ModelName, NsId> & {
    [K in Exclude<keyof Values, keyof ScalarUpdateValues<TContract, ModelName, NsId>>]: never;
  };
```

- `ScalarUpdateValues` is the object a callback may return: each scalar field of the model, optional, as a plain value or an expression. It is what the later slices of this project reuse, and it is exported from `exports/index.ts` beside `ScalarUpdateInput`, so a user can annotate a helper that returns update values.
- `ExactUpdateValues` rejects a key that is not a field of the model. TypeScript does not check an object returned from a callback for extra keys, so the check needs the captured type `Values`. It is not exported.

An expression is accepted for a field when:

- its codec id is the field's;
- it is typed `nullable: false`, when the field is not nullable;
- its type-only `input` member, when it has one, is assignable to the field's input type. This is what tells two enums apart, because every enum shares one codec id.

Type parameters (length, precision, vector dimension) are not checked.

### The accessor's fields gain the type-only `input` member

The enum check needs the accessor's fields to carry `input`, which they do not today. `ScalarModelAccessor` changes so that a field's expression type is:

```ts
Expression<
  {
    codecId: FieldCodecId<TContract, ModelName, K, NsId>;
    nullable: FieldNullable<TContract, ModelName, K, NsId>;
  } & ([NamespaceFieldInputType<TContract, ModelName, K, NsId>] extends [never]
    ? unknown
    : { input?: NamespaceFieldInputType<TContract, ModelName, K, NsId> })
>
```

A field gets `input` only when the contract has a `FieldInputTypes` entry for it. Nothing changes at run time. The operator accepted the consequences:

- `where` becomes stricter, because `fns` comparisons already read `input`: `fns.eq(p.status, 'NOT_A_MEMBER')` stops compiling. The pull request names this under "API changes" and ships upgrade instructions.
- The check compares the member value types of two enums, not their identity. An enum whose members are a subset of the column's is accepted, and two enums with the same members cannot be told apart.
- An expression without `input` (`fns.raw`, the result of a `fns` function, a `CodecField` helper) is checked on codec id and nullability alone.
- A contract without `FieldInputTypes` gets no enum check.

With the prototype of this change, the repo-wide `pnpm typecheck` reported no new error.

### Run time

1. When `data` is a function, the collection builds the model accessor and the callback tools the way `where` does (`createModelAccessor` with `withScopeCopy(this.state.tables)`, `this.#callbackTools(tables)`), calls the callback once, and takes the returned object.
2. The returned object follows the object form's path unchanged: field names are mapped to columns, the discriminator and unknown fields are refused, and update defaults are added (`updateValuesOf` in `storage-rows.ts`).
3. `updateAst` in `mutation-statements.ts` emits the syntax tree of a value that is an expression (`isExpression`: it has a `buildAst` method) and a bound parameter for every other value.

`updateAst` cannot tell which form a value came from, so a value with a `buildAst` method is rendered as SQL in every update that reaches it through `updateRows`: `update`, `updateAll`, `updateAndCount`, and the nested `update` and `updateAll` of a relation. The object form's types refuse an expression, so it gets there only through a cast. `updateAssignments` and `upsertAst`, which also build assignments, keep binding every value. The first version of this slice wrapped a callback's expressions in a class private to the package so that the object form always bound its values; the operator had it removed in review as defensive for no gain, and reversed the project spec's rule with it.

The accessor's column references use the collection's root table alias, the same one the `UPDATE` statement and its `WHERE` use, so an expression in `SET` refers to the row being updated.

Assignments are sent in the order the callback returned them, with update defaults after them. The ORM does not reorder them and does not refuse a read of a column the same update assigns.

### README

`packages/3-extensions/sql-orm-client/README.md` gains a section on the callback form of `updateAll` and `updateAndCount`: the three kinds of value, what the types reject, the limits of the enum check, and one sentence that how the assignments are evaluated is up to the database. The operator had the description of each database's rules removed in review. The `doc-review` skill runs on the section before it is called done.

## Coherence rationale

The slice is one user-visible feature on two functions that share their input type and their run-time path. The accessor change belongs to it because the enum check, which the plan puts in this slice, cannot be written without it, and shipping the callback without the enum check would let `status: p.role` compile. A reviewer reads one type (`ScalarUpdateValues`), one helper, one changed signature used twice, one run-time path of three steps, and the tests for them.

## Scope

**In:**

- The signatures of `Collection.updateAll` and `Collection.updateAndCount`, and the callback branch in their implementations.
- `ScalarUpdateValues`, `ExactUpdateValues`, and the `input` member on the accessor's fields, in `types.ts`.
- The check for an expression in `updateAst` in `mutation-statements.ts`.
- Type tests, unit tests, and integration tests on Postgres, SQLite, MySQL and MariaDB.
- The README section, the upgrade instructions for the stricter `where`, and the recorded public API (`api.txt`) of the packages that publish the ORM client.

**Out:**

- Single-row `update` (slice 5), the nested `update` and `updateAll` of a relation callback (slice 6), and reading a field stored in a variant's own table (slice 7).
- Typed conditions as values (slices 1, 2 and 8) and numeric operations (slices 9 and 10). In this slice a value is a plain value, a column of the same codec, an existing operation called through `fns` whose return codec matches, or `fns.raw` with a declared codec.
- The result of an operation called as a method on a field, such as `p.title.fullTextHeadline(q)`. It is not an expression until slice 3; `fns.fullTextHeadline(p.title, q)` is.
- `upsert`, and any change to the object form's types or behaviour beyond the `buildAst` check described under "Run time".

## Contract impact

None. `contract.json`, `contract.d.ts` and the contract hashes do not change.

## Adapter impact

None. The Postgres, SQLite and MySQL adapters already render an expression on the right-hand side of `SET` (`renderUpdate` in each). The integration tests of this slice are the first to send one through the ORM.

## ADR pointer

This slice writes no ADR. The project writes the ADR for the callback form at close-out. ADR 265's statement that `ReturnType` of a write gives the row stays true, and the three assertions on `updateAll` in `collection-guards.types.test-d.ts` pass unchanged.

## Pre-investigated edge cases

| Case | Behaviour in this slice |
|---|---|
| `{ title: p.title, nope: 1 }` and `{ nope: 1 }` returned from a callback | Compile errors. Measured on the prototype. |
| `() => ({})` | Compiles. At run time it behaves as `updateAll({})` and `updateAndCount({})` do today; `test/statement-graph/update-with-nothing-to-set.test.ts` shows that behaviour. |
| A callback with a block body and `return` | Compiles and is checked. An error is reported on the callback, as for an expression body. |
| A helper generic over the model that passes `ScalarUpdateInput<Contract, M>` (`model-with-no-fields.types.test-d.ts:152`) | Keeps compiling. Measured on the prototype. |
| `{ title: null }` for a non-null field | Rejected. The message is "The intersection 'ExactUpdateValues<…>' was reduced to 'never' because property 'title' has conflicting types". The implementer may change how `ExactUpdateValues` is written to improve messages, as long as every case in this table and under "Done conditions" keeps its result. |
| `{ views: p.comments.count() }` | Compile error today: a relation's `count()` is an order, not an expression. No test holds this in place, because the `relation-count-value` slice makes it a value. |
| A relation callback (`posts: (posts) => …`) in the returned object | Compile error: `updateAll` takes scalar fields only. |
| The discriminator field | Compile error through `WithoutDiscriminator`, and `ORM.FIELD_IMMUTABLE` at run time, as in the object form. |
| A scalar `fns.raw` for a list column | Compiles. The accessor's types carry no list marker, so only a column copy between a list and a scalar column is rejected, through `input`. `.returns(...)` declares a codec and the types do not check whether the SQL produces a list. Postgres, the only target with list fields, decides: measured on PGlite during the build, a single value is refused (`malformed array literal: "x"`, SQLSTATE `22P02`) and `ARRAY[…]` is accepted. No committed test runs it. |
| A syntax-tree node returned from a callback, such as `p.views.gt(100)`, which is what a field comparison returns until the typed-conditions slices | A type error on every contract whose types resolve. Reached through a cast, or on a field whose input type is `any` or `unknown`, it is bound as a parameter, as in the object form: measured on PGlite, a boolean or integer column refuses it, and a text or jsonb column stores the node's JSON. The operator decided against a run-time refusal: a condition is a valid value for a boolean column, and once the `field-conditions` slice makes a field comparison return a typed expression, this slice's code accepts it without further change. |
| A value that reads a field stored in a variant's own table | Compiles, and the database refuses the statement because the variant's table is not part of the `UPDATE`. Measured on Postgres in dispatch 3: `missing FROM-clause entry for table "features"`, SQLSTATE `42P01`. The operator chose to leave this until slice 7; the README section names it. |
| A key column set by an expression on a database without `RETURNING` | `updateAll` is refused with `ORM.CAPABILITY_MISSING` by the existing check in `statement-graph/update.ts`. One unit test covers it for the callback form. |
| A value that has a `buildAst` method | Treated as an expression, in the callback's result and, when a cast gets it past the types, in the object form. |
| A call with one explicit type argument, `updateAll<X>(…)` | Stops compiling, because the method has two type parameters. No call in this repository passes one. Named under "API changes". |
| `p.status.eq(p.role)` on two different enums | Still compiles. Comparison methods take the field's input type or an expression checked by codec; this slice does not change them. |

## Slice-specific done conditions

- [ ] `updateAll` and `updateAndCount` with a callback run on Postgres, SQLite, MySQL and MariaDB with a plain value, a column copy and `fns.raw` in one call, and each sends one `UPDATE` for the assignment. The Postgres and SQLite tests are in `test/integration/test/sql-orm-client/`, the MySQL and MariaDB tests in `packages/3-targets/mysql/3-live-tests/test/suites/orm-writes.ts`.
- [ ] A negative type test, which fails when the check is removed, exists for each of: a column of another codec, a nullable expression for a non-null field, a column of another enum, `fns.raw` with another codec, a wrong plain value, an unknown key alone, and an unknown key beside a valid one.
- [ ] A unit test shows that assignments are sent in the order the callback returned them.
- [ ] No existing type test changes, including the `ReturnType` assertions in `collection-guards.types.test-d.ts`.
- [ ] The pull request's "API changes" section names the new form of `updateAll` and `updateAndCount` with the second type parameter, the export `ScalarUpdateValues`, and the `input` member on accessor fields with the stricter `where`. An `extension` and an `app` upgrade-instructions fragment cover the stricter `where`.
- [ ] The diff against the base branch is at most 1,000 changed hand-written lines; the target is 800. This file and the slice plan are not counted. If the slice cannot fit, work stops and the operator decides.

## Open questions

None. The operator settled these in this session:

- The enum check is done by adding `input` to the accessor's fields, with the consequences listed above.
- One signature with a union parameter and the `Values` type parameter, not overloads.
- A read of a field in a variant's own table is left as a database error until slice 7.
- A syntax-tree node returned from a callback gets no run-time refusal. Conditions as values arrive with the `field-conditions` slice.
- In the review of the pull request: no marker class, and a value with a `buildAst` method is an expression in both forms; no test for limits a later slice removes, since no release happens between the slices, while the README and skill sentences about those limits stay until the slice that removes the limit rewrites them; no test or README text for how a database evaluates `SET`; a relation's `count()` as a value becomes slice 11, `relation-count-value`.
- The MySQL and MariaDB containers from the root `docker-compose.yaml` may be started for the live tests.

## References

- Project spec: [`spec.md`](../../spec.md), sections "Decisions" (the callback form, the value check, assignment order, a value with `buildAst` is an expression) and "Cross-cutting requirements".
- Plan entry: [`plan.md`](../../plan.md), "Slice 4, `update-all-callback`".
- Open pull requests that change the same code, checked on 2026-11-27 and to be checked again before this slice's pull request opens:
  - #31237, the project's spec and plan: open, approved. This branch starts from it.
  - #31232, draft design for write statements: open, draft, documents only. If it is accepted, `updateAll` on MySQL returns a count and the statement-graph code this slice calls is rebuilt; the MySQL test of returned rows would be rewritten.
  - #31153: one line in `storage-rows.ts` and the README. #31119: two README lines. #31152: no file in common.
- [ADR 164](../../../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md), updates on a database without `RETURNING`. [ADR 265](../../../../docs/architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md), the return type of the writes. [ADR 270](../../../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md), the `{ fns, indexes }` argument.
- Linear: none, by the operator's choice.
