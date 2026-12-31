---
type: Position
description: "No command may plan a migration and run it in one step, as `migrate dev` does in Prisma 7."
x-follows-from: [ASM-999465]
---

# Scope

Every command of Prisma 8. `migration plan` and `migration new` write a migration, and `db migrate` runs it

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
