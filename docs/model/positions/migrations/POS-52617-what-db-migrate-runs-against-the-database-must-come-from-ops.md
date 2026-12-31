---
type: Position
description: "What `db migrate` runs against the database must come from `ops.json` alone."
x-follows-from: [ASM-642566, POS-180337, POS-882236, POS-44222]
---

# Scope

Every migration on every target. `migration.ts` is evaluated only before the run, for the comparison in POS-99938

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
