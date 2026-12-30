# Slice: fns-conditions

Parent project `projects/orm-update-expressions/`, slice 1 of its plan. This slice implements decisions 15 and 16 of the project spec for the conditions that `fns` produces, in the SQL query builder and in the ORM's callbacks.

## At a glance

```ts
// SQLite contract: `active` is sqlite/boolean@1, not null; `admin` is nullable.
db.account.select('id').where((f) => f.active);                               // compiles after this slice
db.account.select('id').where((f, fns) => fns.and(f.active, fns.gt(f.id, 1))); // compiles after this slice

const a = fns.gt(f.id, 1);        // Expression<{ codecId: 'sqlite/boolean@1'; nullable: false }>
const b = fns.eq(f.admin, true);  // Expression<{ codecId: 'sqlite/boolean@1'; nullable: true }>
const c = fns.eq(f.admin, null);  // IS NULL: nullable: false
const d = fns.and(a, b);          // nullable: true
```

Today every condition is typed and built as `pg/bool@1` on every target. On a MySQL or SQLite contract a boolean column therefore is not a condition, and a condition's nullability is `boolean` whatever its operands are.

## Chosen design

### The condition type

`relational-core` exports the type of a condition's field with two parameters. `BooleanCodecType` stays in `functions.ts`; `BooleanCodecId` is in `functions.ts` too, built from the private `CodecIdsWithTrait` (in `codec-ids-with-trait.ts`) it is built from, and is public through that module only:

```ts
export type BooleanCodecId<CT> = /* the codec ids in CT whose traits include 'boolean' */;
export type BooleanCodecType<CT, N extends boolean = boolean> = {
  codecId: BooleanCodecId<CT>;
  nullable: N;
};
```

- A condition is `Expression<BooleanCodecType<CT, N>>`. `CT` is the contract's codec types, as `BuiltinFunctions<CT>` already receives them.
- `BooleanCodecId` reuses `CodecIdsWithTrait`, which `TraitExpression` already uses. It has no branch for codec types without a concrete contract (operator decision of 2026-12-01).
- `BooleanCodecType` keeps its name. It changes from a fixed object type to a generic one. This is the type later slices import. It is published at `@prisma/orm-family-sql/builder/types` only: `main` stopped publishing `./relational-core/functions` in pull request 31276, before this slice was rebased.

### Nullability of each function's result

| Function | Result is nullable when |
|---|---|
| `eq`, `ne` with a literal `null` operand | never (`IS NULL`, `IS NOT NULL`) |
| `eq`, `ne` otherwise | an operand is an expression typed nullable |
| `gt`, `gte`, `lt`, `lte` | an operand is an expression typed nullable, or `null` |
| `in`, `notIn` with a list | the tested expression is typed nullable, or a list element is an expression typed nullable or `null` |
| `in`, `notIn` with a subquery | the tested expression or the subquery's column is typed nullable |
| `in`, `notIn` with a list expression | the tested expression or the list expression is typed nullable |
| `eq`, `ne` of a list expression and a literal `null` | never |
| `eq`, `ne` of two list expressions | either list expression is typed nullable |
| `eq`, `ne` of a list expression and an array value | the list expression is typed nullable |
| `exists`, `notExists` | never |
| `and`, `or` | an operand is an expression typed nullable, or `null`; with no operand, never |

- An expression whose nullability is the wide `boolean` counts as nullable.
- A raw operand of `eq` or `ne` typed `T | null` does not make the result nullable: at run time it is either `IS NULL` or a comparison with a non-null value.
- Every call that compiles today still compiles. `fns.and(x, null)` and `fns.in(f.id, [1, null])` keep compiling and are typed nullable.
- The four list-expression rows were added on 2026-12-02, when `main` gained these forms (a prepared list parameter, a list column or a raw list as an operand). They apply the rules of the rows above them. Whether the elements of a list expression may be `null` is not counted; the operator has not decided on that yet. `main`'s widest `eq`/`ne` list signature, whose second operand is typed as a list expression, an array or `null`, is typed nullable.
- The run-time `returnType.nullable` of a condition is computed from the operands by the same table, so the value agrees with its type.

### Operands of `and` and `or`

`and` and `or` take `CodecExpression<BooleanCodecId<CT>, boolean, CT>`: a condition, a column of the contract's boolean codec, a JavaScript boolean, or `null`.

### The SQL query builder's callbacks

`ExpressionBuilder` (the type of `where` on select, update and delete, of join `on`, and of `WhereFilter`) and `having` return `Expression<BooleanCodecType<QC['codecTypes']>>`. They accept a nullable condition, as today.

### Run time

- `createFunctions(operations, rawCodecInferer, booleanCodecId)` gains a third parameter, `booleanCodecId: string`: the id of the stack's codec with the `boolean` trait. `createAggregateFunctions` gains the same parameter after its registry. Neither function is published any more (operator decision of 2026-12-01, see Open questions).
- Every built-in condition is built with `returnType.codecId` set to it.
- A stack must register a codec with the `boolean` trait. When none does, the lookup fails with an invariant error, so `sql()` and the ORM's callbacks fail on such a stack whether or not a condition is built. There is no public error code for it (operator decision of 2026-12-01).
- One function in `relational-core`, `booleanCodecIdOf` in `functions.ts`, takes an execution context and finds the id in its `CodecDescriptorRegistry` (`values()`, first descriptor whose `traits` include `boolean`). It returns the id typed as `BooleanCodecId` of the context's contract; the one cast for that is inside it (operator decision of 2026-12-01). `sql()` calls it once and stores the result on `BuilderContext`; the ORM's `createOrmFunctions` calls it for each callback, creates `fns` with the contract's types, and calls the query builder's `and` and `or` with checked operand types.
- The id cannot come from `RawCodecInferer.inferCodec(true)`: the SQLite adapter returns `sqlite/integer@1` for a boolean.

### A projected condition on MySQL and SQLite

The query builder stamps a codec on a projected expression when the stack registers the expression's codec id. `pg/bool@1` is not registered on MySQL or SQLite, so a projected `fns.eq(...)` is returned there as the driver's raw value today: the number `1` or `0` on SQLite, and the text `'1'` or `'0'` on MySQL and MariaDB, whose driver reads integers as text. `test/integration/test/sql-builder/sqlite-comparison-projections.test.ts` asserts this. After this slice the projection carries the target's boolean codec and is decoded to `true` or `false`, which is also what its row type says. That test changes to expect booleans.

On Postgres the decoded value does not change. The row type of a projected condition narrows from `boolean | null` to `boolean` when its operands are not nullable.

### The ORM's `fns`

- `OrmFunctionsOf` takes the comparison functions from `BuiltinFunctions<CT>` unchanged, so they return the contract's condition type.
- `OrmLogicalFunction<CT>` (`fns.and`, `fns.or`) takes `AnyExpression | CodecExpression<BooleanCodecId<CT>, boolean, CT>`. Its result is nullable by the table above, and also when an operand is a syntax-tree node, whose nullability is not known.
- At run time a node operand is wrapped as an expression of the stack's boolean codec with `nullable: true`, in place of the fixed `pg/bool@1`.
- `FunctionCondition<CT, N extends boolean = boolean>` is `Expression<BooleanCodecType<CT, N>>`. It is declared once, in `relational-core`, which uses it in the signatures of the built-in functions; the ORM client re-exports it.
- `WhereCallbackResult` has no type parameter, as on the base. It accepts a filter or a `Condition`. `where((p) => p.active)` compiles on every target.
- `Condition`, the operand type of the exported `and`, `or` and `not`, has no contract to read. Its `fns` half becomes an expression of any codec (`Expression<{ codecId: string; nullable: boolean; many?: never }>`), so a condition from `fns` of any target is accepted. Accepted consequence: `and(p.title)` compiles. Postgres rejects the query. The other databases convert the value to a number and filter rows by it. Run on 2026-11-30 with a text column as the condition, on SQLite in memory, MySQL 8.4 and MariaDB 10.11 with their default SQL modes: a read returns the rows whose text starts with a non-zero number on all three, with no error; an update fails with error 1292 on MySQL and MariaDB; a delete fails with error 1292 on MySQL and deletes those rows on MariaDB. Slice 2 retypes these three functions.
- Every ORM callback position that accepted a value typed `Condition` on the base still accepts one: the `where` of a collection, of a declared-fields fragment and of a relation mutation filter, and a relation predicate (`some`, `every`, `none`, `count`). User code passes them a function annotated as returning `Condition` (`const byId = (a): Condition => and(a.id.eq(1)); accounts.where(byId)`), and `Condition` is not assignable to `FunctionCondition<CT>`. Accepted consequence, decided by the operator on 2026-11-30: in the ORM, `where((p) => p.title)` compiles until slice 2, with the same result in the database as `and(p.title)`. The SQL query builder's `where` keeps rejecting a non-boolean column.
- A function typed as a `RelationPredicate` is passed to `where` in existing code, so what a relation predicate returns is accepted by `where`.
- Field comparisons, operations on fields and relation conditions keep returning nodes.

## Published API changes

All in `@prisma/orm-family-sql`. Each is named in the pull request's `## API changes` section. Every break that the compatibility check reports is recorded in `api-breaks.json`:

- `@prisma/orm-family-sql`: 14 new records for changed types, 2 new records for the two functions that are no longer published, and 23 existing records whose fingerprint changed.
- `@prisma/orm-postgres`, `-mysql`, `-mariadb`, `-sqlite`: 4 new records each: for the forwarded names `BooleanCodecType` and `FunctionCondition`, and for `createFunctions` and `createAggregateFunctions`, which they no longer forward.

| Export | Change |
|---|---|
| `BooleanCodecType` (`./builder/types`) | gains the parameters `<CT, N>`; a use without type arguments stops compiling |
| `createFunctions`, `createAggregateFunctions` (`./builder/runtime`) | no longer published |
| `BuiltinFunctions`, `Functions`, `AggregateFunctions`, `OrmFunctions`, `OrmFunctionsOf` | each condition's return type names the contract's boolean codec and a computed nullability |
| `SelectQuery.where`, `UpdateQuery.where`, `DeleteQuery.where`, `GroupedQuery.having`, the join methods, `WhereFilter` | the callback's return type names the contract's boolean codec |
| `FunctionCondition` (`./orm-client`) | gains a codec-types parameter and a nullability parameter |
| `Condition`, `WhereCallbackResult` (`./orm-client`) | the `fns` half accepts an expression of any codec |
| The callback of the ORM's `where` and of a relation filter (`RelationPredicate`, not exported by name) | may return an expression of any codec until slice 2 |

## Coherence rationale

One statement, applied where `fns` is typed and where it is built: a condition is an expression of the contract's boolean codec, with the nullability of its operands. The reviewer reads one type, one table of nullability rules, one run-time parameter passed to the same function at each call site, and the acceptance types that must follow so that code compiling today on MySQL and SQLite keeps compiling.

## Scope

**In:**

- `relational-core`: the condition type, the signatures of the built-in functions, the run-time `returnType`, the function that finds the boolean codec id.
- `sql-builder`: `ExpressionBuilder`, `having`, `BuilderContext`, the call sites of `createFunctions` and `createAggregateFunctions`.
- `sql-orm-client`: `FunctionCondition`, `WhereCallbackResult`, `Condition`, `OrmLogicalFunction`, `callback-tools.ts`.
- Tests: unit tests of `returnType`; type tests against a Postgres, a MySQL and a SQLite contract in the query builder and the ORM; a SQLite integration test of `where` on a boolean column and of `fns.and` with one; the changed SQLite projection test.
- The README sentences of `sql-builder` and `sql-orm-client` that describe a condition.
- Upgrade instructions (`app` and `extension`), regenerated `api.txt`, records in `api-breaks.json`.
- The removal of `createFunctions` and `createAggregateFunctions` from the exports of the query builder's runtime entry. The upgrade instruction `platform-paths-an-extension-uses` is not changed: it was released with 8.0.0-rc.26, where `createFunctions` is published at that entry, and the branch's earlier edit to it was dropped in the rebase of 2026-12-02.

**Out:**

- Field comparisons and the exported `and`, `or`, `not` returning typed conditions: slice 2.
- Results of operations called on a field, including predicate operations declared as `pg/bool@1` by the Postgres target and extensions: slice 3.
- Relation conditions: slice 8.
- A condition as an update value: slices 4 and 8.
- `fns.not`. The spec rejects it (decision 17).
- The ADR for typed conditions: project close-out.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
|---|---|---|
| A signature in the nullability table cannot be typed so that every call compiling today still compiles | Stop and ask the operator | Do not drop `null` from an operand type or change the rule to make the types work. |
| Hand-written codec type maps in tests that declare `pg/bool@1` without the `boolean` trait (`relational-core/test/scalar-list-ops.test-d.ts`, `sql-builder/test/types/scalar-list-ops.types.test-d.ts`) | Add the trait | With no codec carrying the trait, the condition's codec id is `never`. |
| Unit-test contexts whose descriptor registry has no boolean codec | Give the test a boolean codec | Do not add a fallback id in source. |
| The MySQL boolean codec decoding a projected comparison | Check what the driver returns for `SELECT a = b` and that `mysql/boolean@1` decodes it | The live suites need a MySQL server; if one cannot run here, say so in the report. |
| `@prisma/orm-better-auth` types its own `Condition` as `Parameters<typeof and>[number]` and its own collection interface | Run its typecheck | It must compile without a change to its source; if it does not, report before editing it. |
| Generic code over `TContract` that returns a `fns` condition | Run the typecheck of every dependent of the three packages | The condition's codec id is a deferred conditional type there. |
| Exactly one codec has the `boolean` trait | Assumed, as the project spec states | With two, the condition type names both. Not handled. |

## Slice-specific done conditions

- [ ] Type tests show the nullability of each row of the table above once, on one contract in the query builder, and fail when the nullability computation is removed. On each of the three contracts, in the query builder and in the ORM, type tests show the codec id of a condition, that `where` accepts a boolean column, and that `fns.and` accepts a boolean column. In the query builder they also show that `where` rejects a non-boolean column. In the ORM a type test shows that a callback annotated as returning `Condition` is accepted by `where`, `some`, `every` and `none`. The nullability types do not depend on the contract, so the table is not repeated per contract.
- [ ] The project-DoD item "On a MySQL and a SQLite contract, the SQL query builder's `where` accepts a boolean column and `fns.and` accepts one as an operand" is met.
- [ ] `pnpm api:check` passes, and the `API compatibility` job of the pull request reports no unrecorded break. (`pnpm api:compat` cannot install the last release on the machine this slice was written on.)
- [ ] `pnpm check:upgrade-coverage --mode pr --prev <base> --head HEAD` passes, with `<base>` being `origin/main` since the rebase of 2026-11-30.
- [ ] The diff against the base is under 1,000 hand-written changed lines.

## Size

The plan estimates 450 changed lines. This spec's estimate is about 600: source 230, tests 300, README, upgrade instructions and records 70. The difference is the third parameter of `createFunctions` (14 call sites in source, 26 in tests) and the ORM acceptance types, which the plan entry did not count. After dispatch 1 (442 changed lines outside `projects/`) the estimate for the slice is about 700.

Measured against `origin/main` (`13ac47d1ea53d`) on 2026-12-01 after the walkthrough changes, outside `projects/` and the generated `api.txt`: 1,225 changed lines without the five `api-breaks.json` files, 1,571 with them (against `af32d5340aa48`, after the second rebase). Before those changes the counts were 875 and 1,147.

Measured against `origin/main` (`93238f150c4d4`, the release of 8.0.0-rc.26) on 2026-12-02: 1,336 changed lines without the five `api-breaks.json` files, 1,669 with them. The records were written again against 8.0.0-rc.26 (21 in `@prisma/orm-family-sql`, 4 in each target package); `main`'s records for earlier releases are unchanged. `pnpm api:compat` cannot install the release locally, so the fingerprints are computed from the committed `api.txt` and the `API compatibility` job is the check.

## Open questions

None. Four choices in this spec are not stated in the project spec. The operator approved them on 2026-11-27:

- `createFunctions` and `createAggregateFunctions` gain the required `booleanCodecId` parameter. The operator does not count these two functions as public API and wants no break record for them. If `pnpm api:compat` reports them as breaks anyway, report that to the operator; do not add a record without asking. (Superseded on 2026-12-01; see below.)
- A projected condition on MySQL and SQLite is decoded to a boolean, and the existing SQLite test that expects `1` and `0` changes.
- The exported `and`, `or` and `not` of the ORM client accept an expression of any codec until slice 2.
- `BooleanCodecType`, `FunctionCondition` and `WhereCallbackResult` keep their names and gain type parameters, which is a recorded break of three published types. (Changed on 2026-11-30 for `WhereCallbackResult`; see below.)

Two more choices were decided by the operator on 2026-11-30, after the review of dispatch 3 found that a callback annotated as returning `Condition` no longer compiled when passed to `where` or to a relation filter:

- The ORM's `where` and relation filters accept an expression of any codec until slice 2, so that such a callback keeps compiling. The alternative, keeping them strict and recording the break with an upgrade instruction, was not chosen.
- `WhereCallbackResult` does not gain a type parameter in this slice: with the choice above the parameter would change nothing. The recorded break is of two published types, `BooleanCodecType` and `FunctionCondition`. (The compatibility check reported more; see below.)

Decided by the operator on 2026-12-01, after the `API compatibility` job of the pull request reported the two functions and 36 other exports:

- `createFunctions` and `createAggregateFunctions` are no longer published. Nothing in the repository imported them through the published path `@prisma/orm-family-sql/builder/runtime`. The check reports a removed export as a break, so each has one record, and the upgrade instructions say that the two names are gone.
- The check reports a break for every export whose type contains a changed type, not only for `BooleanCodecType` and `FunctionCondition`. All of them are recorded, as listed under "Published API changes".

Decided by the operator on 2026-12-01 in a walkthrough of the pull request:

- `BooleanCodecId` has no branch for codec types without a concrete contract, and `N` has no default in the signatures of the comparisons.
- The boolean codec id is a `string` at run time. The lookup fails with an invariant error on a stack without a boolean codec; the error code `RUNTIME.BOOLEAN_CODEC_MISSING` and its section in the error reference are removed.
- `FunctionCondition` is declared once, in `relational-core`.
- The ORM recognises a filter node by its `kind`, through the new guard `isExpressionNode` in `relational-core`.
- The Postgres test `raw-sql-composition.test.ts` builds each case through a real `sql()` callback.
- The limit of 1,000 changed lines no longer stops the slice.

After a review comment on the pull request (2026-12-01): `booleanCodecIdOf`, `isExpressionNode` and `BooleanCodecId` are not published. They exist only so that the query builder and the ORM client can reach them, and `packages/9-public/AGENTS.md` says such an export does not belong in a package users depend on. They are exported from the `functions` path of `relational-core`, which is not published. The operator decided on the same day that the upgrade instructions do not mention code typed without a concrete contract.

After the second rebase (2026-12-01, `main` at `af32d5340aa48` with slice 4 merged): `updateAll` accepts a condition from `fns` as the value of a non-null boolean field when none of its operands is nullable, because the condition is typed non-null. On `main` it was refused, since every condition was typed nullable. A condition with an ORM filter operand is accepted only for a nullable field. A type test states both cases; no test runs such an update against a database in this slice. Slice 4's spec says conditions as values arrive with `field-conditions`; this is earlier than that for `fns` conditions.

The operator also ruled on 2026-11-30 that the files under `projects/` do not count toward the limit of 1,000 changed lines.

## References

- Project spec: [`../../spec.md`](../../spec.md), decisions 15 and 16; decision 17 for what later slices change.
- Project plan: [`../../plan.md`](../../plan.md), slice 1.
- [ADR 270](../../../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md), the source of the ORM's `fns`.
- [`docs/Public API Compatibility.md`](../../../../docs/Public%20API%20Compatibility.md) and [`upgrade-instructions/README.md`](../../../../upgrade-instructions/README.md).
- Linear: none, by the operator's choice.
