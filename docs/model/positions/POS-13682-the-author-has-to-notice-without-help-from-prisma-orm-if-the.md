---
type: Position
description: "The author has to notice without help from Prisma ORM if the contract lacks the declaration of a PostgreSQL extension that a type needs."
x-follows-from: [POS-42494]
---

# Scope

PostgreSQL, for example a field of the type `pgvector.Vector` without `extension vector {}`. Prisma ORM deliberately has no check for this and gives no warning, because PostgreSQL already reports the failure: on a database without the extension, the first migration that needs the type fails and is rolled back (ADR 312)

# Presented in

* [Extensions](../../design/subjects/extensions.md)
