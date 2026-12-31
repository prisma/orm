---
type: Position
description: "A team that leaves `migration.ts` out of its deploy has to run `db migrate --dry-run` on the pull request, where the file is there, because the deploy then doesn't notice beforehand that the file was changed and not run, or that a placeholder is open."
x-follows-from: [POS-48458, POS-79473, POS-99938]
---

# Scope

Every target. In the first case, the old operations run. In the second, no operation of the migration runs, and the deploy fails at the end, because the schema doesn't satisfy the new contract

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
