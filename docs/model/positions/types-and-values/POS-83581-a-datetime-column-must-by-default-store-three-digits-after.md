---
type: Position
description: "A `DateTime` column must by default store three digits after the second if the field is read as a JavaScript `Date`, and six if it is read as text or `Temporal`."
x-follows-from: [POS-69131]
---

# Scope

PostgreSQL, MySQL and MariaDB, unless the team writes `precision`. SQLite and MongoDB always store three

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
