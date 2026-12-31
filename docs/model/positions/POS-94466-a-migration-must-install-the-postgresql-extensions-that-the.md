---
type: Position
description: "A migration must install the PostgreSQL extensions that the contract declares before it creates the tables and columns that use their types."
x-follows-from: [POS-42494]
---

# Scope

PostgreSQL. The exception is an extension whose control policy is `external` or `observed`, which Prisma ORM never installs

# Presented in

* [Extensions](../../design/subjects/extensions.md)
