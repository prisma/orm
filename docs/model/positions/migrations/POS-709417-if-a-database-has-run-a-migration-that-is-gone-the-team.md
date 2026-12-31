---
type: Position
description: "If a database has run a migration that is gone, the team should first try to restore the migration, and otherwise use `db update` or two new migrations."
x-follows-from: [POS-10450, POS-62109]
---

# Scope

Every target, if somebody has deleted the migration or planned it again. Restoring it is enough only if no other one has taken its place

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
