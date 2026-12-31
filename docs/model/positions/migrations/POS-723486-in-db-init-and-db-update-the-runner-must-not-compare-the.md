---
type: Position
description: "In `db init` and `db update`, the runner must not compare the signature of the application, because their plan was made from the live schema and not from a contract."
x-follows-from: [POS-40320]
---

# Scope

The application's contract space, on every target. `db update` has to work also if the database has drifted. `db init` fails if the signature names another contract (POS-38172), but the runner doesn't check this

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
