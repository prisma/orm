---
type: Position
description: "The operations in `ops.json` must be written as they will run, so that nothing is left to be worked out during the run."
x-follows-from: [POS-882236, POS-52617]
---

# Scope

Every migration on every target. What depends on the contract or on the version of Prisma ORM is worked out when `migration.ts` runs

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
