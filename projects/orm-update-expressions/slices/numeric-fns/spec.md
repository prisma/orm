# Slice: numeric-fns

_Parent project: `projects/orm-update-expressions/`. This is slice 9 of its plan. Outcome it contributes: the four numeric operations exist once for the SQL family, in the registry of every SQL execution context and in the `QueryOperationTypes` of every SQL contract, so slice 10 can put them on ORM fields._

## At a glance

The SQL query builder's `fns` gains `add`, `subtract`, `multiply` and `divide` on Postgres, MySQL, MariaDB and SQLite. Each returns an expression of its first argument's codec, nullable when either argument is. The SQL family contributes the operations itself; no target declares them.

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

The slice implements decisions 9 and 11 to 14 of the project spec. Nothing here departs from them. Two places where the spec's sketch cannot be written literally are listed under "What a spike found".

### 1. The declaration: a type function of the receiving field (decision 12)

`@internal/sql-contract/types` gains the base interface and its application, beside `QueryOperationTypesFunction` and `ApplyQueryOperationTypes`, which use the same pattern:

```ts
export interface OperationMethod {
  readonly codecId: string;
  readonly nullable: boolean;
  readonly method: (...args: never[]) => QueryOperationReturn;
}

export type ApplyOperationMethod<
  Declaration extends OperationMethod,
  CodecId extends string,
  Nullable extends boolean,
> = (Declaration & { readonly codecId: CodecId; readonly nullable: Nullable })['method'];
```

`QueryOperationTypeEntry` gains one optional member that holds a declaration. It is type-only and never set at run time, like `input` on `ScopeField`:

```ts
export type QueryOperationTypeEntry = {
  readonly self?: QueryOperationSelfSpec;
  readonly impl: (...args: never[]) => QueryOperationReturn;
  readonly fieldMethod?: OperationMethod;
};
```

Slice 10 reads `fieldMethod` in the ORM. This slice only declares it.

### 2. The numeric operations (decisions 9, 13, 14)

They are defined once in `@internal/sql-relational-core`, beside the built-in functions (`src/functions.ts`), in their own file.

```ts
type NumericMethod<CodecId extends string, Nullable extends boolean, CT extends CodecTypesBase> = {
  (
    other:
      | Expression<{ codecId: CodecId; nullable: false; many?: never }>
      | CodecValue<CodecId, false, CT>,
  ): Expression<{ codecId: CodecId; nullable: Nullable }>;
  (
    other: Expression<{ codecId: CodecId; nullable: boolean; many?: never }>,
  ): Expression<{ codecId: CodecId; nullable: true }>;
};

interface NumericOperation<CT extends CodecTypesBase> extends OperationMethod {
  readonly method: NumericMethod<this['codecId'], this['nullable'], CT>;
}
```

- The argument is a plain value of the codec's input type, or an expression of the same codec id as the field. An expression of another numeric codec, a value of another type and a plain `null` are compile errors.
- The result has the field's codec id. It is nullable when the field is nullable or the argument is a nullable expression.
- A helper type derives the generic `impl` behind `fns.add(self, other)` from the same declaration: `self` is an expression whose codec has the `numeric` trait in the contract's codec types, and the other parameters and the result are the declaration applied to `self`'s codec id and nullability. The signature is written once.

The family's operation type and its form for a contract written in TypeScript:

```ts
export type SqlFamilyQueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<CT, {
  readonly add: NumericOperationEntry<CT>;
  readonly subtract: NumericOperationEntry<CT>;
  readonly multiply: NumericOperationEntry<CT>;
  readonly divide: NumericOperationEntry<CT>;
}>;

export interface SqlFamilyQueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: SqlFamilyQueryOperationTypes<this['codecTypes']>;
}
```

where each entry is `{ impl: <derived>; fieldMethod?: NumericOperation<CT> }`.

**The entries carry no `self` in this slice.** The operator decided this on 2026-11-27. The ORM puts every operation registered with a `self` trait on matching fields, at run time (`model-accessor.ts`, the loop over `context.queryOperations.entries()`) and in its types (`FieldOperations`), and it would type these four wrongly until slice 10 applies `fieldMethod`. An operation registered without `self` is put on no ORM field, the pattern ADR 206 describes for the `tsquery` parsers. Slice 10 adds `self: { traits: ['numeric'] }` to the four entries together with the ORM types. This changes what the plan's slice 9 entry hands over: the dispatch on the `numeric` trait for ORM fields (decision 9) arrives with slice 10. In the SQL query builder the restriction to numeric codecs does not depend on `self`; it is the type of `impl`'s first parameter.

At run time one factory returns the four entries. Each `impl` calls `buildOperation` with:

- `args`: `self` as an expression, and the other argument through `toExpr(other, codecOf(self))`, so a plain value is bound as a parameter with the field's codec, type parameters included.
- `returns`: `self`'s codec id, with `nullable` true when `self` or an expression argument is nullable.
- `lowering`: one template per operation, the same on every target: `({{self}} + {{arg0}})`, `({{self}} - {{arg0}})`, `({{self}} * {{arg0}})`, `({{self}} / {{arg0}})`. The three SQL adapters render a template by substituting `{{self}}` and `{{argN}}` and add no parentheses of their own, so the template carries them.

### 3. How the operations reach a stack (decision 11)

| Place | Change |
|---|---|
| `createExecutionContext` (`packages/2-sql-family/5-runtime/src/sql-context.ts`) | Registers the family's entries in the operation registry before the loop over the target, the adapter and the extensions. A target or extension that registers one of the four names then fails with `CONTRACT.PACK_CONTRIBUTION_INVALID` when the context is created. |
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

### What a spike found

A type spike against the real Postgres codec types confirmed that decisions 12 to 14 can be written, with two changes of notation that keep the decisions as they are:

- The sketch in decision 12 writes `this['codecId']` inside an object type (`Expression<{ codecId: this['codecId'] … }>`). TypeScript refuses that with TS2526. Passing `this['codecId']` and `this['nullable']` as type arguments to an alias (`NumericMethod` above) compiles and behaves as the decision describes.
- Decision 14 makes the result depend on the argument's nullability. A generic `method` would do that, and then the helper that derives `impl` reads it at its constraints, which is the problem decision 12 names. Two non-generic overloads do it instead, and the helper reads both.

### Contract impact

`contract.json` does not change and no hash moves. Every SQL `contract.d.ts` gains the family's type in `QueryOperationTypes` and one imported name. A `contract.d.ts` emitted before this slice keeps compiling; it does not type `fns.add` until it is re-emitted.

### Adapter impact

No adapter and no target changes. The four SQL target packages (the facades of Postgres, MySQL, MariaDB and SQLite) each gain one re-exported type.

### ADR pointer

No ADR in this slice. The project's close-out amends ADR 206 with decisions 11 and 12, as the project spec says.

## Coherence rationale

One vertical addition: four operations, their one declaration, and the three places decision 11 names for reaching a stack. The emitter change, the pack type and the re-exports cannot merge separately, because the parity test compares an emitted contract with one written in TypeScript and an emitted file must resolve its import. The regenerated files are mechanical and follow from the two-line emitter change.

## Scope

**In:**

- `OperationMethod`, `ApplyOperationMethod` and the optional `fieldMethod` member in `@internal/sql-contract`.
- The numeric operations, their types and their run-time entries in `@internal/sql-relational-core`.
- Registration in `createExecutionContext`.
- The SQL emitter, the family pack's type, `QueryOperationTypesFromDefinition`, and the re-export in every `contract-types` module a tracked contract is emitted against.
- Regenerated `contract.d.ts` files and `api.txt` records.
- Tests: unit tests of the entries, type tests of `fns.add` and its siblings in the SQL query builder against Postgres, MySQL and SQLite codec types, a registration test and a name-collision test for the execution context, emitter tests, and one integration test per database that runs the four operations through the SQL query builder.
- The SQL query builder's README (the four functions, the same-codec rule, nullability, `divide`), the emitted example in `docs/architecture docs/subsystems/2. Contract Emitter & Types.md`, and upgrade instructions.

**Out:**

- The ORM's field methods (`p.views.add(1)`) and the ORM's `fns` types: slice 10. This slice changes no file under `packages/3-extensions/sql-orm-client/src`, and its entries carry no `self`, so no ORM field gains a method. The ORM's `fns` lists every registered operation, so `fns.add` and its siblings appear there, typed over any pair of numeric codecs until slice 10; this slice does not document or test them in the ORM.
- `self: { traits: ['numeric'] }` on the four entries: slice 10.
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
| A `contract.d.ts` emitted before this slice | No action | It compiles and lacks the four functions in its types until re-emitted. |
| Fixture regeneration ([`patterns.md`](../../../../drive/calibration/patterns.md), migration ordering) | Its own dispatch | `pnpm fixtures:check` passes at the end; drift in a file that is not a `contract.d.ts` is investigated, not committed. |

## Slice-specific done conditions

- [ ] `pnpm fixtures:check` passes, and the committed regeneration changes only `contract.d.ts` files, each by the import and the `QueryOperationTypes` alias.
- [ ] `git diff --stat <base> -- packages/1-framework` is empty.
- [ ] Hand-written changed lines, counted without regenerated `contract.d.ts` and `api.txt` files, are under 1,000; the count is in the pull request description.
- [ ] The four operations run through the SQL query builder in a test on Postgres, on MySQL and on SQLite, and the pull request names the CI job that runs the MySQL test.

## Open Questions

1. **`divide` on MySQL in a read.** Decision 13 accepts that MySQL computes a decimal for two integers and rounds it when it is stored. In a `select` or a `where`, the result is decoded through the integer codec the operation declares. Working position: the integration tests divide exactly on every database, the README states the difference as decision 13 does, and a dispatch that finds the MySQL integer codec refusing or mangling an inexact quotient stops and reports to the operator.
2. **Size.** The plan estimates 600 hand-written lines. The estimate after grounding is about 720: source 210, tests 415, README, subsystem doc and upgrade instructions 95. It is above the plan and below the 1,000 maximum. Working position: proceed, and stop if a dispatch shows the total passing 900.

## References

- Parent project: [`projects/orm-update-expressions/spec.md`](../../spec.md), decisions 9 and 11 to 14; [`plan.md`](../../plan.md), slice 9.
- Linear issue: none. The operator runs this project without Linear.
- ADRs: [203](../../../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md), [206](../../../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md).
- Code read for this spec: `relational-core/src/functions.ts` and `expression.ts`, `sql-contract/src/types.ts`, `sql-runtime/src/sql-context.ts`, the SQL emitter's `getFamilyImports` and `getFamilyTypeAliases`, `contract-ts/src/contract-types.ts` (`AllPacks`, `QueryOperationTypesFromDefinition`), the Postgres target's `operation-types.ts` and `query-operations.ts`, `renderOperation` in the three SQL adapters, and `QueryOperationMethod` and `OrmOperation` in `sql-orm-client/src/types.ts`.
