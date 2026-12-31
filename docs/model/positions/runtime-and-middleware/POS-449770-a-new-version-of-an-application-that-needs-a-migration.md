---
type: Position
description: "A new version of an application that needs a migration should start only after this migration has run."
x-follows-from: [POS-20659]
---

# Scope

Every deploy. Prisma ORM doesn't stop a version that starts too early: on a SQL database, the client only warns. Until the migration has run, the queries that need what is missing fail with the database's own error, and the others work as before

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
