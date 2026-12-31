---
type: Position
description: "Prisma ORM must read from MongoDB with an aggregation pipeline, and never with `find()`."
---

# Scope

Every read in the ORM client and the query builder, also a simple one. `find()` can't load references, and with both ways, each feature of a query would have to be built twice

# Presented in

* [Queries on MongoDB](../../../design/subjects/queries/mongodb.md)
