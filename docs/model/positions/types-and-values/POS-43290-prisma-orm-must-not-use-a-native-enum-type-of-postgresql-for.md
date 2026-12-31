---
type: Position
description: "Prisma ORM must not use a native enum type of PostgreSQL for an `enum` in the contract."
x-follows-from: [ASM-111515, POS-152354]
---

# Scope

PostgreSQL, for a contract source for Prisma 8, because such a type is hard to change. An `enum` in a Prisma 7 schema describes the native enum type that Prisma 7 has created

# Presented in

* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
