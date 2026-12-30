# Slice: field-conditions

Parent project `projects/orm-update-expressions/`, slice 2 of its plan. This slice implements decisions 16 and 17 of the project spec for the comparisons on an ORM field and for the exported `and`, `or` and `not`. It builds on the condition type of slice 1 (`fns-conditions`).

## At a glance

```ts
// Postgres contract: `views` is pg/int4@1, not null; `bonus` is nullable; `active` is pg/bool@1.
db.Post.where((p) => {
  const a = p.views.gt(100);     // Expression<{ codecId: 'pg/bool@1'; nullable: false }>
  const b = p.bonus.gt(100);     // nullable: true
  const c = p.bonus.eq(null);    // IS NULL: nullable: false
  const d = and(a, b);           // Expression<{ codecId: 'pg/bool@1'; nullable: true }>
  const e = not(a);              // nullable: false
  return or(d, e);
});

const popular = (p: ModelAccessor<Contract, 'Post'>): Condition<Contract> => p.views.gt(100);
db.Post.where(popular);            // compiles
db.Post.where((p) => p.title);     // compile error after this slice
```

Today a field comparison returns a syntax-tree node (`AnyExpression`), `and` and `or` return `AndExpr` and `OrExpr`, and `where` accepts an expression of any codec.

## Chosen design

### What a field comparison returns

A comparison method on a field of the model accessor returns `FunctionCondition<CT, N>`, the type slice 1 declared: an expression of the contract's boolean codec with a nullability. It has `returnType` and `buildAst()` and no methods of its own. `asc` and `desc` do not change.

| Method | Result is nullable when |
|---|---|
| `isNull`, `isNotNull`; `eq`, `neq` given the literal `null` | never |
| `eq`, `neq` otherwise; `like` | the field is nullable, or the operand is an expression typed nullable |
| `gt`, `gte`, `lt`, `lte`, `in`, `notIn` | the field is nullable, or an operand or list element is `null` or an expression typed nullable |

- An expression whose nullability is the wide `boolean` counts as nullable, as in slice 1.
- Every argument a comparison accepts today is still accepted, and no new argument is accepted. `p.id.eq(null)` on a non-null field stays a compile error.
- At run time the result is an expression whose `returnType.codecId` is the id `booleanCodecIdOf(context)` returns and whose `returnType.nullable` follows the same table, read from the field's column and from the values passed. When the type says nullable because a variable may hold `null` and the value passed is not `null`, the run-time value says not nullable. For `in` and `notIn` the run-time value has the field's nullability and the elements of the list are not read (operator, 2026-12-04): the types refuse a `null` element on a field that is not nullable, except on a field whose value type includes `null`, such as a `jsonb` field, where the type says nullable and the run-time value does not. `booleanCodecIdOf` keeps the id it found for an execution context, so a comparison does not search the stack's codecs on every call.
- The syntax tree a comparison builds does not change. `buildAst()` of the result is the node the method returns today.

### The type of the comparison methods

`ComparisonMethods<T, Traits, CodecId>` gains two optional type parameters after `CodecId`: the codec id of the conditions the methods return, and the nullability of the field.

- With both given, the methods return typed conditions. `ModelAccessor`, `CodecField` and `CodecListField` pass the contract's boolean codec id and the field's nullability.
- Without them, the methods return a node, as today. Two users stay in this form: the `having` builder (`HavingComparisonMethods`), and the result of an operation called on a field (`QueryOperationMethod`), which slice 3 changes.

`QueryOperationMethod` and `createExtensionMethodFactory` are not edited in this slice; another session changes them for slice 3. A comparison on the result of an operation, such as `p.title.lower().eq('x')`, therefore keeps returning a node until slice 3.

### `and`, `or`, `not`

| Call | Result |
|---|---|
| `and(...)`, `or(...)` with every operand a typed expression | an expression with the codec id of the operands, nullable when an operand is |
| `not(x)` with a typed expression | an expression with the codec id and the nullability of `x` |
| any of the three with a node among the operands | a node, as today (`AndExpr`, `OrExpr`, `AnyExpression`) |
| `and()`, `or()` with no operand; `all()` | a node, as today |

Those rows state the value at run time. The type agrees with them when the declared operand types decide the row:

| Declared operands | Result type |
|---|---|
| a list of one or more operands, each declared a typed expression | the typed expression of the first two rows above |
| an operand declared a node, or no operand | `AndExpr`, `OrExpr`, `AnyExpression` |
| anything else: a spread of an array variable with no typed operand before it (`and(...conds)`), or an operand declared `Condition<Contract>` | the node type, or an expression with the codec id of the operands' typed members |

- The functions have no contract, so they take the codec id from their operands (project spec, decision 17). `and(p.title)` compiles and returns an expression of the text codec; `where` rejects it.
- At run time the result's `returnType.codecId` is the first operand's.
- In the third row of the second table the types cannot tell which value the call returns: the array may be empty, and a `Condition<Contract>` may be a node. The result is typed as either, so `and(...conds).not()` and a read of `.exprs` stop compiling; `not(and(...conds))` is written instead. `where`, a relation filter and the three functions accept the result when the operands are conditions of the contract.
- `and` and `or` have two declared signatures each: typed operands, and everything else. `Parameters<typeof and>[number]` is `unknown`; code that needs the operand type writes `Condition<Contract>`.

### `Condition` and what `where` accepts

Decided by the operator on 2026-12-02: `Condition` and `WhereCallbackResult` take the contract.

```ts
export type Condition<TContract extends Contract<SqlStorage>> =
  | AnyExpression
  | /* an expression of the contract's boolean codec that is not a list, of any nullability */;
export type WhereCallbackResult<TContract extends Contract<SqlStorage>> = WhereArg | Condition<TContract>;
```

- A boolean column is a `Condition<Contract>`, so `where((p) => p.active)` compiles on every target, as after slice 1.
- Every callback position that returns `Condition` or `WhereCallbackResult` today returns the type for its own contract: the `where` of a collection, of a declared-fields fragment and of a relation mutation filter, and a relation predicate (`some`, `every`, `none`, `count`).
- A node stays accepted in each of these positions.
- A bare `Condition` or `WhereCallbackResult` no longer compiles. This replaces the plan entry's sentence that a callback annotated as returning `Condition` is still accepted: with `Condition<Contract>` it is, with bare `Condition` it is not. The two requirements of the plan entry cannot both hold, because a `Condition` without a contract has to accept the boolean codec of every target, which is any codec.

### What does not change

- A relation's `some`, `every` and `none` return a node (slice 8). Their predicate parameter is narrowed as described above.
- A predicate operation on a field returns a node (slice 3).
- `having` comparisons return a node and `having` accepts only a node. No slice of the plan names them; the operator decided on 2026-12-02 that this slice leaves them.
- The ORM's `fns.and` and `fns.or` keep their signatures. They already compute nullability from a typed operand, so `fns.and(p.views.gt(1), p.id.eq(2))` is typed not nullable after this slice.

## Published API changes

All in `@prisma/orm-family-sql`, path `./orm-client`. Each is named in the pull request's `## API changes` section, and every break the compatibility check reports gets a record in `api-breaks.json`.

| Export | Change |
|---|---|
| `ComparisonMethods` | two optional type parameters; with them the methods return typed conditions |
| `ModelAccessor`, `CodecField`, `CodecListField` and the exports whose types contain them | a comparison on a field returns a typed condition |
| `and`, `or`, `not` | return a typed condition when every operand is typed; return a node or a typed condition when the operand types do not tell which |
| `Condition`, `WhereCallbackResult` | take the contract; a use without a type argument stops compiling |
| `RelationPredicate`, `RelationPredicateInput`, `RelationFilterAccessor`, `ToOneRelationAccessor`, `ToManyRelationAccessor`, the `where` of `Collection` and of a declared-fields fragment, the filter callback of `first` and `firstOrThrow` | the callback returns the condition type of the contract; an expression of another codec is rejected |

## Coherence rationale

One statement, applied to the comparisons on a field and to the three helpers that combine them: the result is an expression of the contract's boolean codec with the nullability of its operands. The reviewer reads one table of nullability rules, the wrapper that turns a comparison's node into an expression, three functions with a typed and a node signature, and the one type that says what `where` accepts. The upgrade instructions belong in the same pull request because the same change breaks an annotation such as `AnyExpression` or bare `Condition`.

## Scope

**In:**

- `sql-orm-client`: the comparison method types and the scalar field accessor; `filters.ts`; `Condition`, `WhereCallbackResult` and the callback positions that use them; the shorthand relation filter, which calls a field's `eq` and `isNull` and needs their nodes.
- Tests: unit tests of `returnType` and of the three helpers; type tests in the ORM against a Postgres, a MySQL and a SQLite contract; the existing tests that compare a comparison with a node.
- The README sentences of `sql-orm-client` that describe a condition.
- Upgrade instructions (`app` and `extension`), regenerated `api.txt`, records in `api-breaks.json`.
- A field comparison as an update value (operator, 2026-12-03). `updateAll` and `updateAndCount` take a callback on main since pull request 31299 (slice 4), so after this slice a field comparison compiles as the value of a boolean field, as `updateAll((a) => ({ active: a.id.gt(1) }))`. That follows from decisions 4 and 16 of the project spec and needs no source change. This slice tests it: type tests that a comparison typed not nullable is accepted by a boolean field that is not nullable and that a nullable comparison is rejected there, and integration tests that the update sets the column to the comparison's value. The project plan gave these tests to slice 8 because slice 4 had not merged when the plan was written.

**Out:**

- Results of operations called on a field, including a comparison on such a result: slice 3.
- Relation conditions, and a relation condition as an update value (`hasPosts: u.posts.some()`): slice 8.
- `having` comparisons.
- The ORM's wrapper of `fns.and` and `fns.or`: slice 8 removes it.
- `fns.not`. The project spec rejects it (decision 17).
- The two failures in `test/integration/test/contract-builder.test.ts` (`InvariantError: The stack registers no codec with the boolean trait`). They come from the base, and the session of slice 1 fixes them.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
|---|---|---|
| A comparison takes another field as its operand through a type that requires the operand to have `isNull` (`NullableColumnOperand`, `HasComparisonMethods` in `types.ts`) | Keep `p.a.gt(p.b)` compiling | The check must not depend on what `isNull` returns. |
| A nullable prepared parameter as the operand of `eq` or `neq` compiles to `IS NOT DISTINCT FROM`, which is never `NULL` | Typed and built nullable by the table; no special case | The type is wider than the value, which is the safe direction. |
| Code generic over the contract, such as `examples/prisma-8-demo/test/fixtures/declaration-library.ts` and a fragment declared for any model | Run the typecheck of every dependent of `sql-orm-client` | A condition's codec id is a deferred type there. It must compile without a change; if it does not, report before editing it. |
| `@prisma/orm-better-auth` types its own `Condition` as `Parameters<typeof and>[number]` and passes the results of `and` and `or` to it | Its `Condition` becomes the ORM client's `Condition` over a generic contract (operator, 2026-12-04); run its typecheck and tests | The rest of its source compiles without a change. A third signature of `and` and `or` that existed only for `Parameters<typeof and>` is removed. |
| A unit-test context whose descriptor registry has no boolean codec | Give the test a boolean codec | No fallback id in source, as in slice 1. |
| Slice 3 changes `QueryOperationMethod` and `createExtensionMethodFactory` in another worktree | Do not edit either | If a change in this slice cannot be made without editing them, stop and report. |
| `pnpm api:compat` could not install the last release on this machine during slice 1 | Try it once; if it fails, say so in the report | The break records then come from the `API compatibility` job of the pull request. |
| Main gained a last type parameter `ListOperand` on `ComparisonMethodFns` and `ComparisonMethods`, and a prepared list parameter as the operand of `in` and `notIn` (pull request 31318), after this slice was written | The two type parameters of this slice come after `ListOperand`; the nullability rule for `in` and `notIn` applies unchanged | `ListParameterOperand` is typed not nullable with elements not nullable, so on a field the result is nullable when the field is. |
| A change to the syntax tree or the SQL of an existing query | Not expected; stop and report | This slice changes what a callback's value is, not what it compiles to. |

## Slice-specific done conditions

- [ ] Type tests show each row of the nullability table once, on one contract, with a case on both sides of each rule, and fail when the computation is replaced by a constant. On each of the three contracts, type tests in the ORM show the codec id of a field comparison and that `where` rejects a field that is not boolean.
- [ ] Type tests show that a callback annotated as returning `Condition<Contract>` is accepted by `where`, `some`, `every` and `none`, and that `and`, `or` and `not` return a typed condition for typed operands and a node for a node operand and for no operand.
- [ ] Unit tests show the run-time `returnType` of a comparison for each row of the table and of `and`, `or` and `not`.
- [ ] `examples/prisma-8-demo` compiles without a change to its source, and `@prisma/orm-better-auth` with one change: the declaration of its `Condition` type.
- [ ] Type tests show a field comparison as the value of a boolean field in the `updateAll` callback: accepted when its nullability fits the field, rejected when it is nullable and the field is not. An integration test on each target whose update-callback tests run locally shows the stored value.
- [ ] The whole integration suite was run locally. Integration tests run only in the merge queue. The only accepted failures are the two named under "Out".
- [ ] `pnpm api:check` passes, and `pnpm check:upgrade-coverage --mode pr --prev <base> --head HEAD` passes, with `<base>` being `0deb4904c360a` while the branch is stacked and `origin/main` after the rebase.
- [ ] The diff against the base is under 1,000 hand-written changed lines. `projects/`, the generated `api.txt` and `api-breaks.json` are not counted (operator, 2026-11-30 and 2026-12-02); the `api-breaks.json` count is reported separately.

## Size

The plan estimates 750 changed lines. This spec's estimate is about 830: source 200, new tests 210, rewritten tests 200, README and upgrade instructions 140, and about 80 for `Condition<Contract>`, which the plan entry did not count. The part most likely to grow is the rewritten tests. The diff is measured after each dispatch against `0deb4904c360a`, and the operator is told as soon as 1,000 looks likely.

## Open questions

None. Three choices in this spec are not stated in the project spec or the plan. The operator made them on 2026-12-02:

- `Condition` and `WhereCallbackResult` take the contract, and a bare use is a recorded break with an upgrade instruction. Not chosen: leaving `where` to accept any codec, and a type parameter for the callback's result on each callback position.
- Lines of `api-breaks.json` do not count toward the limit of 1,000.
- `having` comparisons stay nodes.

The operator made a fourth on 2026-12-03, after the review of dispatch 2 (finding F3 in `code-review.md`):

- A call of `and`, `or` or `not` whose operand types do not tell a node from a typed expression is typed as either. Not chosen: keeping it typed as a node, which lets `and(...conds).not()` compile and fail at run time. Not possible in this slice: always returning an expression, because the functions have no codec id when no operand is typed.

The operator made five more during the walkthrough of the pull request, on 2026-12-03 and 2026-12-04:

- The two forms of the comparison methods are named `UntypedComparisonMethodFns` and `TypedComparisonMethodFns`, each with a comment that states the distinction.
- The boolean codec id is kept per execution context.
- At run time `in` and `notIn` have the field's nullability; the list's elements are not read. The runtime does not handle what the types do not allow.
- `@prisma/orm-better-auth` declares its `Condition` with the ORM client's `Condition`, and the signature of `and` and `or` that existed for `Parameters<typeof and>` is removed.
- The project plan gains slice 12 (`having` comparisons become typed, and the untyped form of the comparison methods is removed) and slice 13 (`and`, `or` and `not` take typed conditions only).

## References

- Project spec: [`../../spec.md`](../../spec.md), decisions 16 and 17.
- Project plan: [`../../plan.md`](../../plan.md), slice 2.
- Slice 1: [`../fns-conditions/spec.md`](../fns-conditions/spec.md), for `FunctionCondition`, `BooleanCodecId` and `booleanCodecIdOf`.
- [ADR 270](../../../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md), the source of the ORM's `fns`.
- [`docs/Public API Compatibility.md`](../../../../docs/Public%20API%20Compatibility.md) and [`upgrade-instructions/README.md`](../../../../upgrade-instructions/README.md).
- Linear: none, by the operator's choice.
