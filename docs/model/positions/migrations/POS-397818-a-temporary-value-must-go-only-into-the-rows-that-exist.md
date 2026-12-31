---
type: Position
description: "A temporary value must go only into the rows that exist already, and never become a default for new ones."
---

# Scope

A new required field without a default in the contract, on PostgreSQL, SQLite and MongoDB, in `migration plan` and `db update`. New rows have to bring a value of their own

# Presented in

* [Planning a migration](../../../design/subjects/migrations/planning.md)
