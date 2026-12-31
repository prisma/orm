---
type: Position
description: "The error for a command of Prisma 7 must also say how to run it with Prisma 7's own command line, because a project can still use Prisma 7 beside Prisma ORM."
x-follows-from: [POS-33980, POS-41067]
---

# Scope

Every such command. For the `migrate` commands that change or judge a migration history, the error adds that this is right only as long as Prisma 7 owns the project's migrations

# Presented in

* [The commands for migrations](../../../design/subjects/migrations/commands.md)
