---
type: Position
description: "On a SQL database without a type for UUIDs, a generated id must be stored as text, with a type such as `sql.UuidString` or `sql.Ulid`."
x-follows-from: [POS-82125]
---

# Scope

SQLite, MySQL and MariaDB, which have no `Uuid`. POS-91075 lists these types

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
