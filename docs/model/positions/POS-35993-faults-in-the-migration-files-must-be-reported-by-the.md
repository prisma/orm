---
type: Position
description: "Faults in the migration files must be reported by the command that needs to act on them, and must not stop the files from being loaded."
---

# Scope

Every command that reads migrations. `migration check` lists all faults, commands that change or verify a database refuse, and commands that only show the files show what is on disk. There are two exceptions: a file in a format version that this release does not know, or with none, stops every command, and a ref with an unknown field stops every command except `migration check`

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
