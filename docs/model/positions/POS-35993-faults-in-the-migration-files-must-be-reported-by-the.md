---
type: Position
description: "Faults in the migration files must be reported by the command that needs to act on them, and must not stop the files from being loaded."
---

# Scope

Every command that reads migrations. `migration check` lists all faults, commands that change or verify a database refuse, and commands that only show the files show what is on disk. A file in a format version that this release does not know, or with none, stops every command

# Presented in

* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
