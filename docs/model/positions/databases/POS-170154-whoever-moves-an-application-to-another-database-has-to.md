---
type: Position
description: "Whoever moves an application to another database has to check its raw SQL."
x-follows-from: [POS-47896]
---

# Scope

A move between two SQL databases, because Prisma ORM doesn't read raw SQL and reports nothing. For MongoDB, it has to be written anew

# Presented in

* [Databases](../../../design/subjects/databases.md)
