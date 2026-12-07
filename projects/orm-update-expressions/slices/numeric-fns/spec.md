# Slice: numeric-fns

_Parent project: `projects/orm-update-expressions/`. This is slice 9 of its plan. Outcome it contributes: `add`, `subtract`, `multiply` and `divide` exist in each SQL target, in the registry of its execution contexts and in the `QueryOperationTypes` of its contracts, so slice 10 can put them on ORM fields._

> **Amended 2026-11-30 by the operator's decision.** The first version of this spec defined `divide` in the family with the template `({{self}} / {{arg0}})`. Tests on real databases showed that this cannot be read on MySQL for an integer column (MySQL returns a decimal, and the integer codec refuses it) and that on SQLite a plain-number divisor gives a fraction that an update stores in an integer column. The operator decided: `divide` moves out of the family into each target, returns a float on SQLite and a decimal on MySQL and MariaDB, and MySQL, MariaDB and SQLite gain integer division as a separate operation. Section 4 holds the design. This departs from decisions 11, 13 and 14 of the project spec as written; the operator amends `projects/orm-update-expressions/spec.md`, and the sentences that no longer match are listed at the end of section 4.

> **Amended 2026-12-03 by the operator's decision.** The slice first declared each operation's field method as a type function of the field (`OperationMethod`, `ApplyOperationMethod` and an optional `fieldMethod` member in `@internal/sql-contract`) and derived `impl` from it. In the review of the pull request the operator decided that an operation's `impl` is a generic function written directly, and that the method form is a second generic signature in an optional `method` member, added in slice 10 (project spec, decision 12). The declaration and the helper types were removed. Sections 1, 2 and 4 and "What a spike found" describe the result.

> **Amended 2026-12-03 by the operator's decisions in the second review of the pull request** (project spec, decision 11). Two things changed, and sections 2, 3 and 4 describe the result.
> - The SQL family contributes no operation. The slice first had the family contribute `add`, `subtract` and `multiply` through a registration in `createExecutionContext`, the family's type in every emitted `contract.d.ts`, a slot on the family pack and a re-export in every types module. All of that was removed; each target declares the three beside its division.
> - An operation builds a `BinaryExpr`, not an `OperationExpr` with a lowering template. `BinaryOp` gained arithmetic members, each target's entry builds the whole tree of its operation, and the three adapters render the new operators.

> **Amended 2026-12-04 by the operator's decisions in the third review of the pull request** (project spec, decision 11). Sections 2 and 3 describe the result.
> - The entry factory returns the exact entry type, `NumericOperationEntry<CT, ResultCodecIds>`; the separate run-time entry type is removed.
> - `BinaryOp` is an open set. A renderer refuses an operator it has no token for.
> - Every binary expression and every operation template renders inside its own parentheses, in all three adapters. No adapter distinguishes arithmetic from other binary operators.
> - `main` was merged twice, with #31320, which reserves the target operation names and keys the operation registry by name and codec.

> **Amended 2026-12-07 by the operator's decisions in the fourth review of the pull request.** The adapters hold no grouping logic: a null check, `NOT`, `EXISTS` and a raw SQL expression render their own parentheses too, and nothing decides parentheses from the kind of a child node. Section 3 describes the result.

## At a glance

The SQL query builder's `fns` gains `add`, `subtract`, `multiply` and `divide` on Postgres, MySQL, MariaDB and SQLite, and integer division on MySQL, MariaDB and SQLite. `add`, `subtract` and `multiply` return an expression of their first argument's codec, nullable when either argument is. Each target declares its operations, and `divide` has the result type its database computes.

```ts
await db.sql.public.post
  .update((f, fns) => ({ views: fns.add(f.views, 1) }))
  .where((f, fns) => fns.eq(f.id, id));

await db.sql.public.post
  .select('id')
  .select('score', (f, fns) => fns.multiply(f.views, 2))
  .where((f, fns) => fns.gt(fns.subtract(f.views, f.bonus), 10));
```

The snippets in this spec are illustrative. Before a dispatch treats one as fact, it re-verifies it against the shipped code.

## Chosen design

The slice implements decisions 9 and 11 to 14 of the project spec, except for `divide`, which follows section 4. Two places where the spec's sketch cannot be written literally are listed under "What a spike found".

### 1. The declaration: `impl` written directly (decision 12)

This slice adds nothing to `@internal/sql-contract`. `QueryOperationTypeEntry` is what it is on main:

```ts
export type QueryOperationTypeEntry = {
  readonly self?: QueryOperationSelfSpec;
  readonly impl: (...args: never[]) => QueryOperationReturn;
};
```

A numeric operation's `impl` is a generic function type with two overloads (section 2). Slice 10 adds the optional `method` member that decision 12 describes, and the method signatures of the numeric operations.

### 2. The entry type and the entry factory (decisions 9, 11, 13, 14)

`@internal/sql-relational-core` defines what a target needs to declare a numeric operation, in its own file beside the built-in functions (`src/functions.ts`): the entry type and the function that builds a run-time entry. It defines no operation itself.

The names this slice adds to `@internal/sql-relational-core` are exported from the path `query-operations`, published as `@prisma/orm-family-sql/relational-core/query-operations`. The operator decided this on 2026-12-01, after main stopped publishing the `functions` path (#31276); `functions` stays unpublished and keeps the names it has on main.

```ts
export type SameCodecIds<CodecId extends string> = { readonly [K in CodecId]: K };

export type NumericOperationEntry<
  CT extends CodecTypesBase,
  ResultCodecIds extends Readonly<Record<string, string>> = SameCodecIds<NumericCodecId<CT>>,
> = {
  readonly impl: {
    <CodecId extends keyof ResultCodecIds & string, Nullable extends boolean>(
      self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
      other: NoInfer<
        | Expression<{ codecId: CodecId; nullable: false; many?: never }>
        | CodecValue<CodecId, false, CT>
      >,
    ): Expression<{ codecId: ResultCodecIds[CodecId]; nullable: Nullable }>;
    <CodecId extends keyof ResultCodecIds & string, Nullable extends boolean>(
      self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
      other: NoInfer<Expression<{ codecId: CodecId; nullable: boolean; many?: never }>>,
    ): Expression<{ codecId: ResultCodecIds[CodecId]; nullable: true }>;
  };
};
```

- `ResultCodecIds` maps each codec id the operation accepts to the codec id of its result. The default maps every codec with the `numeric` trait in the contract's codec types to itself, which is what `add`, `subtract` and `multiply` use.
- The argument is a plain value of the codec's input type, or an expression of the same codec id as the first argument. An expression of another numeric codec, a value of another type and a plain `null` are compile errors. `NoInfer` keeps TypeScript from inferring the union of two codec ids from the two parameters, which would accept an expression of another numeric codec.
- The result is nullable when the first argument is nullable or the other argument is a nullable expression.

`NumericCodecId<CT>` is `CodecIdsWithTrait<CT, ['numeric']>`. A contract written in TypeScript has to be able to name that type in its inferred type, so `CodecIdsWithTrait` is exported from the `expression` path; the operator decided on 2026-12-03 that it is a published name.

**The entries carry no `self` in this slice.** The operator decided this on 2026-11-27. The ORM puts every operation registered with a `self` trait on matching fields, at run time (`model-accessor.ts`, the lookup `context.queryOperations.byCodecId.get(column.codecId)`, since #31320) and in its types (`FieldOperations`), and it would type these operations wrongly until slice 10 adds `method`. An operation registered without `self` is put on no ORM field, the pattern ADR 206 describes for the `tsquery` parsers. Slice 10 adds `self` to the entries together with the ORM types. This changes what the plan's slice 9 entry hands over: the dispatch on the `numeric` trait for ORM fields (decision 9) arrives with slice 10. In the SQL query builder the restriction to numeric codecs does not depend on `self`; it is the type of `impl`'s first parameter.

At run time `numericOperationEntry<CT, ResultCodecIds>(node, resultCodecId?)` builds one entry and returns it as `NumericOperationEntry<CT, ResultCodecIds>`, so a target's function that returns its operations is typed by the target's own `QueryOperationTypes<CT>`. `node` is a function the target passes; it receives the two arguments as AST and returns the tree of the operation. The entry's `impl`:

- passes `self`'s AST and the other argument through `toExpr(other, codecOf(self))`, so a plain value is bound as a parameter with the field's codec, type parameters included;
- returns an expression over the tree `node` built, whose type has `self`'s codec id, or the one `resultCodecId` gives for it, and is nullable when `self` or an expression argument is nullable.

One implementation serves both generic overloads, through a single `blindCast` in the factory. Nothing ties `resultCodecId` to `ResultCodecIds`; a target writes the two to agree, and each target's unit test asserts the run-time codec.

`BinaryOp` (`relational-core/src/ast/types.ts`) stays one union, gains `add`, `subtract`, `multiply`, `divide` and `integerDivide`, and is an open set written with `NonExhaustive`. Its `closed` entry in `packages/9-public/value-sets.json` is removed. The internal helpers that take a `BinaryOp` to build a comparison are not changed.

### 3. How the operations reach a stack, and how they render (decision 11)

Each SQL target contributes its operations through the path the Postgres target already uses: entries in the target's `queryOperations`, a `QueryOperationTypes` type the emitter imports from the target's `operation-types` module, and the `__queryOperationTypes` slot on the target's descriptor for a contract written in TypeScript. MySQL, MariaDB and SQLite contributed no operation before, so each gains that path; MariaDB uses the MySQL definitions. Nothing in the SQL family's emitter, pack, run time or types modules changes.

Each target lists `add`, `subtract` and `multiply` itself; the three are not shared through a map in `relational-core`. Their tree on every target is a `BinaryExpr` of that operator over the two arguments.

An emitted `contract.d.ts`, before and after:

```ts
// Postgres: unchanged
export type QueryOperationTypes = PgTargetQueryOps<CodecTypes>;

// SQLite, before and after
export type QueryOperationTypes = Record<string, never>;
export type QueryOperationTypes = SqliteTargetQueryOps<CodecTypes>;
```

The SQLite, MySQL and MariaDB `contract.d.ts` files are regenerated with `pnpm fixtures:emit` and committed, 18 files. None is edited by hand.

How the three adapters render:

- Every expression that is more than a single token renders inside its own parentheses, in every position: a binary expression (`(left op right)`, comparisons included), an operation template, a null check, `NOT`, `EXISTS`, a raw SQL expression, and an `AND` or `OR` group. A column, a parameter, a literal, a function call, a cast, an aggregate, a list and a subquery delimit themselves.
- No adapter decides parentheses from the kind of a child node, and no adapter distinguishes arithmetic from other binary operators. The functions that did (`PREDICATE_KINDS`, `groupedLeftOperand`, `groupedRightOperand`, `isAtomicExpressionKind` on Postgres and their SQLite and MySQL counterparts) are removed.
- Each adapter has one table from operator to SQL token. `add`, `subtract`, `multiply` and `divide` are `+`, `-`, `*` and `/`; `integerDivide` is `DIV` on MySQL and has no token on Postgres and SQLite.
- An operator without a token is refused with `RUNTIME.AST_UNSUPPORTED`, naming the operator. That rule is what refuses an `integerDivide` node on Postgres and SQLite, whose targets never build one.
- A whole raw statement (`db.raw.sql`) renders as written. An empty `IN` renders `FALSE` and an empty `NOT IN` `TRUE`.
- An adapter adds no cast and decides nothing about division.

The SQL text of these expressions is also what migrations store in their checks. A stored migration still verifies; running an applied migration's `migration.ts` again writes the new text and a new hash. Some trees that rendered with the wrong grouping before now return the right rows: raw SQL with an operator as an operand on every database, and several nestings of comparisons, null checks and `NOT EXISTS` on SQLite, MySQL and MariaDB. A raw SQL expression has to be a complete expression: a fragment such as `DISTINCT x` passed to `fns.count` no longer parses once it is wrapped. Upgrade instructions under `upgrade-instructions/pending/sql-expressions-in-parentheses/` cover both.

### 4. Division, per target (operator's decisions of 2026-11-30 and 2026-12-03)

The target's entry builds the whole tree of its division, casts included.

| Target | `divide(self, other)` | Tree | Result |
|---|---|---|---|
| Postgres | any numeric codec | `divide` over the two arguments | `self`'s codec. Postgres truncates on two integers. |
| SQLite | `integer`, `bigint`, `bigintnumber`, `real` | `divide` over a `CastExpr` of `self` to `REAL`, and `other` | `sqlite/real@1`, a fraction also when both sides are integers |
| MySQL, MariaDB | `int`, `bigint`, `bigintnumber`, `decimal` | `divide` over the two arguments | `mysql/decimal@1` |
| MySQL, MariaDB | `double` | `divide` over the two arguments | `mysql/double@1` |

MySQL, MariaDB and SQLite also contribute integer division, named `integerDivide`. Postgres does not:

| Target | `integerDivide(self, other)` | Tree | Result |
|---|---|---|---|
| SQLite | `integer`, `bigint`, `bigintnumber` | `divide` over `self` and a `CastExpr` of `other` to `INTEGER` | `self`'s codec, truncated toward zero |
| MySQL, MariaDB | `int`, `bigint`, `bigintnumber` | `integerDivide` over the two arguments, rendered `DIV` | `self`'s codec, truncated toward zero |

Checked on the databases on 2026-11-30: `7 DIV 2` is 3 and `-7 DIV 2` is -3 on MySQL 8.4; `10 / CAST(? AS INTEGER)` with the JavaScript number 3 is the integer 3 on SQLite, where `10 / ?` is 3.3333333333333335, because `node:sqlite` binds a JavaScript number as a real.

Rules that hold for every row above:

- The other argument is typed as for `add`: a plain value of `self`'s codec input, or an expression of `self`'s codec id. Nullability follows decision 14.
- A plain argument is bound with `self`'s codec reference.
- Each target states a map from each codec id its operation accepts to the result's codec id and passes it to `NumericOperationEntry`. No target repeats the two overloads, and no entry carries `self` in this slice.
- A target lists its integer codecs by id. No codec trait is added, because traits are declared under `packages/1-framework`.
- When the result is `mysql/decimal@1`, the codec reference carries no precision and scale of the column, because MySQL widens the scale of a quotient. If the decimal codec cannot be referenced without them, the dispatch stops and reports.

Consequences the operator accepted with this decision:

- An update's `set` takes an expression of the column's own codec. On SQLite, MySQL and MariaDB `fns.divide(f.views, 3)` on an integer column is therefore a compile error in an update; `fns.integerDivide(f.views, 3)` is what compiles there. On Postgres `fns.divide` compiles and truncates.
- The same `fns.divide` call on an integer column reads as a truncated `number` on Postgres, a `number` with a fraction on SQLite, and a decimal on MySQL.
- `divide` on a SQLite `bigint` column is a float and is inexact above 2^53; `integerDivide` is exact.
- Division by zero is as decision 14 describes: an error on Postgres, `NULL` on SQLite and MySQL, typed non-null.

Sentences of `projects/orm-update-expressions/spec.md` that no longer match and that the operator amends:

- Decision 11: amended on 2026-12-03; every numeric operation reaches a contract through its target.
- Decision 13: "`divide` is `/` on every database. On two integers Postgres and SQLite truncate, and MySQL computes a decimal that it rounds when it is stored in an integer column."
- Decision 14: "`divide` is typed like the other three."
- The plan's slice 10 entry, where it names `divide` as a field method on every numeric field.

### What a spike found

A type spike against the real Postgres codec types, made for the first version of this slice, found two things about the declaration as a type function. They are kept as a record; the declaration was removed on 2026-12-03.

- `this['codecId']` inside an object type is refused with TS2526, and passing it as a type argument to an alias compiles.
- A helper that derives `impl` from a generic method reads the method at its constraints, so the dependence of the result on the argument's nullability (decision 14) was written as two overloads that are not generic.

With `impl` written directly the two overloads are generic over the first argument's codec id and nullability, and the second parameter is wrapped in `NoInfer` (section 2).

### Contract impact

`contract.json` does not change and no hash moves. A MySQL, MariaDB or SQLite `contract.d.ts` gains its target's operation type in `QueryOperationTypes` and that import, as a Postgres one has today. A Postgres `contract.d.ts` does not change: the new operations are in the target type it already names. A MySQL, MariaDB or SQLite `contract.d.ts` emitted before this slice keeps compiling; it does not type the operations until it is re-emitted.

### Adapter impact

The Postgres, SQLite and MySQL adapters render as section 3 describes: the SQL text of every comparison and operation gains parentheses, and the SQL of the other node kinds is unchanged. The Postgres target gains `add`, `subtract`, `multiply` and `divide` among its operations. The MySQL, MariaDB and SQLite targets gain their first operations, an `operation-types` module, and the entry in their descriptor that names it; the published packages that expose a target's modules gain the same module, and the three facades' types modules export it.

### ADR pointer

No ADR in this slice. The project's close-out amends ADR 206 with decisions 11 and 12, as the project spec says.

## Coherence rationale

One vertical addition: the numeric operations, their declaration in each target, the nodes they build and the rendering of those nodes. The operator chose on 2026-11-30 to keep `divide` per target in this slice, knowing that it takes the slice past 1,000 hand-written lines. A target's declaration, the arithmetic members of `BinaryOp` and the adapters' rendering cannot merge separately: an entry without rendering fails at run time, and the adapters' operator maps are exhaustive over `BinaryOp`.

## Scope

**In:**

- The entry type and the entry factory in `@internal/sql-relational-core`, and the arithmetic members of `BinaryOp`.
- `add`, `subtract`, `multiply` and `divide` in the Postgres, MySQL, MariaDB and SQLite targets and integer division in the MySQL, MariaDB and SQLite targets (sections 3 and 4), with the `operation-types` module and descriptor entries the last three need.
- The rendering of the arithmetic operators in the Postgres, SQLite and MySQL adapters.
- Regenerated SQLite, MySQL and MariaDB `contract.d.ts` files and `api.txt` records.
- Tests: unit tests of the factory and of each target's entries, type tests of `fns.add` and its siblings in the SQL query builder against Postgres, MySQL and SQLite codec types, rendering tests in each adapter, and one integration test per database that runs every operation that database has through the SQL query builder.
- The SQL query builder's README (the functions, the same-codec rule, nullability, division per database) and upgrade instructions.

**Out:**

- The ORM's field methods (`p.views.add(1)`) and the ORM's `fns` types: slice 10. This slice changes no file under `packages/3-extensions/sql-orm-client/src`, and its entries carry no `self`, so no ORM field gains a method. The ORM's `fns` lists every registered operation, so `fns.add` and its siblings appear there, typed over any pair of numeric codecs until slice 10; this slice does not document or test them in the ORM.
- `self: { traits: ['numeric'] }` on the four entries: slice 10.
- The optional `method` member of an entry and the method signatures of the numeric operations (project spec, decision 12): slice 10. This slice changes no file under `packages/2-sql-family/1-core/contract/src`.
- The callback form of ORM updates: slices 4 to 7.
- Typed conditions: slices 1, 2, 3 and 8. `fns.gt(fns.add(…), 1)` returns whatever `fns.gt` returns on the branch.
- Text operations, and any operation other than the four.
- Anything under `packages/1-framework`.
- ADR amendments: project close-out.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
| --------- | ----------- | ----- |
| Nested arithmetic and operator precedence | Handled in the adapters | `fns.multiply(fns.add(a, 1), 2)` renders `((a + 1) * 2)`: every binary expression renders in its own parentheses. Tests render nested calls on each adapter. |
| An arithmetic call placed into raw SQL or another operation's template; an operation as an operand of arithmetic | Handled in the adapters | Found in review on 2026-12-03. Both follow from the general rule: every expression that is more than a single token brings its own parentheses, a raw SQL expression included. |
| A test helper that recognises SQL by a pattern | Checked | Found in review on 2026-12-04: a fake MySQL driver stopped matching reads after the SQL gained parentheses, and a regenerated snapshot recorded the resulting failure. Fixed, and every such helper was checked. |
| A column of a parameterized numeric codec (`numeric(10,2)`, `decimal`) | Tested | The plain argument is bound with the column's codec reference, and the result decodes as the column does. Type parameters are not compared in the types (project spec, decision 4). |
| `bigint` and `Decimal` values | Tested | The plain argument is typed by the codec's `input`, so a `pg/int8@1` column takes a `bigint`. Nothing converts a value to a JS number. |
| No ORM field gains a method from this slice | By construction | No entry carries `self`. The test that asserted it on the execution context was removed with the family-level registration, at the operator's request. |
| An extension that registers an operation named like one of a target's | No action | The registry refuses it with `CONTRACT.PACK_CONTRIBUTION_INVALID` when the execution context is created, as for any two operations of one name. |
| A `contract.d.ts` emitted before this slice | No action | It compiles. A Postgres one needs no re-emit. A SQLite, MySQL or MariaDB one lacks the operations in its types until it is re-emitted. |
| Fixture regeneration ([`patterns.md`](../../../../drive/calibration/patterns.md), migration ordering) | Its own dispatch | `pnpm fixtures:check` passes at the end; drift in a file that is not a `contract.d.ts` is investigated, not committed. |

## Slice-specific done conditions

- [ ] `pnpm fixtures:check` passes, and the committed regeneration changes only SQLite, MySQL and MariaDB `contract.d.ts` files, each by the import and the `QueryOperationTypes` alias. No Postgres `contract.d.ts` differs from the base.
- [ ] `git diff --stat <base> -- packages/1-framework` is empty.
- [ ] The hand-written changed lines, counted without regenerated `contract.d.ts` and `api.txt` files, are stated in the pull request description. The operator accepted on 2026-11-30 that the slice passes 1,000.
- [ ] Every operation a database has runs through the SQL query builder in a test on Postgres, on MySQL and on SQLite, and the pull request names the CI job that runs the MySQL test.
- [ ] On SQLite and on MySQL, `fns.divide` on an integer column in an update's `set` is a compile error held by a negative type test, and `fns.integerDivide` there compiles, runs and reads back the truncated value.

## Open Questions

1. **The name of integer division.** Answered by the operator on 2026-11-30: `integerDivide`.
2. **Integer division on Postgres.** Answered by the operator on 2026-11-30: Postgres gets none. A query that must run on all three databases has no single name for integer division.
3. **Size.** The slice stood at 834 hand-written lines before section 4. Section 4 is estimated at 350 to 450 lines, and docs at about 120, for a total near 1,350. The operator accepted passing 1,000; the estimate is reported so the number is known. After the decisions of 2026-12-03 the slice stands at 1,691 hand-written changed lines (1,571 without Markdown) and 18 regenerated `contract.d.ts` files: removing the family-level route took lines out, and the binary nodes added rendering and tests in three adapters. The operator accepted that size on 2026-12-03. After the decisions of 2026-12-04 it stands at about 2,900 changed lines, of which about 520 are source; most of the growth is the expected SQL of rendering tests.

Resolved: `divide` on MySQL in a read (the first version's open question 1). A dispatch found that the MySQL integer codec refuses every quotient, and the operator's decision of 2026-11-30 in section 4 replaces the single template.

## References

- Parent project: [`projects/orm-update-expressions/spec.md`](../../spec.md), decisions 9 and 11 to 14; [`plan.md`](../../plan.md), slice 9.
- Linear issue: none. The operator runs this project without Linear.
- ADRs: [203](../../../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md), [206](../../../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md).
- Code read for this spec: `relational-core/src/functions.ts` and `expression.ts`, `sql-contract/src/types.ts`, `sql-runtime/src/sql-context.ts`, the SQL emitter's `getFamilyImports` and `getFamilyTypeAliases`, `contract-ts/src/contract-types.ts` (`AllPacks`, `QueryOperationTypesFromDefinition`), the Postgres target's `operation-types.ts` and `query-operations.ts`, `renderOperation` in the three SQL adapters, and `QueryOperationMethod` and `OrmOperation` in `sql-orm-client/src/types.ts`.
