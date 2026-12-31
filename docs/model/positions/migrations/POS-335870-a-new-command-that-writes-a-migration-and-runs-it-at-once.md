---
type: Position
description: "A new command that writes a migration and runs it at once must not be added, not even for teams that want no review, because these have `db update`."
x-follows-from: [POS-13582, POS-80949, POS-92159]
---

# Scope

Every proposal of this kind, such as `prisma db deploy` for small teams

# Presented in

* [The commands for migrations](../../../design/subjects/migrations/commands.md)
