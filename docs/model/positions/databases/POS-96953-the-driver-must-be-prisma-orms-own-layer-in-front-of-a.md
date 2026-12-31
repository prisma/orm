---
type: Position
description: "The driver must be Prisma ORM's own layer in front of a database library, so that the framework and the families don't depend on this library."
---

# Scope

Every driver, for example in front of `pg`. Other parts of a target may use classes of the library, such as `ObjectId`, which the facade exports again

# Presented in

* [Databases](../../../design/subjects/databases.md)
