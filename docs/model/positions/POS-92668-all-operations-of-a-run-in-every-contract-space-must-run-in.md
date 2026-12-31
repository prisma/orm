---
type: Position
description: "All operations of a run, in every contract space, must run in one transaction, which is undone if the run fails."
---

# Scope

PostgreSQL and SQLite, for `db migrate`, `db init` and `db update`: the migrations of the application and of extensions, and the operations that `db init` and `db update` plan for the application. The Prisma contract space is brought up to date before, and stays so. On MySQL, MariaDB and MongoDB, the operations that ran stay

# Presented in

* [MongoDB](../../design/subjects/databases/mongodb.md)
* [Migrations](../../design/subjects/migrations.md)
* [Running a migration](../../design/subjects/migrations/running.md)
