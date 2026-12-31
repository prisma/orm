---
type: Position
description: "On SQLite, MySQL and MariaDB, the database doesn't check the fields of a value object."
x-follows-from: [POS-43202]
---

# Scope

Every value object on these databases. On PostgreSQL, a check constraint does so (POS-43202), and on MongoDB a validator (POS-28549)

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
