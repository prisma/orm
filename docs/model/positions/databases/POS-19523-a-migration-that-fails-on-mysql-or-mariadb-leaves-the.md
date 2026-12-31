---
type: Position
description: "A migration that fails on MySQL or MariaDB leaves the operations before that point in place, because both databases make each change of the schema permanent at once."
x-follows-from: [ASM-229997]
---

# Scope

MySQL and MariaDB. The contract spaces of the application and of each extension are completed one after the other

# Presented in

* [MySQL and MariaDB](../../../design/subjects/databases/mysql-and-mariadb.md)
