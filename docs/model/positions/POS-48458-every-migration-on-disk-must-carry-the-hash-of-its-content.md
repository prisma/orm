---
type: Position
description: "Every migration on disk must carry the hash of its content, so there is no draft of a migration."
---

# Scope

Every migration that a command writes. The hash covers the operations, the storage hashes of both contracts, its date, and the data invariants that it provides, because these decide which refs it can satisfy. If a placeholder is not filled yet, `ops.json` is an empty list. `db migrate` then refuses the migration if `migration.ts` is there. Without the file, it runs no operation, and fails at the end, because the schema doesn't satisfy the contract

# Presented in

* [The files of a migration](../../design/subjects/migrations/migration-files.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
* [Running a migration](../../design/subjects/migrations/running.md)
