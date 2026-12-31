---
type: Position
description: "Besides its date, the hash of a migration must cover only what the migration does to a database, so that every other change leaves the migration valid."
x-follows-from: [POS-48458]
---

# Scope

Every migration on every target. Examples of such changes are another name for a relation in the models, another name for the folder, and a new format of `migration.ts`

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
