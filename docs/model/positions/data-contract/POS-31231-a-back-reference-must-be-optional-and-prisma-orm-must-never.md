---
type: Position
description: "A back-reference must be optional, and Prisma ORM must never add one by itself."
x-serves: [PRI-318604]
---

# Scope

Every relation whose foreign key is on the other model. Without it, the ORM client can't load the relation from this side, and the SQL query builder still can

# Presented in

* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
