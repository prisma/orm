---
type: Position
description: "After a run on MongoDB has failed, the user has to check what it did before repeating it, if a migration moves documents into a time-series collection."
x-follows-from: [POS-99421]
---

# Scope

Migrations on MongoDB with a data transform that has no check, because a second run can store the documents there twice. ADR 188 says what to look out for

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
