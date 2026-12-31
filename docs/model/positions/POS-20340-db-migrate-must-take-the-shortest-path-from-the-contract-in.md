---
type: Position
description: "`db migrate` must take the shortest path from the contract in the signature to the target."
x-follows-from: [POS-58173]
---

# Scope

Every contract space, on every target. If the target requires data invariants, it is the shortest path that provides them (POS-30677)

# Presented in

* [Migrations](../../design/subjects/migrations.md)
* [Changing a database](../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../design/subjects/migrations/commands.md)
* [Refs](../../design/subjects/migrations/refs.md)
* [Running a migration](../../design/subjects/migrations/running.md)
