---
type: Position
description: "Prisma ORM must refuse a default with the tag `sql` that contains a semicolon, a comment, `$$` or the word `SELECT`, or that is exactly `now()` or `autoincrement()`."
---

# Scope

Defaults on SQL databases, in a Prisma schema and in TypeScript. A default has to be a single expression, and `now()` and `autoincrement()` are written without the tag

# Presented in

* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
