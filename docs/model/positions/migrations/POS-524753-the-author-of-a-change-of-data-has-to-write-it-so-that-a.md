---
type: Position
description: "The author of a change of data has to write it so that a second run finds nothing left to do, because two deploys at the same time can both run it."
x-follows-from: [POS-58173]
---

# Scope

A migration that changes only data, and the first migration of a new application, on every target. On PostgreSQL, the author writes a `check`, on MySQL and MariaDB a precheck and a postcheck for the raw SQL, and on SQLite the same or, if the migration also changes the contract, a `run` that changes nothing when the work is done. On MongoDB, a `check` is not enough (POS-32592)

# Presented in

* [Running a migration](../../../design/subjects/migrations/running.md)
