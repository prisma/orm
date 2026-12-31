---
type: Position
description: "If `migration.ts` is there, `db migrate` must evaluate it before the run, and refuse if what it emits differs from `ops.json`."
x-follows-from: [POS-109259]
---

# Scope

Every migration with this file. A deploy can leave it out, and nothing of it is ever run against the database (POS-52617)

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
