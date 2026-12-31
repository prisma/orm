---
type: Position
description: "A migration that doesn't do what it promises must not change the signature: the signature may name a contract only if the schema satisfies it."
x-serves: [PRI-272052]
x-follows-from: [POS-35519, POS-84180]
---

# Scope

Every contract space, on every target, in every command that signs. The exception is the Prisma contract space, because introspection hides its tables. For a contract in the middle of a path, `db migrate` relies on the checks of the operations

# Presented in

* [Data contract](../../../design/subjects/data-contract.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
