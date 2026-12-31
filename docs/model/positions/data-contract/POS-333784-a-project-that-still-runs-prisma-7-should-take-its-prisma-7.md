---
type: Position
description: "A project that still runs Prisma 7 should take its Prisma 7 schema as the contract source, and not the one that `contract infer` writes from the database."
x-follows-from: [POS-92082]
---

# Scope

Projects on PostgreSQL. A database doesn't know the names that relations had in the schema, or which values the client made

# Presented in

* [Emitting the contract](../../../design/subjects/data-contract/emitting.md)
