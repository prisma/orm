---
type: Position
description: "Shared code must call an interface that each target implements, and never ask which database it is working with."
x-serves: [PRI-831913]
x-follows-from: [POS-75993]
---

# Scope

The framework and the families. Asking the adapter for the name of its database, and then deciding in the shared code, is the same mistake

# Presented in

* [Principles](../../../design/principles.md)
* [Databases](../../../design/subjects/databases.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Packages and layering](../../../design/subjects/packages-and-layering.md)
