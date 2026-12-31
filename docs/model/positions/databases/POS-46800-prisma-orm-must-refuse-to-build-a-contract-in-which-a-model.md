---
type: Position
description: "Prisma ORM must refuse to build a contract in which a model has no collection of its own, although queries can start from it or a reference leads to it."
---

# Scope

Every contract for MongoDB. Otherwise, the ORM client would use a collection without indexes and without a check of its documents, and nobody would notice

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
