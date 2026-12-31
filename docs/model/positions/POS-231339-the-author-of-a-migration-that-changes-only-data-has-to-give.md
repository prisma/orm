---
type: Position
description: "The author of a migration that changes only data has to give the change an id and add this id to the ref of each environment that needs it, because `db migrate` otherwise doesn't run the migration there."
x-follows-from: [POS-30677, POS-58173]
---

# Scope

Every target. Such a migration has the same contract before and after, so the contract in the ref can't show that it is needed. Nothing reports an id that somebody has forgotten, and no command adds it, except that a promotion takes over those of the other ref (POS-63256)

# Presented in

* [Migrations](../../design/subjects/migrations.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
* [Refs](../../design/subjects/migrations/refs.md)
