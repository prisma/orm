---
type: Position
description: "`db sign` must refuse if the schema does not satisfy the contract, and must never change the schema."
x-serves: [PRI-272052]
x-follows-from: [POS-43362]
---

# Scope

Every target, for each contract space by itself: a space that fails is not signed. Prisma's own tables are brought up to date first

# Presented in

* [Principles](../../../design/principles.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
