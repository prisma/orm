---
type: Position
description: "On PostgreSQL, `Int` must stand for an `int4` column, `BigInt` for `int8`, `Decimal` for `numeric`, `Float` for `float8`, `String` for `text`, `Boolean` for `bool`, `Bytes` for `bytea`, `DateTime` for `timestamptz(3)`, `Date` for `date`, `Time` for `time`, and `Duration` for `interval`."
x-follows-from: [POS-83581, POS-97023]
---

# Scope

The convenience types without arguments. For `Json`, POS-20206 says it. The application gets an `Int` and a `Float` as a `number`, a `String` as a `string`, a `Boolean` as a `boolean`, and `Bytes` as a `Uint8Array`

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
