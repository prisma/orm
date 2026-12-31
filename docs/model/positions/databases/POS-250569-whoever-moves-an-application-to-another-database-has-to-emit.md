---
type: Position
description: "Whoever moves an application to another database has to emit its contract again."
x-follows-from: [POS-36459]
---

# Scope

Every move, also between MySQL and MariaDB. Its models can stay only if they use what the new database has, the type of a column can change, and the calls leave out `public` where the new database has no schemas. For raw SQL and the migrations, there are POS-170154 and POS-559338

# Presented in

* [Databases](../../../design/subjects/databases.md)
* [MySQL and MariaDB](../../../design/subjects/databases/mysql-and-mariadb.md)
