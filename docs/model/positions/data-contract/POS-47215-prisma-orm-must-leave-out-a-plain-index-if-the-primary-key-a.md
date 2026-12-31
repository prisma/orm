---
type: Position
description: "Prisma ORM must leave out a plain index if the primary key, a unique constraint or a unique index without a condition has exactly its columns."
x-follows-from: [POS-73440]
---

# Scope

SQL databases. If the author has named the index, it stays, with a warning. Nothing is left out if the source is the schema of an earlier Prisma version

# Presented in

* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
