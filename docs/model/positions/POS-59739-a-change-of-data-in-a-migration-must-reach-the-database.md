---
type: Position
description: "A change of data in a migration must reach the database through the same driver as the queries of the application."
---

# Scope

Every operation that changes data, on every target. On MongoDB, it also goes through the same adapter. On SQL databases, the SQL is finished already when `ops.json` is written

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
