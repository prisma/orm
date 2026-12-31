---
type: Position
description: "On SQLite, a `Decimal` must be stored as text with all its digits, so a query can filter only by equal text, and can't sort or add up."
x-follows-from: [POS-69697]
---

# Scope

SQLite, which has no exact decimal type. The application gets a `string`, so there is no `as`

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
