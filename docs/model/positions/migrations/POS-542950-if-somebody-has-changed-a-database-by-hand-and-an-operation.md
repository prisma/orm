---
type: Position
description: "If somebody has changed a database by hand and an operation of a migration therefore fails, the team has to correct the migration, and not adapt the database."
x-follows-from: [POS-61871, POS-313866]
---

# Scope

Every target. The migration must then work for this database and for a new one. No other database would get a change that is made by hand

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
