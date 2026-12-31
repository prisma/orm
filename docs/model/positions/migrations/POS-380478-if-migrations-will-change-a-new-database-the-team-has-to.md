---
type: Position
description: "If migrations will change a new database, the team has to plan the first one from the empty contract before the first deploy, so that the deploy builds the database."
x-follows-from: [POS-44908]
---

# Scope

Every target. If the database will be changed with `db update`, `db init` creates the schema instead, and the team can still go over to migrations later (POS-44908)

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
