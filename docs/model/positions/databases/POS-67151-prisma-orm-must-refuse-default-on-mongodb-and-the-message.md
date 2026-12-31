---
type: Position
description: "Prisma ORM must refuse `@default` on MongoDB, and the message must name a value that the ORM client generates, such as `@onCreate(now())`."
---

# Scope

Every contract source for Prisma 8 on MongoDB, because the database fills in no default values. In the schema of a Prisma 6 project, `@default(now())` is read as a time that the ORM client generates on creation, `@default(auto())` on an ObjectId id is accepted and left out, because MongoDB fills in such an id, and other defaults are refused

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [Generated values](../../../design/subjects/types-and-values/generated-values.md)
