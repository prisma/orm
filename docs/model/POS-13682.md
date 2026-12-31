---
type: Position
description: "Prisma ORM must not check whether the contract declares the PostgreSQL extension that the types of a package need."
---

# Scope

PostgreSQL, for example a field of the type `pgvector.Vector` without `extension vector {}`. On a database without the PostgreSQL extension, the first migration that needs the type fails and is rolled back
