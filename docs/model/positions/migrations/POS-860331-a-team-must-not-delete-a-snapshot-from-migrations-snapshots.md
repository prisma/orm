---
type: Position
description: "A team must not delete a snapshot from `migrations/snapshots/`, although it is no part of a migration, because without it no migration can be planned from this contract, and a `migration.ts` that imports it can't be evaluated."
x-follows-from: [POS-23629, POS-489311]
---

# Scope

Every snapshot whose contract a migration or a ref names. `db migrate` evaluates `migration.ts`, too, if the file is there

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
