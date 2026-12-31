---
type: Position
description: "In a TypeScript contract, a default must be a value of TypeScript, which the codec of the field converts and the data type then checks, and it must give the same contract as in a Prisma schema."
---

# Scope

Every default that is a value. What the database computes is written as `.default(now())`, `.default(autoincrement())` or with the tag `sql`

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
