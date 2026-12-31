---
type: Position
description: "A policy whose exact name the author states with `@@map` must get no hash, and Prisma ORM must compare its content as well, the condition character by character."
x-follows-from: [POS-84921]
---

# Scope

PostgreSQL, for policies that exist already. If the policy in the database has another content, `db update` plans to drop it and to create it again as the contract has it. If the author writes such a condition by hand, Prisma ORM warns, because only the text as PostgreSQL prints it is compared reliably

# Presented in

* [Row-level security on PostgreSQL](../../../design/subjects/databases/row-level-security.md)
