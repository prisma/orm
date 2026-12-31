---
type: Position
description: "The author of a change of data has to write it so that a second run finds nothing left to do, because two deploys at the same time can both run it."
x-follows-from: [POS-58173, POS-703573]
---

# Scope

Every change of data, on every target. The danger is greatest in a migration that changes only data and in the first one of a new application, where the second run doesn't skip the operations. On PostgreSQL, the author writes a `check`, and on MySQL and MariaDB a precheck and a postcheck for the raw SQL. On SQLite, the author does the same in a migration that changes only data, and writes a `run` that changes nothing when the work is done if the migration also changes the contract. On MongoDB, a `check` is not enough, and the team has to run its deploys one after the other (POS-305394)

# Presented in

* [Running a migration](../../../design/subjects/migrations/running.md)
