---
type: Position
description: "For a required field of a value object, `migration plan` must refuse to plan without `--backfill`, and name the statement."
x-follows-from: [POS-70363]
---

# Scope

PostgreSQL and SQLite, for a field that is new or was optional before. `db update` can't take the statement, so it writes a temporary value if the type has one, and refuses otherwise. On MongoDB, both commands write and report a temporary value for a new field. If its type has none, or a unique index covers it, they warn with `MIGRATION.REQUIRED_FIELD_NOT_FILLED` instead. A field that was optional before gets neither. On all three databases, a plan that would have to fill the field is refused if the value object is stored in a union, in a dictionary, or in a value object that contains itself

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
