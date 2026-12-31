---
type: Position
description: "An expression with the tag `sql` must have a type of its own, which no other type takes as one of its values."
---

# Scope

Every such expression in a Prisma schema. It is accepted only in places for SQL, such as `Raw` and the condition of an index. `@default` takes it beside the values of the column's type (POS-83920)

# Presented in

* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
