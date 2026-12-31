---
type: Position
description: "The runner must carry out the operations that it is given, and never add or change one."
x-follows-from: [POS-27063]
---

# Scope

Every run, on every target. It skips an operation whose postchecks all pass beforehand (POS-49675)

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Running a migration](../../design/subjects/migrations/running.md)
