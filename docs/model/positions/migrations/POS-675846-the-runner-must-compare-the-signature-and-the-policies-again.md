---
type: Position
description: "The runner must compare the signature and the policies again, although the command has read both already, because somebody could have changed them in between."
x-follows-from: [POS-32592, POS-107454]
---

# Scope

Every target. POS-81969 has the error. In `db init` and `db update`, the runner compares no signature for the application

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
