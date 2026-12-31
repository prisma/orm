---
type: Position
description: "On MySQL and MariaDB, the contract has to list every unique index of a table on which the application calls `upsert`."
x-follows-from: [POS-56711]
---

# Scope

The ORM client. Prisma ORM doesn't notice at the call if the database has a unique index that the contract doesn't list: the upsert can then change another row than the one that was meant, without an error. `db verify --strict` finds such an index

# Presented in

* [MySQL and MariaDB](../../design/subjects/databases/mysql-and-mariadb.md)
