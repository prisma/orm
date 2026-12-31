---
type: Position
description: "Two runs that change the same database at the same time must not go unnoticed."
---

# Scope

Every target. Where the database has locks, the second run waits or fails. On MongoDB, a run that finds that another one has changed the signature fails

# Presented in

* [MongoDB](../../design/subjects/databases/mongodb.md)
* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Running a migration](../../design/subjects/migrations/running.md)
