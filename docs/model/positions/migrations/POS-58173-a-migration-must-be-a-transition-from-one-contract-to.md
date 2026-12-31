---
type: Position
description: "A migration must be a transition from one contract to another, and the nodes of the migration graph are contracts, never states of a database."
x-follows-from: [ASM-932502]
---

# Scope

Every migration on every target. The `from`-contract and the `to`-contract of a migration that changes only data are the same. A database has a state, and its signature records which contract this state claims to satisfy

# Presented in

* [Glossary](../../../design/glossary.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
