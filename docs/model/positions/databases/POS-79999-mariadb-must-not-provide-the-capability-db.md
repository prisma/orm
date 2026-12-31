---
type: Position
description: "MariaDB must not provide the capability `db.jsonAggWithoutTruncation`."
---

# Scope

MariaDB, because it cuts a list in JSON short that gets too long, with only a warning. So the ORM client loads related records there with a query for each relation

# Presented in

* [MySQL and MariaDB](../../../design/subjects/databases/mysql-and-mariadb.md)
