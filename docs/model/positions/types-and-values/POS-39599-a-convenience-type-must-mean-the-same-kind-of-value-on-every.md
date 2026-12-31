---
type: Position
description: "A convenience type must mean the same kind of value on every database."
---

# Scope

Every convenience type. For dates and times, the application also gets the same kind of value on each. For other types it can get another one: a `Decimal`, for example, is text on SQLite (POS-69697). How the value is stored, and what happens where the databases differ, can be different, too

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
