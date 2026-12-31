---
type: Position
description: "A command must read the migration files once, into one model of all contract spaces, and never read them again for another view."
---

# Scope

Every command that reads migrations, refs or their graph. All its parts work with what was read once, so they can't come to different views of the same files

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
