# Slice: numeric-fns

_Parent project: `projects/orm-update-expressions/`. This is slice 9 of its plan. Outcome it contributes: `add`, `subtract` and `multiply` exist once for the SQL family, and `divide` exists in each SQL target, in the registry of every SQL execution context and in the `QueryOperationTypes` of every SQL contract, so slice 10 can put them on ORM fields._

> **Amended 2026-11-30 by the operator's decision.** The first version of this spec defined `divide` in the family with the template `({{self}} / {{arg0}})`. Tests on real databases showed that this cannot be read on MySQL for an integer column (MySQL returns a decimal, and the integer codec refuses it) and that on SQLite a plain-number divisor gives a fraction that an update stores in an integer column. The operator decided: `divide` moves out of the family into each target, returns a float on SQLite and a decimal on MySQL and MariaDB, and MySQL, MariaDB and SQLite gain integer division as a separate operation. Section 4 holds the design. This departs from decisions 11, 13 and 14 of the project spec as written; the operator amends `projects/orm-update-expressions/spec.md`, and the sentences that no longer match are listed at the end of section 4.

> **Amended 2026-12-03 by the operator's decision.** The slice first declared each operation's field method as a type function of the field (`OperationMethod`, `ApplyOperationMethod` and an optional `fieldMethod` member in `@internal/sql-contract`) and derived `impl` from it. In the review of the pull request the operator decided that an operation's `impl` is a generic function written directly, and that the method form is a second generic signature in an optional `method` member, added in slice 10 (project spec, decision 12). The declaration and the helper types were removed. Sections 1, 2 and 4 and "What a spike found" describe the result.

## At a glance

The SQL query builder's `fns` gains `add`, `subtract`, `multiply` and `divide` on Postgres, MySQL, MariaDB and SQLite, and integer division on MySQL, MariaDB and SQLite. `add`, `subtract` and `multiply` return an expression of their first argument's codec, nullable when either argument is; the SQL family contributes them itself. Each target contributes `divide` with the result type its database computes.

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

### 2. The numeric operations of the family (decisions 9, 13, 14)

`add`, `subtract` and `multiply` are defined once in `@internal/sql-relational-core`, beside the built-in functions (`src/functions.ts`), in their own file. `divide` is not among them (section 4).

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

The family's operation type and its form for a contract written in TypeScript:

```ts
export type SqlFamilyQueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<CT, {
  readonly add: NumericOperationEntry<CT>;
  readonly subtract: NumericOperationEntry<CT>;
  readonly multiply: NumericOperationEntry<CT>;
}>;

export interface SqlFamilyQueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: SqlFamilyQueryOperationTypes<this['codecTypes']>;
}
```

**The entries carry no `self` in this slice**, and neither do the targets' entries of section 4. The operator decided this on 2026-11-27. The ORM puts every operation registered with a `self` trait on matching fields, at run time (`model-accessor.ts`, the loop over `context.queryOperations.entries()`) and in its types (`FieldOperations`), and it would type these operations wrongly until slice 10 adds `method`. An operation registered without `self` is put on no ORM field, the pattern ADR 206 describes for the `tsquery` parsers. Slice 10 adds `self` to the entries together with the ORM types. This changes what the plan's slice 9 entry hands over: the dispatch on the `numeric` trait for ORM fields (decision 9) arrives with slice 10. In the SQL query builder the restriction to numeric codecs does not depend on `self`; it is the type of `impl`'s first parameter.

At run time one factory returns the three entries. Each `impl` calls `buildOperation` with:

- `args`: `self` as an expression, and the other argument through `toExpr(other, codecOf(self))`, so a plain value is bound as a parameter with the field's codec, type parameters included.
- `returns`: `self`'s codec id, with `nullable` true when `self` or an expression argument is nullable.
- `lowering`: one template per operation, the same on every target: `({{self}} + {{arg0}})`, `({{self}} - {{arg0}})`, `({{self}} * {{arg0}})`. The three SQL adapters render a template by substituting `{{self}}` and `{{argN}}` and add no parentheses of their own, so the template carries them.

`@internal/sql-relational-core` exports what a target needs to declare an operation of the same form: the entry type `NumericOperationEntry` with its result codec map, `SameCodecIds`, and the run-time builder of one entry from a name and a template.

### 3. How the operations reach a stack (decision 11)

| Place | Change |
|---|---|
| `createExecutionContext` (`packages/2-sql-family/5-runtime/src/sql-context.ts`) | Registers the family's entries in the operation registry before the loop over the target, the adapter and the extensions. A target or extension that registers one of the three names then fails with `CONTRACT.PACK_CONTRIBUTION_INVALID` when the context is created. |
| SQL emitter (`packages/2-sql-family/3-tooling/emitter/src/index.ts`) | `getFamilyImports` adds `SqlFamilyQueryOperationTypes` to the names imported from the config's `contract.typesModule`. `getFamilyTypeAliases` writes it first in `QueryOperationTypes`. |
| Family pack (`packages/2-sql-family/9-family/src/exports/pack.ts`) and `@internal/sql-contract-ts` | The pack's type gains `__queryOperationTypes?: SqlFamilyQueryOperationTypesForCodecs`, the slot the Postgres target and the extensions already use. `QueryOperationTypesFromDefinition` reads the slot from the definition's `family` as well as from its target and extensions. |
| Each SQL target package's `contract-types` module | Re-exports `SqlFamilyQueryOperationTypes`: the Postgres, MySQL, MariaDB and SQLite facades. |
| Every other module a config in this repo names as `contract.typesModule` | The same re-export: the `#contract-types` file of citext, paradedb, pgvector, postgis and supabase, the four test fixture modules (`sql-builder`, `sql-orm-client`, the Postgres facade, `test/integration`), and the stand-in target package of the packaging test. The operator approved this on 2026-11-27. An `extension` upgrade instruction tells the author of a target or extension with its own types module to add the re-export before re-emitting. |

Emitted `contract.d.ts`, before and after, for a Postgres contract with pgvector and for a MySQL contract:

```ts
// before
export type QueryOperationTypes = PgTargetQueryOps<CodecTypes> & PgVectorQueryOperationTypes<CodecTypes>;
export type QueryOperationTypes = Record<string, never>;

// after
export type QueryOperationTypes = SqlFamilyQueryOperationTypes<CodecTypes> &
  PgTargetQueryOps<CodecTypes> &
  PgVectorQueryOperationTypes<CodecTypes>;
export type QueryOperationTypes = SqlFamilyQueryOperationTypes<CodecTypes>;
```

Every tracked SQL `contract.d.ts` is regenerated with `pnpm fixtures:emit` and committed (396 files name `QueryOperationTypes` today). None is edited by hand.

### 4. Division, per target (operator's decision of 2026-11-30)

Each SQL target contributes `divide` through the path the Postgres target already uses for its operations: an entry in the target's `queryOperations`, a `QueryOperationTypes` type the emitter imports from the target's `operation-types` module, and the `__queryOperationTypes` slot on the target's descriptor for a contract written in TypeScript. MySQL, MariaDB and SQLite contribute no operation today, so each gains that path. MariaDB uses the MySQL definitions.

| Target | `divide(self, other)` | SQL | Result |
|---|---|---|---|
| Postgres | any numeric codec | `({{self}} / {{arg0}})` | `self`'s codec. Postgres truncates on two integers. |
| SQLite | `integer`, `bigint`, `bigintnumber`, `real` | `(CAST({{self}} AS REAL) / {{arg0}})` | `sqlite/real@1`, a fraction also when both sides are integers |
| MySQL, MariaDB | `int`, `bigint`, `bigintnumber`, `decimal` | `({{self}} / {{arg0}})` | `mysql/decimal@1` |
| MySQL, MariaDB | `double` | `({{self}} / {{arg0}})` | `mysql/double@1` |

MySQL, MariaDB and SQLite also contribute integer division, named `integerDivide`. Postgres does not:

| Target | `integerDivide(self, other)` | SQL | Result |
|---|---|---|---|
| SQLite | `integer`, `bigint`, `bigintnumber` | `({{self}} / CAST({{arg0}} AS INTEGER))` | `self`'s codec, truncated toward zero |
| MySQL, MariaDB | `int`, `bigint`, `bigintnumber` | `({{self}} DIV {{arg0}})` | `self`'s codec, truncated toward zero |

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

- Decision 11: the family contributes three operations; `divide` reaches a contract through each target.
- Decision 13: "`divide` is `/` on every database. On two integers Postgres and SQLite truncate, and MySQL computes a decimal that it rounds when it is stored in an integer column."
- Decision 14: "`divide` is typed like the other three."
- The plan's slice 10 entry, where it names `divide` as a field method on every numeric field.

### What a spike found

A type spike against the real Postgres codec types, made for the first version of this slice, found two things about the declaration as a type function. They are kept as a record; the declaration was removed on 2026-12-03.

- `this['codecId']` inside an object type is refused with TS2526, and passing it as a type argument to an alias compiles.
- A helper that derives `impl` from a generic method reads the method at its constraints, so the dependence of the result on the argument's nullability (decision 14) was written as two overloads that are not generic.

With `impl` written directly the two overloads are generic over the first argument's codec id and nullability, and the second parameter is wrapped in `NoInfer` (section 2).

### Contract impact

`contract.json` does not change and no hash moves. Every SQL `contract.d.ts` gains the family's type in `QueryOperationTypes` and one imported name. A MySQL, MariaDB or SQLite `contract.d.ts` also gains its target's operation type and that import, as a Postgres one has today. A `contract.d.ts` emitted before this slice keeps compiling; it does not type `fns.add` until it is re-emitted.

### Adapter impact

No adapter changes. The four SQL target packages (the facades of Postgres, MySQL, MariaDB and SQLite) each gain one re-exported type. The Postgres target gains `divide` among its operations. The MySQL, MariaDB and SQLite targets gain their first operations (section 4), an `operation-types` module, and the entry in their descriptor that names it; the published packages that expose a target's modules gain the same module.

### ADR pointer

No ADR in this slice. The project's close-out amends ADR 206 with decisions 11 and 12, as the project spec says.

## Coherence rationale

One vertical addition: the numeric operations, their declaration, and the places decision 11 names for reaching a stack. The operator chose on 2026-11-30 to keep `divide` per target in this slice, knowing that it takes the slice past 1,000 hand-written lines. The emitter change, the pack type and the re-exports cannot merge separately, because the parity test compares an emitted contract with one written in TypeScript and an emitted file must resolve its import. The regenerated files are mechanical and follow from the two-line emitter change.

## Scope

**In:**

- The numeric operations, their types and their run-time entries in `@internal/sql-relational-core`.
- Registration in `createExecutionContext`.
- The SQL emitter, the family pack's type, `QueryOperationTypesFromDefinition`, and the re-export in every `contract-types` module a tracked contract is emitted against.
- `divide` in the Postgres, MySQL, MariaDB and SQLite targets and integer division in the MySQL, MariaDB and SQLite targets (section 4), with the `operation-types` module and descriptor entries the last three need.
- Regenerated `contract.d.ts` files and `api.txt` records.
- Tests: unit tests of the entries, type tests of `fns.add` and its siblings in the SQL query builder against Postgres, MySQL and SQLite codec types, a registration test and a name-collision test for the execution context, emitter tests, and one integration test per database that runs every operation that database has through the SQL query builder.
- The SQL query builder's README (the functions, the same-codec rule, nullability, division per database), the emitted example in `docs/architecture docs/subsystems/2. Contract Emitter & Types.md`, and upgrade instructions.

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
| Nested arithmetic and operator precedence | Handled in the template | `fns.multiply(fns.add(a, 1), 2)` must render `((a + 1) * 2)`, and `fns.subtract(a, fns.subtract(b, c))` must not render `a - b - c`. Each template is wrapped in parentheses. A test renders a nested call on each adapter. |
| A column of a parameterized numeric codec (`numeric(10,2)`, `decimal`) | Tested | The plain argument is bound with the column's codec reference, and the result decodes as the column does. Type parameters are not compared in the types (project spec, decision 4). |
| `bigint` and `Decimal` values | Tested | The plain argument is typed by the codec's `input`, so a `pg/int8@1` column takes a `bigint`. Nothing converts a value to a JS number. |
| No ORM field gains a method from this slice | Tested | A test builds an execution context and asserts that none of the four registered entries has `self`. It is removed or inverted by slice 10. |
| A second operation named like a family one | Tested | `CONTRACT.PACK_CONTRIBUTION_INVALID` from the registry when the execution context is created (decision 11). |
| A `contract.d.ts` emitted before this slice | No action | It compiles. Until it is re-emitted its types lack `add`, `subtract` and `multiply`, and on SQLite, MySQL and MariaDB also `divide` and `integerDivide`; on Postgres it already has `divide`. |
| Fixture regeneration ([`patterns.md`](../../../../drive/calibration/patterns.md), migration ordering) | Its own dispatch | `pnpm fixtures:check` passes at the end; drift in a file that is not a `contract.d.ts` is investigated, not committed. |

## Slice-specific done conditions

- [ ] `pnpm fixtures:check` passes, and the committed regeneration changes only `contract.d.ts` files, each by the import and the `QueryOperationTypes` alias.
- [ ] `git diff --stat <base> -- packages/1-framework` is empty.
- [ ] The hand-written changed lines, counted without regenerated `contract.d.ts` and `api.txt` files, are stated in the pull request description. The operator accepted on 2026-11-30 that the slice passes 1,000.
- [ ] Every operation a database has runs through the SQL query builder in a test on Postgres, on MySQL and on SQLite, and the pull request names the CI job that runs the MySQL test.
- [ ] On SQLite and on MySQL, `fns.divide` on an integer column in an update's `set` is a compile error held by a negative type test, and `fns.integerDivide` there compiles, runs and reads back the truncated value.

## Open Questions

1. **The name of integer division.** Answered by the operator on 2026-11-30: `integerDivide`.
2. **Integer division on Postgres.** Answered by the operator on 2026-11-30: Postgres gets none. A query that must run on all three databases has no single name for integer division.
3. **Size.** The slice stood at 834 hand-written lines before section 4. Section 4 is estimated at 350 to 450 lines, and docs at about 120, for a total near 1,350. The operator accepted passing 1,000; the estimate is reported so the number is known.

Resolved: `divide` on MySQL in a read (the first version's open question 1). A dispatch found that the MySQL integer codec refuses every quotient, and the operator's decision of 2026-11-30 in section 4 replaces the single template.

## References

- Parent project: [`projects/orm-update-expressions/spec.md`](../../spec.md), decisions 9 and 11 to 14; [`plan.md`](../../plan.md), slice 9.
- Linear issue: none. The operator runs this project without Linear.
- ADRs: [203](../../../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md), [206](../../../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md).
- Code read for this spec: `relational-core/src/functions.ts` and `expression.ts`, `sql-contract/src/types.ts`, `sql-runtime/src/sql-context.ts`, the SQL emitter's `getFamilyImports` and `getFamilyTypeAliases`, `contract-ts/src/contract-types.ts` (`AllPacks`, `QueryOperationTypesFromDefinition`), the Postgres target's `operation-types.ts` and `query-operations.ts`, `renderOperation` in the three SQL adapters, and `QueryOperationMethod` and `OrmOperation` in `sql-orm-client/src/types.ts`.
