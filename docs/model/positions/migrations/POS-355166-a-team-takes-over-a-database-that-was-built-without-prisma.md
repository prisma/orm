---
type: Position
description: "A team takes over a database that was built without Prisma ORM by signing it with `db sign`, and no table is changed."
x-follows-from: [POS-60521, POS-69583]
---

# Scope

Every target. The team needs a contract that the database satisfies, and this may leave out tables that the application doesn't need. On PostgreSQL, `contract infer` writes the models from the tables. If the change policy permits only migrations, `db sign` is refused

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
