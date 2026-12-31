---
type: Position
description: "The query builder for MongoDB must offer a call only if MongoDB can carry it out after the stages before it, and otherwise the chain must not compile."
x-serves: [PRI-245748]
x-follows-from: [POS-19022]
---

# Scope

Every chain in the query builder for MongoDB. For example, `findOneAndUpdate` can't follow `limit(10)`, and can follow `sort`

# Presented in

* [Queries on MongoDB](../../../design/subjects/queries/mongodb.md)
