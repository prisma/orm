---
type: Position
description: "MySQL's adapter must refuse an update or delete whose filter or values read the table that it changes."
---

# Scope

MySQL, which accepts it only in a form that copies and locks the whole table, so that writes at the same time can block each other for good. MariaDB's adapter writes it

# Presented in

* [MySQL and MariaDB](../../../design/subjects/databases/mysql-and-mariadb.md)
