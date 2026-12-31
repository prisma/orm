---
type: Position
description: "If a policy of another table uses a table that is to be dropped, Prisma ORM must not write the plan, and must name the policy."
x-follows-from: [ASM-207550]
---

# Scope

PostgreSQL, for policies in the schemas that the contract names. With one in another schema, the migration fails when it runs, and is undone. If the policy is in the contract, the author changes it there or keeps the table. Otherwise, somebody has to remove it by hand

# Presented in

* [Row-level security on PostgreSQL](../../../design/subjects/databases/row-level-security.md)
