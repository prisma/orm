---
type: Position
description: "A consent that fits nothing in the plan must make the command fail before it writes or changes anything."
x-follows-from: [POS-56725, POS-32735]
---

# Scope

`--delete` in `migration plan` and `db update`, and `--allow` in `db update`, on every target

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
