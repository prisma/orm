---
type: Position
description: "A target that extends another one must have an ID of its own."
x-follows-from: [POS-36459]
---

# Scope

Every target that uses the code of another one, because each contract and each migration names its target. It takes over whatever else it doesn't replace, and so also what its database doesn't have

# Presented in

* [Adding a database](../../design/subjects/databases/adding-a-database.md)
* [MySQL and MariaDB](../../design/subjects/databases/mysql-and-mariadb.md)
