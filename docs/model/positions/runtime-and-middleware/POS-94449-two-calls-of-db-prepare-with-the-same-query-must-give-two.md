---
type: Position
description: "Two calls of `db.prepare` with the same query must give two independent statements."
x-serves: [PRI-318604]
---

# Scope

Every call of `db.prepare`. Prisma ORM shares nothing between them, because the user couldn't tell any more what is reused

# Presented in

* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
