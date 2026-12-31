---
type: Position
description: "`migration plan` must plan a change without a question if the contracts show what is meant and nothing is lost."
---

# Scope

Every target, for example a new model, an optional field, an index, or another default. `db init` and `db update` plan by the same rules, but `db init` runs only operations that add something (POS-38172). If the planner can't make the change safely, it refuses (POS-33430). For the type of a column, POS-419355 says which changes are planned without a question on PostgreSQL and SQLite, and on MySQL and MariaDB none is planned (POS-842986)

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
