---
type: Position
description: "Prisma ORM must offer three ways to write a query: the ORM client, the query builder and a raw query that the user writes out."
x-serves: [PRI-759160]
---

# Scope

Every database. On SQL databases, the raw query is SQL, and on MongoDB, it is a command of MongoDB. The team chooses for each query the one in which it is easiest to read and review

# Presented in

* [Adding a family of databases](../../../design/subjects/databases/adding-a-family.md)
* [Queries](../../../design/subjects/queries.md)
* [Queries on MongoDB](../../../design/subjects/queries/mongodb.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
