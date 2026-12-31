---
type: Position
description: "An error of a migration command must lead its reader to a concrete remedy."
x-follows-from: [ASM-930728]
---

# Scope

Every command of the subject Migrations. The reader is often an agent, which does what the error offers. If no command can help, for example because the version of the server lacks a capability, the error says what is missing, and what the user can do without a command, such as to upgrade the database or to remove the capability from the contract. Resetting or dropping the database is never a remedy

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
