---
type: Position
description: "Commands must find out from the contract signature where a database is, and never from the ledger, which is a log of how it got there."
x-follows-from: [ASM-932502, POS-963553]
---

# Scope

Finding a path and running migrations, on every target. The ledger may explain an error, and show in `migration status` and `migration log` which migrations ran. The exception is the Prisma contract space, where a release may read the ledger if it meets a database that a later release has already changed

# Presented in

* [Glossary](../../../design/glossary.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
