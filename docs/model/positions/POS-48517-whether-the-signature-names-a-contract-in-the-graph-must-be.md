---
type: Position
description: "Whether the signature names a contract in the graph must be checked by the command, before the runner starts."
x-follows-from: [POS-650835]
---

# Scope

Every contract space, on every target, in `db migrate`. `db update` checks it only for the contract space of an extension, whose migrations it runs, because it may be used on a database outside the graph for the application

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
