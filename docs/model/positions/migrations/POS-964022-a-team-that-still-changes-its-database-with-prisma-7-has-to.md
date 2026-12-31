---
type: Position
description: "A team that still changes its database with Prisma 7 has to run `contract emit` and `db sign` after each migration of Prisma 7."
x-follows-from: [POS-92082, POS-652110]
---

# Scope

Projects on PostgreSQL, as long as Prisma 7 owns their migrations. The first time, they run the same two commands

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
