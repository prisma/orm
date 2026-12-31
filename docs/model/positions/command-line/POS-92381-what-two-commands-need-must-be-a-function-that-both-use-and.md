---
type: Position
description: "What two commands need must be a function that both use, and not a call of the one by the other."
---

# Scope

Every command, with one exception: `orm init` emits the contract by running `contract emit` with the project's own `prisma`. A command is one thing that a user wants done, with its own report and its own entry in logs, so a command that called another would look like two

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
