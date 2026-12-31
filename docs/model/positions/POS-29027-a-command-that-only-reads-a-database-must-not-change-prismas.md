---
type: Position
description: "A command that only reads a database must not change Prisma's own tables."
---

# Scope

`db verify`, `migration status`, `migration log` and every dry run, on every target

# Presented in

* [The commands for migrations](../../design/subjects/migrations/commands.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
