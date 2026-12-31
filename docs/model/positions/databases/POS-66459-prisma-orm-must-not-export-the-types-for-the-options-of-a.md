---
type: Position
description: "Prisma ORM must not export the types for the options of a database library, and is meant to build no public type from them."
---

# Scope

Every library that is a peer dependency, also that of a target by another author, because these types change with the installed version. The exceptions are `createPgPool` and `createPgClient` of PostgreSQL's driver

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
