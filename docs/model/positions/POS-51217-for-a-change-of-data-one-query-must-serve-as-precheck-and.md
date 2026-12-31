---
type: Position
description: "For a change of data, one query must serve as precheck and postcheck: before the operation it finds rows that still have to be changed, and afterwards none."
---

# Scope

The query `check` of a data transform, on PostgreSQL and MongoDB. If it finds no rows before the operation, the operation is skipped. If `check` is left out, the operation has no checks and always runs. On SQLite, a data transform has no `check`, and on MySQL and MariaDB, a change of data is written as raw SQL

# Presented in

* [Planning a migration](../../design/subjects/migrations/planning.md)
* [Running a migration](../../design/subjects/migrations/running.md)
