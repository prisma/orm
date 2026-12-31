---
type: Position
description: "The name of a package for a database must have its part and the database."
x-follows-from: [POS-83650]
---

# Scope

Every internal package in the folder of a database in `packages/3-targets`, such as `@internal/adapter-postgres`. A facade has only the database, as in `@internal/postgres`. The packages in `0-shared` belong to no database, and are named after their content. `target`, `adapter` and `driver` are written as full words

# Presented in

* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
