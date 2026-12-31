---
type: Position
description: "`db migrate` must run the checks of each operation before and after it, and compare the schema with the last `to`-contract after the operations."
x-serves: [PRI-139094, PRI-245748]
x-follows-from: [ASM-946220, POS-43362]
---

# Scope

Every migration on every target. An operation whose postchecks all pass beforehand is skipped, and one without a postcheck never is. The schema is compared once for a contract space, after its last migration, and not for the Prisma contract space, because introspection hides its tables

# Presented in

* [Principles](../../../design/principles.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [ADR 364: Prisma ORM does not use a shadow database](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
