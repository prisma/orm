---
type: Position
description: "The planner must make up no value for existing rows except the safe value of a type for a new required field."
x-follows-from: [POS-67696]
x-serves: [PRI-318604]
---

# Scope

Every target. The one exception is POS-94698: for a required field of a value object, `db update` on PostgreSQL and SQLite writes a temporary value also if the field was optional before

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
