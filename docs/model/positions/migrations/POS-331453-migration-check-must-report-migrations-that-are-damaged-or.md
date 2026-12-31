---
type: Position
description: "`migration check` must report migrations that are damaged or incomplete, gaps in the migration graph, and refs to a contract at which no migration starts or ends."
x-follows-from: [POS-74183]
x-serves: [PRI-245748]
---

# Scope

All migrations of the project. It doesn't report a placeholder in `migration.ts` that is still open, or a change in this file that never reached `ops.json`: `db migrate --dry-run` refuses both if the file is there

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Refs](../../../design/subjects/migrations/refs.md)
