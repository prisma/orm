---
type: Position
description: "The target must add a hash of its content to the name of a policy, and Prisma ORM must look only for this name to find out whether the database has the right policy."
x-follows-from: [ASM-105543]
---

# Scope

PostgreSQL, because it rewrites the condition of a policy when it stores it. The exception is a policy whose exact name the author states with `@@map`

# Presented in

* [Row-level security on PostgreSQL](../../../design/subjects/databases/row-level-security.md)
