---
type: Position
description: "If the database normalizes how a value is written, the contract must store it in the database's form, unless the data type defines another one."
---

# Scope

For example lower case for `uuid`, and two digits after the point for `numeric(10,2)`. Data types with a form of their own are those for dates and times (ISO 8601), bytes (base64) and `money` (digits without a symbol)

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
