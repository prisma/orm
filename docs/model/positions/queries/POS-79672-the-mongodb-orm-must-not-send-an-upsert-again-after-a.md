---
type: Position
description: "The MongoDB ORM must not send an `upsert` again after a duplicate-key error: the error reaches the caller."
x-serves: [PRI-318604]
---

# Scope

every `upsert` of the MongoDB ORM client

# Presented in

* [Queries on MongoDB](../../../design/subjects/queries/mongodb.md)
* [ADR 359: The MongoDB ORM does not retry an upsert after a duplicate key](../../../architecture%20docs/adrs/ADR%20359%20-%20The%20MongoDB%20ORM%20does%20not%20retry%20an%20upsert%20after%20a%20duplicate%20key.md)
