---
type: Position
description: "All other parts of Prisma ORM must work from the contract, and take from it what they know of the application's data."
x-serves: [PRI-272052]
x-follows-from: [POS-914410]
---

# Scope

Queries, migrations, checks of a database and tools. Tools read the emitted file, and a client can also get the value that `defineContract` returns

# Presented in

* [Principles](../../../design/principles.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Databases](../../../design/subjects/databases.md)
