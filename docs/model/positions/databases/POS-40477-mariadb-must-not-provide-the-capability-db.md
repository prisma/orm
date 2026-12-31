---
type: Position
description: "MariaDB must not provide the capability `db.outerReferencesInDerivedTables`."
---

# Scope

MariaDB, because it can't use a value of the outer query everywhere inside a subquery. So the ORM client loads related records there with a query for each relation

# Presented in

* [MySQL and MariaDB](../../../design/subjects/databases/mysql-and-mariadb.md)
