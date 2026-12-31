---
type: Position
description: "A read without related records must be one statement."
x-follows-from: [POS-38730]
---

# Scope

Every read of the ORM client on SQL databases without `include`, also if it filters or sorts by a relation

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
