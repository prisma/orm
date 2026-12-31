---
type: Position
description: "Prisma ORM must refuse `\\b` and `\\x41` in raw SQL."
x-serves: [PRI-318604]
---

# Scope

Raw SQL statements, and pieces of raw SQL in the query builder and the ORM client. Their text is a template of JavaScript, in which the two nearly always mean something else than in SQL, so the wrong text would be stored without an error. `\x41` stands for `\x` with any two hexadecimal digits

# Presented in

* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
