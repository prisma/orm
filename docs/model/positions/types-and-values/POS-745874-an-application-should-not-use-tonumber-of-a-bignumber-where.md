---
type: Position
description: "An application should not use `toNumber()` of a `BigNumber` where every digit counts, because it rounds."
x-follows-from: [POS-69697]
---

# Scope

Every `Decimal` field that is read as a `BigNumber`. Prisma ORM itself never calls it (POS-96143)

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
