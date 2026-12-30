---
type: ADR
title: "PostgreSQL scalars get convenience types"
description: "On PostgreSQL, `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes` and `Json` are convenience types: `storage:` and `as:` choose an explicit type such as `Int4` or `Varchar`. A bare `Json` is a `json` column, without equality filters or indexes. Use `Json(storage: jsonb)` for these. `BigInt` stays separate from `Int`. A convenience type and an explicit type never share a name."
x-belongs-to: "/design/subjects/types-and-values.md"
---

# ADR 316 — PostgreSQL scalars get convenience types

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Types and values](../../design/subjects/types-and-values.md). <!-- recall -->

**Status:** Accepted, amended 2026-11-17: `Json` is a convenience type too, and `sql.String(n)` is renamed `sql.Varchar(n)`. [ADR 322](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md) gives the other targets the same convenience types, starting with MongoDB, and its rule 4 replaces this ADR's suffix rule: an explicit type carries a suffix where its database type is read by more than one codec of its data type. Amended 2026-12-03 by [ADR 322's amendment of 2026-12-03](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md#amendment-december-3-2026--a-bare-decimal-reads-a-bignumber): `Decimal` has an `as` option, and a bare `Decimal` is `NumericBigNumber`, read as a `BigNumber`; `Decimal(as: string)` is `NumericString`.
**Amends:** [ADR 257 — Scalar types are named after the target on every surface](ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md), [ADR 279 — Convenience types choose an explicit type from their arguments](ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)

## At a glance

```prisma
model Account {
  id      Int                                  @id // exactly Int4
  visits  Int(storage: int2)                        // exactly Int2
  balance BigInt                                    // exactly Int8BigInt
  rank    BigInt(as: number)                        // exactly Int8Number
  price   Decimal(precision: 10, scale: 2)          // exactly NumericBigNumber(10, 2)
  name    String                                    // exactly Text
  code    String(storage: varchar, length: 12)      // exactly Varchar(12)
  ratio   Float                                     // exactly Float8
  active  Boolean                                   // exactly Bool
  avatar  Bytes                                     // exactly Bytea
  payload Json                                      // exactly PlainJson: a json column
  fast    Json(storage: jsonb)                      // exactly Jsonb: a jsonb column
}
```

`Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes` and `Json` are names for what a field means. On PostgreSQL each is a convenience type, as `DateTime` is: its arguments choose one explicit type, and the contract stores only that type. The explicit types are named after the database type, so `Int(storage: int2)` and `Int2` emit the same contract.

## Decision

PostgreSQL's integer, decimal, floating-point, text, boolean, binary and JSON types get convenience types, built with the type choice mechanism of ADR 279. Every option is optional and has a default, so the bare name is a working type. An argument that is not an option is passed on to the explicit type the row names. Positional arguments fill the arguments in their declared order, and the options come first, so `Decimal(10, 2)` sets `as`, `Decimal`'s first option since [ADR 322's amendment of 2026-12-03](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md#amendment-december-3-2026--a-bare-decimal-reads-a-bignumber), to `10` and is refused there. Precision, scale and length are therefore written by name, such as `Decimal(precision: 10, scale: 2)`.

| Convenience type | `as` | `storage` | Becomes |
| --- | --- | --- | --- |
| `Int(storage?)` | | `int4` (default) | `Int4` |
| | | `int2` | `Int2` |
| `BigInt(as?, storage?)` | `bigint` (default) | `int8` (default) | `Int8BigInt` |
| | `number` | `int8` | `Int8Number` |
| | `bigint` | `numeric` | `NumericBigInt` |
| `Float(storage?)` | | `float8` (default) | `Float8` |
| | | `float4` | `Float4` |
| `Decimal(as?, storage?, precision?, scale?)` | `bigNumber` (default) | `numeric` (default) | `NumericBigNumber` |
| | `string` | `numeric` | `NumericString` |
| `String(storage?, length?)` | | `text` (default) | `Text` |
| | | `varchar` | `Varchar` |
| | | `char` | `Char` |
| `Boolean(storage?)` | | `bool` (default) | `Bool` |
| `Bytes(storage?)` | | `bytea` (default) | `Bytea` |
| `Json(storage?)` | | `json` (default) | `PlainJson` |
| | | `jsonb` | `Jsonb` |

Every convenience type has a `storage` option, even where PostgreSQL has one storage for it, as `Date(storage: date)` already does under ADR 279. A convenience type then has the same options on every target, and a target adds a storage value without changing them. The values of `storage` and `as` are each target's own, as [ADR 315](ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md) decided for the date and time types.

The PSL name of an explicit type is the database type, plus a suffix naming the application value where the database type has more than one codec. This amends ADR 257's token rule, which derived the name from the codec id. Codec ids are frozen identifiers and are not renamed, so they need not match the PSL name: `Int8BigInt` is `pg/int8@1` and `NumericBigInt` is `pg/unboundedint@1`. Internal symbols named after a codec, such as `PG_UNBOUNDED_INT_CODEC_ID`, keep their names too.

| Explicit type | Codec id | Database type | Application value |
| --- | --- | --- | --- |
| `Int2` | `pg/int2@1` | `int2` | `number` |
| `Int4` | `pg/int4@1` | `int4` | `number` |
| `Int8BigInt` | `pg/int8@1` | `int8` | `bigint` |
| `Int8Number` | `pg/int8number@1` | `int8` | `number` in the safe-integer range |
| `NumericBigNumber(p?, s?)` | `pg/numeric-bignumber@1` | `numeric` | `BigNumber` from `bignumber.js` |
| `NumericString(p?, s?)` | `pg/numeric@1` | `numeric` | `string`, decimal text |
| `NumericBigInt` | `pg/unboundedint@1` | `numeric` | `bigint` |
| `Float4` | `pg/float4@1` | `float4` | `number` |
| `Float8` | `pg/float8@1` | `float8` | `number` |
| `Text` | `pg/text@1` | `text` | `string` |
| `Varchar(n?)` | `sql/varchar@1` | `character varying` | `string` |
| `Char(n?)` | `sql/char@1` | `character` | `string` |
| `Bool` | `pg/bool@1` | `bool` | `boolean` |
| `Bytea` | `pg/bytea@1` | `bytea` | `Uint8Array` |
| `PlainJson` | `pg/json@1` | `json` | a JSON value |
| `Jsonb` | `pg/jsonb@1` | `jsonb` | a JSON value |

A convenience type and an explicit type cannot share a name, because a type choice row names its explicit type in the same `type` namespace. This rule is decided here and applied to PostgreSQL in this change. MongoDB, SQLite and MySQL apply it under [ADR 322](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md). Where the naming rule above would give an explicit type the name of a convenience type, the explicit type takes the first of these that applies:

1. The database's own second name for the type, where it has one, such as MySQL's `INT4`, `NUMERIC` and `BOOL`.
2. The application-value suffix of [ADR 315](ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md) (rule 5), where it gives a meaningful name, such as `DecimalString`, the name SQLite's explicit decimal type will take.
3. A name recorded as an exception. The exceptions are `PlainJson` and `BsonString`, MongoDB's explicit string type. `PlainJson` is the explicit type a bare `Json` becomes.

PostgreSQL's `json` type has no second name, and the suffix rule would give `JsonJson`, which says nothing about the column. So the explicit type of a `json` column is `PlainJson`: plain JSON as opposed to `jsonb`. Users meet it in hover text, in the scalar type reference, and in the refusal of `@db.Json`, which names the explicit type as `@db.Integer` names `Int4`. `contract infer` and `contract print` write `Json`.

The explicit names that disappear, `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit`, were kept during the release candidates as deprecated aliases of `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`, and were removed before release 8.0 under ADR 257's rule. `VarBit` is renamed only to follow the naming rule above, as `VarChar` is: the database type is `varbit`. The names that become convenience types need no alias: at their defaults they give the codec they gave before, so no existing schema or contract changes. `Decimal` is the exception since ADR 322's amendment of 2026-12-03: without `as` it gives `pg/numeric-bignumber@1`.

A TypeScript column helper is named after the explicit type it gives: `int8Column` becomes `int8BigIntColumn`, `numericColumn` becomes `numericStringColumn` and `jsonColumn` becomes `plainJsonColumn`, with no alias. The other helpers, such as `int2Column`, `textColumn` and `varcharColumn`, already match.

The family's `sql.String(n)` is renamed `sql.Varchar(n)`. It is a family-wide explicit type for a `varchar` column with a required length, shared with SQLite and MySQL, and it shared a name with the `String` convenience type while meaning something else: `sql.String(12)` was `Varchar(12)`, not the `String` convenience type. `sql.String` was kept as a deprecated alias of `sql.Varchar` during the release candidates, and was removed with the other aliases. `sql.Char(n)` keeps its name, so the namespace ends as `sql.Varchar(n)` and `sql.Char(n)`. [ADR 322](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md) records the rename as one of the rules every target follows.

`Json` means a `json` column, as it did before it was a convenience type, and `Jsonb` keeps its name as the explicit type of a `jsonb` column. Types that already name one concept keep a single explicit name and get no convenience type: `Uuid`, `Inet`, `Bit`, `Varbit`, `Xml`, `Oid`, `Money`, `citext.Citext` and `pg.enum(...)`.

## Why

A name such as `Int` should mean "an integer", not "a PostgreSQL `int4`". ADR 257 names every explicit type after what the database stores, and ADR 279 adds names for application concepts on top, so a user writes what a field means and gets a working default. Applying both to the other scalars removes the last place where a concept name such as `String` was also the name of one column type.

`Json` is a convenience type over both PostgreSQL JSON types, but its default stays `json`. `Json` is the exact name of a PostgreSQL type, so a bare `Json` must not mean a different one. Keeping the default also means no schema and no contract changes: a field written `Json` keeps the codec `pg/json@1`. A `json` column stores the text as written, and PostgreSQL has no equality operator and no index operator class for it, so it cannot be filtered by equality, indexed or made unique. A user who needs any of these writes `Json(storage: jsonb)`.

`BigInt` stays a convenience type of its own, beside `Int`. An application developer thinks in the application's terms, and there a big integer is a separate concept from an ordinary integer: an id or a counter that may pass 32 bits is chosen as such, not as an `Int` with a larger column. The concept also has its own sensible default, an `int8` read as a `bigint`, which an ordinary integer does not share. A single `Int` with a size option was considered and rejected; see the alternatives below.

The concepts are the ones other data tools use. Every tool that names concepts rather than column types has separate names for an integer and a big integer (SQLAlchemy `Integer` and `BigInteger`, Django `IntegerField` and `BigIntegerField`, Rails `:integer` and `:bigint`, Prisma 7 `Int` and `BigInt`), so `Int` covers integers within 32 bits and `BigInt` integers that may exceed them. Drizzle (`mode: 'bigint'`), MikroORM (`new DecimalType('number')`) and SQLAlchemy (`asdecimal=False`) choose the application value with an option, as `as:` does.

A convenience type has an `as` option only where some target offers more than one application value for it, and then it has the option on every target, even with one value, as SQLite's `Duration` has `as: string` ([ADR 315](ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)). Among these types, today `BigInt` and `Decimal` have one; SQLite's `Decimal` has none, an exception ADR 322's rule 1 records. `Int8Number` is reached only through `BigInt(as: number)`, so each explicit type has one convenience call. Adding an application value later, such as a decimal library value for `Decimal`, adds an option and rows without renaming anything.

## How it works

### Declarations

The PostgreSQL target declares the explicit types as type constructors and the convenience types as type choices, in the same `type` namespace, so PSL and the TypeScript builder's `type.*` see the same names:

```ts
BigInt: {
  kind: 'typeChoice',
  args: [
    { kind: 'option', name: 'as', values: ['bigint', 'number'], default: 'bigint', optional: true },
    { kind: 'option', name: 'storage', values: ['int8', 'numeric'], default: 'int8', optional: true },
  ],
  choices: [
    { when: { as: 'bigint', storage: 'int8' }, type: 'Int8BigInt' },
    { when: { as: 'number', storage: 'int8' }, type: 'Int8Number' },
    { when: { as: 'bigint', storage: 'numeric' }, type: 'NumericBigInt' },
  ],
},
```

A deprecated alias is the same type constructor as its replacement with `deprecated: { replacement }` and no `inferred` mark. When no marked constructor produces a column's codec, `contract print` takes the first constructor that does, and it leaves out constructors marked `deprecated`. So print never writes an alias, wherever the aliases are declared.

### Two refusals the mechanism gives

The type choice mechanism is not changed, so two of its rules shape these types:

- **An option's default does not depend on another option.** `BigInt(as: number)` works because the default storage, `int8`, has a `number` row. `BigInt(storage: numeric, as: number)` is refused at `storage`, because no row stores a `number` as `numeric`.
- **An argument the chosen type does not take is refused.** `String(length: 12)` chooses `Text`, which takes no length, so it is refused, and the message names the type the call chose. The user writes `String(storage: varchar, length: 12)`.

### Deprecated names warn in SQL schemas

The SQL family's PSL interpreter reports `PSL_DEPRECATED_SCALAR_NAME` wherever a constructor marked deprecated is written, as ADR 257 states: with or without arguments, as the type of a field, a value object member or a `types {}` alias. It goes through the contract source's warning channel. `contract emit` prints the warning and still emits; the language server shows it.

The warning names the explicit replacement, because that is the exact replacement for the old name: while `SmallInt` was kept, it said `use "Int2"`. The convenience call `Int(storage: int2)` is the form the tools write. Both emit the same contract.

### Deprecated names in TypeScript

While the aliases were kept, they were in the same `type` namespace, so `type.SmallInt()`, `type.VarChar(64)`, `type.VarBit(16)`, `type.sql.String(64)` and the others compiled in a TypeScript contract and gave the same type, with no warning where they were called. They were removed with the PSL aliases.

### The tools

For each database type, the explicit type marked `inferred` is the one the convenience default gives: `Int8BigInt` for `int8`, `NumericBigNumber` for `numeric`, `Text` for `text`. `contract infer`, `contract print` and the Prisma 7 schema reader then write the convenience call with only the arguments that differ from the defaults, as ADR 279 describes:

| Database column | Written as |
| --- | --- |
| `int2` | `Int(storage: int2)` |
| `int8` | `BigInt` |
| `int8`, read as a `number` | `BigInt(as: number)` |
| `numeric(10,2)` | `Decimal(precision: 10, scale: 2)` |
| `numeric`, read as a `bigint` | `BigInt(storage: numeric)` |
| `float4` | `Float(storage: float4)` |
| `varchar(12)` | `String(storage: varchar, length: 12)` |
| `character(3)` | `String(storage: char, length: 3)` |
| `json` | `Json` |
| `jsonb` | `Json(storage: jsonb)` |

The Prisma 7 reader gives Prisma 7's `Json`, which was a `jsonb` column, as `Json(storage: jsonb)`, and `Json @db.Json` as `Json`.

## Consequences

- A user writes `Int`, `String` or `Decimal` and gets the usual column, as before. A different column or application value is an argument, and the explicit type says exactly what a column is.
- Existing contracts do not change. A schema that names an old explicit name warned while its alias was kept; since the aliases were removed before release 8.0 it is refused, and the upgrade instructions rewrite it to the new name, which emits the same contract.
- `contract infer` and `contract print` write different text for some columns, such as `Int(storage: int2)` where they wrote `SmallInt`. The contract they describe is the same.
- In a TypeScript contract, `type.Int()`, `type.BigInt({ as: 'number' })`, `type.Json({ storage: 'jsonb' })` and so on are typed as the explicit type they choose, and a combination with no row does not compile.
- A bare `Json` field cannot be filtered by equality, indexed or made unique, as before. The convenience type makes the fix one argument: `Json(storage: jsonb)`.
- MongoDB has the same convenience types over its own explicit types, recorded in [ADR 322](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md). SQLite and MySQL have them too, with their tables in the same ADR.
- This ADR's `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes` and `Json` are concepts, not representations, as in [ADR 315](ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md). SQLite's `Int` today is an explicit type: SQLite's `integer`, read as a `number`. Under ADR 315 an explicit type does not take a convenience name, so the change that gives SQLite these convenience types must rename it and declare SQLite's `Int` as a convenience type over it. That SQLite stores the integer in 64 bits is SQLite's representation and does not change the concept.

## Alternatives considered

**Keep `Int`, `String` and the others as explicit types, and add only the missing names.** No renames, but a concept name would keep meaning one column type, and `Int` on PostgreSQL would differ from `Int` as a concept on other targets. The suffix rule of ADR 279 already reserves bare concept names for convenience types.

**One `Int` convenience type covering `int2`, `int4` and `int8`.** Fewer names, but every surveyed tool separates an integer from a big integer, and an `int8` read as a `number` would sit beside one read as a `bigint` under one name, so the default application value would depend on the storage chosen.

**An `as` option on every convenience type.** It would let every name grow application values without a new option later. An `as` option appears only where some target has a choice of application value, because adding one later renames nothing. `storage` differs: it is on every convenience type so the options are the same on every target, as the Decision says.

**`Json` defaults to `jsonb`.** `jsonb` is the better default for most applications, because it supports equality filters, indexes and unique constraints. But `Json` is the name of the `json` type, so the bare name would mean a different PostgreSQL type than the one it names, and every existing schema with a `Json` field would change its contract and need a migration that rewrites the column.

**Name the `json` explicit type `JsonJson`, by the suffix rule.** It follows the rule mechanically, but it repeats one word and does not tell `json` from `jsonb`. `PlainJson` is recorded as an exception instead.

**Remove the old explicit names at once.** ADR 279 did this for the date and time types before the release candidate. These names were in schemas written against the release candidates, so they were kept as deprecated aliases that warned, and were removed before release 8.0, so the release starts with one name for each type.
