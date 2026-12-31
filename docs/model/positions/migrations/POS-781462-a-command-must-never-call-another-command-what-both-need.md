---
type: Position
description: "A command must never call another command: what both need must be a function that both use."
---

# Scope

Every command that works with a database, such as `db migrate`, `db verify` and `db sign`. A command is one thing that a user wants done, with its own report and its own entry in logs, so a command that called another would look like two

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
