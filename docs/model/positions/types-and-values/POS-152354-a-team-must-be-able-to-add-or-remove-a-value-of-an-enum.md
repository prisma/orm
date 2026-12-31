---
type: Position
description: "A team must be able to add or remove a value of an enum later with an ordinary change to the table."
x-follows-from: [POS-89276]
---

# Scope

Every enum that is written with `enum` in a contract source for Prisma 8 on a SQL database. To the values of a native enum type of PostgreSQL, a planned migration can only append one (POS-18997)

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
