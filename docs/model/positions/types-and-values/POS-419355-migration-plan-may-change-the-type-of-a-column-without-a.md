---
type: Position
description: "`migration plan` may change the type of a column without a question only if the new type keeps every value."
x-follows-from: [POS-70927]
---

# Scope

PostgreSQL and SQLite, for example from `Int` to `BigInt`, from `Float(storage: float4)` to `Float`, or from a number to `String`. It asks about every other change, also about a smaller `length`, `precision` or `scale`, and even about some that lose nothing, such as `Int` to `Decimal`

# Presented in

* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
