---
type: Position
description: "The packages of one database must not import those of another."
---

# Scope

Every database in `packages/3-targets`. The exceptions are MariaDB, whose packages import MySQL's, and the package with the tests that run on both

# Presented in

* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
