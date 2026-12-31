---
type: Position
description: "The data type must check whether a value or a parameter is valid for the type, and a codec only the parameters that it has for itself."
---

# Scope

Every type, so `numeric(10,2)` refuses a third digit after the point in a default. A codec also refuses a value that its application value can't represent, or that its database can't store, such as `NaN` on SQLite

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
