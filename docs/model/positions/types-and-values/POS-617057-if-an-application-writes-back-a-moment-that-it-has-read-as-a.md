---
type: Position
description: "If an application writes back a moment that it has read as a JavaScript `Date`, the digits below a millisecond are lost in the database, too."
x-follows-from: [POS-85659]
---

# Scope

Columns that store more than three digits after the second, such as `DateTime(precision: 6)`. With `as: string` or `as: temporal`, no digit is lost

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
