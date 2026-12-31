---
type: Position
description: "The planner must not take a dropped field and a new one for a rename because they look alike, not even with a warning."
x-follows-from: [ASM-901778]
x-serves: [PRI-318604]
---

# Scope

Every kind of change, on every target. It plans what the contracts show, and the author says with `--rename` if it is a rename

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
