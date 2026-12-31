---
type: Position
description: "The planner must return with each plan a list of what would be lost, on which models access to the rows would change, and which temporary values it has filled in, and must not refuse, warn or ask because of them."
x-follows-from: [POS-50311]
---

# Scope

Every target. Whoever adds an operation that loses data has to let the planner put it on this list

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
