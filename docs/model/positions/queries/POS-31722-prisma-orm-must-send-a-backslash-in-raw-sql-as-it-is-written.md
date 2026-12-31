---
type: Position
description: "Prisma ORM must send a backslash in raw SQL as it is written if JavaScript doesn't know it and would drop it, such as in `\\s`."
---

# Scope

Raw SQL statements, and pieces of raw SQL in the query builder and the ORM client. Their text is a template of JavaScript. The exception is `\$`, which is sent as `$`, so a regular expression that looks for a dollar sign needs `\\$`. What JavaScript knows, such as `\n`, keeps its meaning, and `\b` and `\x41` are refused

# Presented in

* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
