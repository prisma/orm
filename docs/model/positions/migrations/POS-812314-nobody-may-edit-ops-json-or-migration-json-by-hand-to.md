---
type: Position
description: "Nobody may edit `ops.json` or `migration.json` by hand: to correct a migration, its author changes `migration.ts` and runs it."
x-follows-from: [POS-33344, POS-109259]
---

# Scope

Every migration that has a `migration.ts`. `db migrate` refuses a migration whose JSON files were edited, because the hash no longer matches (POS-33344)

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
