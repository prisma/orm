---
type: Position
description: "Every migration on disk must carry the hash of its content, so there is no draft of a migration."
---

# Scope

Every migration that a command writes. The hash covers the operations, the storage hashes of both contracts, its date, and the data invariants that it provides, because these decide which refs it can satisfy. If a placeholder is not filled yet, `ops.json` is an empty list, and `db migrate` refuses the migration

# Presented in

* [Running a migration](../../design/subjects/migrations/running.md)
