---
type: Reference
title: "Integer representation types"
description: "Which type to choose for an integer column: `BigInt`, `BigInt(as: number)` or, on PostgreSQL, `BigInt(storage: numeric)`. For each, the page shows the stored type, the value that the application reads, what is refused outside the safe range of a `number`, and what aggregates return."
x-belongs-to: "/design/subjects/types-and-values.md"
---

# Integer representation types

> **This page isn't binding.** It belongs to [Types and values](../design/subjects/types-and-values.md), where you find what has been decided. <!-- recall -->

Prisma 8 SQL contracts can choose how integer columns appear in application code. Use the default `BigInt` type when the database's integer range is sufficient and the application can work with `bigint`; opt into a JavaScript `number` guarded by the safe-integer range, written `BigInt(as: number)`; on PostgreSQL, write `BigInt(storage: numeric)` when values must remain exact beyond 64-bit storage. On PostgreSQL, `BigInt` is a convenience type ([ADR 316](../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)) whose calls choose the explicit types `Int8BigInt`, `Int8Number` and `NumericBigInt`. On MySQL and MariaDB, `BigInt` and `BigInt(as: number)` choose `Int8BigInt` and `Int8Number`, both a `bigint` column ([ADR 322](../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).

## Choose a representation

| PostgreSQL / SQLite | Codec | Storage | Application value | Stored and projected as | Choose when |
| --- | --- | --- | --- | --- | --- |
| `BigInt` (`Int8BigInt`) / `BigInt` | `pg/int8@1` / `sqlite/bigint@1` | `int8` / INTEGER | `bigint` | decimal text | The database's integer range is sufficient and application code can use `bigint`. |
| `BigInt(as: number)` (`Int8Number` / `IntegerNumber`) | `pg/int8number@1` / `sqlite/integer@1` | `int8` / INTEGER | `number` | decimal text | Application code requires `number` and all values stay within ±(2^53 − 1). |
| `BigInt(storage: numeric)` (`NumericBigInt`) / — | `pg/unboundedint@1` | unconstrained `numeric` | `bigint` | decimal text | Integer values must remain exact beyond the signed 64-bit range. |

On MySQL and MariaDB, `BigInt` is `Int8BigInt` (`mysql/bigint@1`), read as a `bigint`, and `BigInt(as: number)` is `Int8Number` (`mysql/bigintnumber@1`), read as a `number` within ±(2^53 − 1); both are a `bigint` column. SQLite, MySQL and MariaDB declare no unbounded integer type. Type availability follows the active target's declaration.

## Runtime guards and canonical JSON

**`Int8Number` and SQLite's `IntegerNumber` guard instead of rounding.** The codec accepts integers within ±(2^53 − 1), the range a JavaScript `number` holds exactly, and throws a structured error on anything else: `RUNTIME.ENCODE_FAILED` on write and `RUNTIME.DECODE_FAILED` on a read, each carrying `meta.codecId`. Non-integral values are refused the same way. `pg/int8number@1` range-checks a `bigint` or decimal-text wire value exactly before any conversion to `number`, from a row, an include or a stored value, and `sqlite/integer@1` does the same, so an out-of-range value throws rather than rounds. The SQLite driver reads every integer exactly: one within the safe range as a `number`, and one outside it as a `bigint`. So a stored integer outside the range reaches `sqlite/integer@1` as a `bigint` in a row and as decimal text through an include, and fails with `RUNTIME.DECODE_FAILED` naming the table and column either way, as a stored number that is not an integer does. `sqlite/bigint@1` reads the full 64-bit range in a row and through an include. `mysql/bigintnumber@1` receives decimal text from a row and checks its range before converting it, failing with `RUNTIME.DECODE_FAILED` naming the table and column. See the [error reference](./error-reference.md#runtimedecode_failed) for how the envelopes surface.

**Every 64-bit integer travels as decimal text.** `pg/int8number@1` and `sqlite/integer@1` store their value as the digit text of `pg/int8` and `sqlite/integer`, and project their column as decimal text, as `pg/int8@1` and `sqlite/bigint@1` do. `fromWire` checks the range on that text before it converts to a `number`, so an out-of-range value throws rather than rounds.

**`NumericBigInt` stays on decimal text.** Its projection is `decimalTextJsonProjection`, like `numeric` and `int8`; `toWire` writes the `bigint`'s decimal digits, and `fromWire` rejects non-integral values, including `NaN` and the infinities, which are `numeric` values but not integers. The round-trip is exact at any magnitude, proven past 2^63 by the conformance suite.

## Authoring

These are ordinary target-scoped types, so ordinary scalar modifiers apply subject to the target's capabilities. On PostgreSQL:

```prisma
model Meter {
  id       Int                      @id
  peak     BigInt(as: number)
  lifetime BigInt(storage: numeric)
}
```

TypeScript contracts pass the composed type to `field.column(...)`, and can keep it in a constant that several fields share:

```typescript
const SafeCount = field.column(type.BigInt({ as: 'number' }));

return {
  models: {
    Meter: model('Meter', {
      fields: {
        peak: SafeCount,
        lifetime: field.column(type.BigInt({ storage: 'numeric' })),
      },
    }),
  },
};
```

For direct per-column declarations, use `field.column(type.Int8Number())` or `field.column(type.NumericBigInt())` on PostgreSQL, `field.column(integerNumberColumn)` on SQLite, imported from `@prisma/orm-sqlite/adapter/column-types`, and `field.column(type.Int8Number())` on MySQL and MariaDB. Both forms select the same codecs and application types.

Introspection chooses a codec for a reported type from the target's own table of codecs, which names only the original codecs, so PostgreSQL `int8` and `numeric` and SQLite `integer` in type position keep their existing codecs and introspection remains unambiguous. Authoring availability does not make a reverse-introspection claim.

## Aggregate results

Aggregates over these columns resolve through the targets' descriptor matrices, under the [defaults policy](./aggregate-descriptor-guide.md#the-defaults-policy): the bare operations read as JS-native values and throw where a value cannot be one, and the suffixed variants read losslessly.

| Column type | `sum` | `sumBigInt` | `avg` | `avgDecimal` | `min` / `max` |
| --- | --- | --- | --- | --- | --- |
| PostgreSQL `BigInt(as: number)` (`pg/int8number@1`) | `number`, throwing outside ±(2^53 − 1) | `bigint`, exact at any magnitude (`pg/unboundedint@1`) | `number` | decimal string | the column's own type |
| PostgreSQL `BigInt(storage: numeric)` (`pg/unboundedint@1`) | `bigint`, exact | `bigint`, exact | `number` | decimal string | the column's own type |
| SQLite `BigInt(as: number)` (`sqlite/integer@1`) | `number`, throwing outside ±(2^53 − 1) | `bigint` (`sqlite/bigint@1`) | `number` | not contributed | the column's own type |
| MySQL and MariaDB `BigInt(as: number)` (`mysql/bigintnumber@1`) | `number`, throwing outside ±(2^53 − 1) | `bigint` (`mysql/bigint@1`) | `number`, the exact sum cast to a `double` and divided by the count | not contributed | the column's own type |

`sum` over `unboundedint` keeps its own codec because a sum of integers is integral, so the codec's integrality-checked `bigint` `fromWire` is the right reader for the total. `min` and `max` return the column's own type on both targets through the numeric-trait fallback. SQLite contributes no `avgDecimal`, having no exact decimal result codec to answer one with: `sqlite/decimal@1` compares its text and offers no arithmetic. A `count` and the `sum` of an integer column read as `sqlite/bigintnumber@1`, which a column no longer has: the name `BigIntNumber` was renamed `IntegerNumber`, whose codec is `sqlite/integer@1`, and is no longer accepted.

## Run it

`examples/prisma-8-demo` puts all three representations on one model and reads them back: `pnpm start -- integer-representations` prints each counter with the JavaScript type it arrived as, and `pnpm start -- aggregate-precision` puts the bare operations beside the lossless variants, including a `sum` whose total passes the safe-integer boundary and raises instead of rounding. `examples/prisma-8-demo-sqlite` runs the same two commands over the pair of representations SQLite offers.

Contributor guidance for implementing codecs lives in the [codec authoring guide](./codec-authoring-guide.md).
