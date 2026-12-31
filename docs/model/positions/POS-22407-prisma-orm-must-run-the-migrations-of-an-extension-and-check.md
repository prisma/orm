---
type: Position
description: "Prisma ORM must run the migrations of an extension and check its tables in the same way as the application's, but keep the contract, the migrations and the signature of each apart."
---

# Scope

Every extension with a contract of its own. On PostgreSQL and SQLite, one run applies all of them in one transaction, so a failure undoes all. On MySQL, MariaDB and MongoDB, they are completed one after the other

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Migrations](../../design/subjects/migrations.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
